import "server-only";
import { createHash } from "node:crypto";
import { canReadReceiptsOf } from "@/dal/receipt-reading-access";
import { claimReceiptScan } from "@/dal/receipt-scans";
import { claimBlobUpload } from "@/dal/receipt-upload-limits";
import { selectExpenseById, setExpenseReceipt } from "@/db/expenses";
import { incomeExists } from "@/db/income";
import { selectPendingExpense, setPendingReceipt } from "@/db/pending-expenses";
import {
  selectPendingIncomeItem,
  setPendingIncomeReceipt,
} from "@/db/pending-income";
import {
  type ExistingReceipt,
  isSameReceipt,
  type ReceiptSource,
  readingOf,
  type SavedReceipt,
  selectBillPaymentTarget,
  selectExpenseReceipt,
  selectExpenseSavedReceipt,
  selectIncomeReceipt,
  selectPendingIncomeReceipt,
  selectPendingReceipt,
  selectPendingSavedReceipt,
  setBillPaymentReceipt,
  setIncomeReceipt,
} from "@/db/receipt-files";
import { emailDocument, emailHtmlToText } from "@/lib/email-html";
import { formatMoney } from "@/lib/money";
import {
  attachReceiptInputSchema,
  type ReceiptDetails,
  type ReceiptInput,
  readReceiptInputSchema,
  toCents,
} from "@/lib/pending-expenses";
import {
  type ReadableReceipt,
  readReceiptSafely,
  type ScannedFields,
} from "@/lib/receipt-ai";
import { decodeBase64File, servableBytes } from "@/lib/receipt-bytes";
import {
  EMAIL_CONTENT_TYPE,
  MAX_PDF_BYTES,
  newReceiptFilePathname,
  normalizeMessageId,
  PDF_CONTENT_TYPE,
  type ReceiptFileKind,
  type ReceiptKind,
  receiptKindLabel,
} from "@/lib/receipt-files";
import {
  IMAGE_CONTENT_TYPE,
  MAX_IMAGE_BYTES,
  newReceiptImagePathname,
} from "@/lib/receipt-image";
import {
  deleteReceiptImage,
  putReceiptFile,
  putReceiptImage,
  readReceiptFile,
} from "@/lib/receipt-store";
import { isReadableText } from "@/lib/receipt-upload";
import { uploadLimitToolMessage } from "@/lib/receipt-upload-limit";
import type { BankRecord } from "@/lib/types";

/*
 * Receipts the AI sends from email: what it read off them, plus a copy to
 * keep (a JPEG, the PDF attachment, or the email itself when there is no
 * attachment). Used by add_expense and attach_receipt. A copy is validated
 * before anything is stored, and the same email or file is never stored twice
 * on the same item.
 */

/** Input a schema can't catch (a bad file, an empty receipt), as a readable tool error. */
export class ToolInputError extends Error {}

/** A tool's answer: a sentence for the AI, plus the same thing as data. */
type ToolResult = {
  summary: string;
  data: Record<string, unknown>;
  isError?: boolean;
};

type Caller = { userId: string };

/** A receipt that passed validation, with its copy still in memory. */
export type PreparedReceipt = {
  details: ReceiptDetails;
  /** Which email or file it is, to spot a re-send. */
  source: ReceiptSource;
  image: Uint8Array | null;
  file: {
    kind: ReceiptFileKind;
    body: Uint8Array | string;
    bytes: number;
  } | null;
  /**
   * Why the PDF or JPEG that was sent wasn't kept, when the email itself was
   * saved instead. Null when the copy sent is the one saved.
   */
  fallback: string | null;
};

const sha256 = (value: Uint8Array | string) =>
  createHash("sha256").update(value).digest("hex");

const orNull = (value: string | undefined) => value?.trim() || null;

/**
 * Checks a receipt from the AI and works out what to store, without storing
 * anything yet. Throws ToolInputError for an empty receipt, two copies, a
 * file that isn't what it says, or one that's too big.
 */
export function prepareReceipt(input: ReceiptInput): PreparedReceipt {
  const email = input.email;
  const details: ReceiptDetails = {
    merchant: input.merchant || null,
    purchasedOn: input.purchased_on ?? null,
    subtotalCents:
      input.subtotal === undefined ? null : toCents(input.subtotal),
    taxCents: input.tax === undefined ? null : toCents(input.tax),
    totalCents: input.total === undefined ? null : toCents(input.total),
    rawText: input.text?.trim() || null,
    imagePathname: null,
    filePathname: null,
    fileKind: null,
    fileName: null,
    fileBytes: null,
    emailSubject: orNull(email?.subject),
    emailFrom: orNull(email?.from),
    emailDate: orNull(email?.date),
    emailMessageId: normalizeMessageId(email?.message_id),
    contentHash: null,
    currency:
      input.currency && input.currency !== "CAD" ? input.currency : null,
  };

  if (input.image_jpeg_base64 && input.pdf_base64) {
    throw new ToolInputError(
      "Send one copy of the receipt: its PDF (pdf_base64) or a JPEG (image_jpeg_base64), not both.",
    );
  }

  let image: Uint8Array | null = null;
  let file: PreparedReceipt["file"] = null;
  let fallback: string | null = null;
  const hasEmailBody = Boolean(email?.html?.trim() || email?.text?.trim());

  /*
   * A PDF or JPEG that can't be used is refused, unless the email itself was
   * sent too: then the email is saved instead, so the item still gets a
   * receipt to open, and the answer says why.
   */
  const unusable = (problem: string) => {
    if (!hasEmailBody) throw new ToolInputError(problem);
    fallback = problem;
  };

  if (input.image_jpeg_base64) {
    const jpeg = decodeBase64File(input.image_jpeg_base64, "jpeg");
    if (!jpeg) {
      unusable(
        "The image isn't a JPEG. For a PDF attachment use pdf_base64; with no attachment send the email itself as email.html or email.text.",
      );
    } else if (jpeg.length > MAX_IMAGE_BYTES) {
      const sizeMb = (jpeg.length / (1024 * 1024)).toFixed(1);
      unusable(
        `The image is larger than 3MB (${sizeMb}MB). Compress or resize it under 3MB (JPEG), or send the receipt's text and amounts (or the email itself) instead.`,
      );
    } else {
      image = jpeg;
      details.contentHash = sha256(image);
    }
  } else if (input.pdf_base64) {
    const pdf = decodeBase64File(input.pdf_base64, "pdf");
    if (!pdf) {
      unusable(
        "That file isn't a PDF. Send the PDF attachment's bytes, base64-encoded (plain base64, base64url or a data: URL all work).",
      );
    } else if (pdf.length > MAX_PDF_BYTES) {
      const sizeMb = (pdf.length / (1024 * 1024)).toFixed(1);
      unusable(
        `The PDF is larger than 3MB (${sizeMb}MB). Send its text and amounts instead, or the email itself.`,
      );
    } else {
      file = { kind: "pdf", body: pdf, bytes: pdf.length };
      details.fileKind = "pdf";
      details.fileName = orNull(input.pdf_filename);
      details.fileBytes = pdf.length;
      details.contentHash = sha256(pdf);
    }
  }

  if (!image && !file && hasEmailBody) {
    // No attachment (or one that couldn't be used): the email itself is the receipt.
    const html = email?.html?.trim() ? email.html : null;
    const text = email?.text?.trim() ? email.text : null;
    const document = emailDocument({
      subject: details.emailSubject ?? null,
      from: details.emailFrom ?? null,
      date: details.emailDate ?? null,
      html,
      text,
    });
    const bytes = Buffer.byteLength(document, "utf8");
    file = { kind: "email", body: document, bytes };
    details.fileKind = "email";
    details.fileBytes = bytes;
    details.contentHash = sha256(`${html ?? ""}\u0000${text ?? ""}`);
  }

  const hasDetails = [
    details.merchant,
    details.purchasedOn,
    details.subtotalCents,
    details.taxCents,
    details.totalCents,
    details.rawText,
  ].some((v) => v !== null);
  if (!hasDetails && !image && !file) {
    throw new ToolInputError(
      "The receipt is empty. Send at least its total or text, and a copy: its PDF attachment, a JPEG, or the email itself when there's no attachment.",
    );
  }

  return {
    details,
    source: {
      messageId: details.emailMessageId ?? null,
      contentHash: details.contentHash ?? null,
    },
    image,
    file,
    fallback,
  };
}

/** Saves the prepared copy to the caller's own folder in the private store. */
export async function storePreparedReceipt(
  userId: string,
  prepared: PreparedReceipt,
): Promise<ReceiptDetails> {
  const details = { ...prepared.details };
  // Claimed against the day's upload budget before anything is stored; a
  // refusal is a tool error, and the caller saves nothing.
  const bytes = (prepared.image?.length ?? 0) + (prepared.file?.bytes ?? 0);
  if (bytes > 0) {
    const claim = await claimBlobUpload(userId, bytes);
    if (!claim.allowed) {
      throw new ToolInputError(uploadLimitToolMessage(claim.retryAfterSeconds));
    }
  }
  if (prepared.image) {
    details.imagePathname = newReceiptImagePathname(userId);
    await putReceiptImage(
      details.imagePathname,
      new Blob([new Uint8Array(prepared.image)], { type: IMAGE_CONTENT_TYPE }),
    );
  }
  if (prepared.file) {
    const contentType =
      prepared.file.kind === "pdf" ? PDF_CONTENT_TYPE : EMAIL_CONTENT_TYPE;
    const body = prepared.file.body;
    details.filePathname = newReceiptFilePathname(userId, prepared.file.kind);
    await putReceiptFile(
      details.filePathname,
      new Blob([typeof body === "string" ? body : new Uint8Array(body)], {
        type: contentType,
      }),
      contentType,
    );
  }
  return details;
}

/** Removes copies that were stored but not kept (or were replaced). */
export async function discardReceiptFiles(
  pathnames: (string | null | undefined)[],
) {
  await Promise.all(
    pathnames
      .filter((p): p is string => Boolean(p))
      .map((p) => deleteReceiptImage(p)),
  );
}

/** What the receipt shows, for tool answers. */
export function preparedKind(prepared: PreparedReceipt): ReceiptKind {
  if (prepared.file) return prepared.file.kind;
  return prepared.image ? "photo" : "details";
}

/**
 * The sentence a tool answer adds about the receipt it saved, including why
 * the email was saved instead of a PDF or JPEG that couldn't be used.
 */
export function receiptNote(prepared: PreparedReceipt): string {
  const saved = `Receipt attached (${receiptKindLabel(preparedKind(prepared))}).`;
  return prepared.fallback
    ? `${saved} ${prepared.fallback} The email itself was saved as the receipt instead.`
    : saved;
}

/**
 * The label an assistant puts on an email once what it says is in Budget, so
 * the user (and the next run) can see at a glance which emails are done.
 * Budget never touches email: the assistant applies it with its own tools.
 */
export const EMAIL_LABEL = "Added to Budget";

export const labelEmailNote = `If it came from an email and you can label or tag emails, label that email "${EMAIL_LABEL}" (create the label if it's missing) so the user can see it's been added.`;

const SAVED_AS: Record<ReceiptKind, string> = {
  photo: "with its photo",
  pdf: "with its PDF",
  email: "with a copy of the email",
  file: "with the file",
  details: "(details only, no copy to open)",
};

const NO_COPY =
  "There is no file for the user to open. If you have one, send it with attach_receipt; otherwise tell them they can upload it in Budget.";

const notFound = (what: string, lookup: string): ToolResult => ({
  summary: `No ${what} with that id. Call ${lookup} to find it.`,
  data: {},
  isError: true,
});

type Target =
  | { kind: "expense"; id: string; existing: ExistingReceipt | null }
  | { kind: "pending"; id: string; existing: ExistingReceipt | null }
  | { kind: "income"; id: string; existing: ExistingReceipt | null }
  | { kind: "pending_income"; id: string; existing: ExistingReceipt | null }
  | {
      kind: "fixed_bill_payment";
      fixedItemId: string;
      month: string;
      existing: ExistingReceipt | null;
    };

/** Where an attach_receipt call's receipt goes, or a tool error. */
async function findTarget(
  userId: string,
  input: {
    expense_id?: string;
    pending_id?: string;
    fixed_bill_id?: string;
    month?: string;
    income_id?: string;
  },
): Promise<Target | ToolResult> {
  if (input.income_id) {
    if (!(await incomeExists(userId, input.income_id))) {
      return notFound("take-home entry", "list_income");
    }
    return {
      kind: "income",
      id: input.income_id,
      existing: await selectIncomeReceipt(userId, input.income_id),
    };
  }
  if (input.expense_id) {
    if (!(await selectExpenseById(userId, input.expense_id))) {
      return notFound("expense", "list_expenses");
    }
    return {
      kind: "expense",
      id: input.expense_id,
      existing: await selectExpenseReceipt(userId, input.expense_id),
    };
  }
  if (input.pending_id) {
    if (await selectPendingExpense(userId, input.pending_id)) {
      return {
        kind: "pending",
        id: input.pending_id,
        existing: await selectPendingReceipt(userId, input.pending_id),
      };
    }
    // Income waiting for review: the pay stub for a deposit sent there.
    if (await selectPendingIncomeItem(userId, input.pending_id)) {
      return {
        kind: "pending_income",
        id: input.pending_id,
        existing: await selectPendingIncomeReceipt(userId, input.pending_id),
      };
    }
    return notFound(
      "pending item",
      "list_expenses (or list_income for income)",
    );
  }
  const fixedItemId = String(input.fixed_bill_id);
  const month = String(input.month);
  const payment = await selectBillPaymentTarget(userId, fixedItemId, month);
  if (!payment) {
    return {
      summary: `That fixed bill isn't marked paid for ${month}. Call mark_bill_paid first (find the bill with list_fixed_bills), then attach the receipt.`,
      data: { fixed_bill_id: fixedItemId, month },
      isError: true,
    };
  }
  // A payment made by a saved expense keeps its receipt on that expense.
  if (payment.expenseId) {
    return {
      kind: "expense",
      id: payment.expenseId,
      existing: await selectExpenseReceipt(userId, payment.expenseId),
    };
  }
  return {
    kind: "fixed_bill_payment",
    fixedItemId,
    month,
    existing: payment.existing,
  };
}

const targetData = (target: Target) =>
  target.kind === "fixed_bill_payment"
    ? {
        kind: target.kind,
        fixed_bill_id: target.fixedItemId,
        month: target.month,
      }
    : { kind: target.kind, id: target.id };

/** attach_receipt: a receipt (and its copy) on an expense, pending item, bill payment or take-home entry. */
export async function attachReceiptFor(
  caller: Caller,
  args: unknown,
): Promise<ToolResult> {
  const input = attachReceiptInputSchema.parse(args);
  // Validate the copy and find the target first, so nothing is stored for nothing.
  const prepared = prepareReceipt(input);
  const target = await findTarget(caller.userId, input);
  if ("summary" in target) return target;

  const kind = preparedKind(prepared);
  if (
    target.existing &&
    isSameReceipt(target.existing, {
      ...prepared.source,
      reading: readingOf(prepared.details),
    })
  ) {
    return {
      summary:
        "That receipt is already attached (same email or file), so nothing changed.",
      data: {
        ...targetData(target),
        status: "already_attached",
        receipt_kind: kind,
      },
    };
  }

  // What a receipt says never replaces the file itself: replacing deletes it.
  if (kind === "details" && target.existing?.hasCopy) {
    return {
      summary:
        "Nothing changed: this already has a file the user can open, and you sent only details. To replace it, call attach_receipt again with a copy: the PDF (pdf_base64), a JPEG (image_jpeg_base64), or the email itself (email.html or email.text).",
      data: { ...targetData(target), status: "kept_existing_file" },
    };
  }

  const receipt = await storePreparedReceipt(caller.userId, prepared);
  const result =
    target.kind === "expense"
      ? await setExpenseReceipt(caller.userId, target.id, receipt)
      : target.kind === "pending"
        ? await setPendingReceipt(caller.userId, target.id, receipt)
        : target.kind === "income"
          ? await setIncomeReceipt(caller.userId, target.id, receipt)
          : target.kind === "pending_income"
            ? await setPendingIncomeReceipt(caller.userId, target.id, receipt)
            : await setBillPaymentReceipt(
                caller.userId,
                target.fixedItemId,
                target.month,
                receipt,
              );
  if (!result) {
    await discardReceiptFiles([receipt.imagePathname, receipt.filePathname]);
    return target.kind === "income"
      ? notFound("take-home entry", "list_income")
      : target.kind === "pending_income"
        ? notFound("pending item", "list_income")
        : notFound("expense", "list_expenses");
  }
  await discardReceiptFiles(result.replacedFiles);
  const where =
    target.kind === "fixed_bill_payment"
      ? ` to the ${target.month} payment of that fixed bill`
      : "";
  return {
    summary: `Receipt attached${where} ${SAVED_AS[kind]}. ${kind === "details" ? NO_COPY : "The user can open and download it in Budget."}${prepared.fallback ? ` ${prepared.fallback} The email itself was saved as the receipt instead.` : ""}`,
    data: {
      ...targetData(target),
      status: "attached",
      receipt_kind: kind,
      has_photo: receipt.imagePathname !== null,
      has_file: receipt.filePathname !== null,
      replaced: result.replacedFiles.length > 0,
      replaced_photo: result.replacedFiles.some((p) => p.endsWith(".jpg")),
      ...(prepared.fallback ? { copy_not_saved: prepared.fallback } : {}),
    },
  };
}

const dollars = (cents: number | null | undefined) =>
  cents == null ? null : cents / 100;

/** A total as a person reads it: "$212.40", or "145.17 EUR" in another currency. */
const totalLabel = (cents: number, currency: string | null) =>
  currency && currency !== "CAD"
    ? `${(cents / 100).toFixed(2)} ${currency}`
    : formatMoney(cents);

/** What the reader is given for a saved copy, or null when it can't be read. */
async function readableCopy(
  saved: SavedReceipt,
): Promise<ReadableReceipt | null> {
  if (!saved.pathname) return null;
  if (saved.kind === "file" && !isReadableText(saved.fileName ?? "", "")) {
    return null;
  }
  const stored = await readReceiptFile(saved.pathname);
  if (!stored || stored.length === 0) return null;
  if (saved.kind === "pdf") {
    const bytes = servableBytes(stored, "pdf");
    return bytes ? { kind: "pdf", bytes } : null;
  }
  if (saved.kind === "photo") {
    return { kind: "jpeg", bytes: servableBytes(stored, "jpeg") ?? stored };
  }
  const text = new TextDecoder().decode(stored);
  return {
    kind: "text",
    text: saved.kind === "email" ? emailHtmlToText(text) : text,
  };
}

/** The bank's record of a charge, for an AI app. */
export const bankRecordData = (r: BankRecord) => ({
  bank: r.bank,
  account: r.account,
  last_four: r.mask,
  date: r.date,
  listed_as: r.name,
  merchant: r.merchant,
  amount: dollars(r.amountCents),
});

const fieldsData = (fields: ScannedFields) => ({
  merchant: fields.merchant ?? null,
  purchased_on: fields.purchasedOn ?? null,
  subtotal: dollars(fields.subtotalCents),
  tax: dollars(fields.taxCents),
  total: dollars(fields.totalCents),
  currency: fields.currency ?? null,
  text: fields.rawText ?? null,
});

/**
 * read_receipt: what a saved receipt says (as read when it was saved), and
 * with `read_file` a fresh AI reading of its PDF, photo or email. Changes
 * nothing: to fix an expense's amount from it, ask the user, then edit_expense.
 */
export async function readSavedReceiptFor(
  caller: Caller,
  args: unknown,
): Promise<ToolResult> {
  const input = readReceiptInputSchema.parse(args);
  const saved = input.expense_id
    ? await selectExpenseSavedReceipt(caller.userId, input.expense_id)
    : await selectPendingSavedReceipt(caller.userId, String(input.pending_id));
  const record =
    !saved && input.expense_id
      ? (await selectExpenseById(caller.userId, input.expense_id))?.bankRecord
      : null;
  if (record) {
    return {
      summary: `No receipt yet, only the bank's record: ${record.name}, ${formatMoney(record.amountCents)} on ${record.date} (${record.bank}). When you find the real receipt, attach it with attach_receipt and this expense_id; it takes the bank record's place.`,
      data: {
        receipt_kind: "bank_record",
        bank_record: bankRecordData(record),
      },
    };
  }
  if (!saved) {
    return {
      summary:
        "No receipt saved with that item (or no item with that id). Check the id with list_expenses.",
      data: {},
      isError: true,
    };
  }

  const data: Record<string, unknown> = {
    receipt_kind: saved.kind,
    file_name: saved.fileName,
    email: saved.emailSubject
      ? {
          subject: saved.emailSubject,
          from: saved.emailFrom,
          date: saved.emailDate,
        }
      : null,
    saved_reading: fieldsData({
      merchant: saved.merchant ?? undefined,
      purchasedOn: saved.purchasedOn ?? undefined,
      subtotalCents: saved.subtotalCents ?? undefined,
      taxCents: saved.taxCents ?? undefined,
      totalCents: saved.totalCents ?? undefined,
      currency: saved.currency ?? undefined,
      rawText: saved.rawText ?? undefined,
    }),
  };

  if (!input.read_file) {
    const total =
      saved.totalCents == null
        ? "No total was read off it when it was saved."
        : `It says ${totalLabel(saved.totalCents, saved.currency)}.`;
    return {
      summary: `The ${receiptKindLabel(saved.kind)}. ${total} Pass read_file: true to read the file itself again.`,
      data,
    };
  }

  const readable = await readableCopy(saved);
  if (!readable) {
    return {
      summary: `This ${receiptKindLabel(saved.kind)} has no file that can be read (only a PDF, photo, email or text file can be).`,
      data: { ...data, read: "unreadable" },
    };
  }
  if (!(await canReadReceiptsOf(caller.userId))) {
    return {
      summary:
        "Reading a receipt's file with AI needs a paid Budget plan that includes it (the user can see them on Budget's Plans page). The saved details are still here.",
      data: { ...data, read: "not_in_plan" },
      isError: true,
    };
  }
  const claim = await claimReceiptScan(caller.userId);
  if (!claim.allowed) {
    return {
      summary: claim.message,
      data: {
        ...data,
        read: "limited",
        retry_after_seconds: claim.retryAfterSeconds,
      },
      isError: true,
    };
  }
  const scan = await readReceiptSafely(readable);
  if (scan.unavailable) {
    return {
      summary: "Reading receipts is unavailable right now. Try again later.",
      data: { ...data, read: "unavailable" },
      isError: true,
    };
  }
  const total =
    scan.fields.totalCents === undefined
      ? "No total could be read off it."
      : `It reads ${totalLabel(scan.fields.totalCents, scan.fields.currency ?? null)}.`;
  return {
    summary: `Read the ${receiptKindLabel(saved.kind)}. ${total} Nothing was changed: to fix the expense's amount, tell the user and ask (in CAD, what their card was charged, if it's another currency), then call edit_expense.`,
    data: { ...data, read: "read", reading: fieldsData(scan.fields) },
  };
}

/** Runs `tool`, turning a ToolInputError into a tool error the AI can read. */
export async function friendly(
  tool: () => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    return await tool();
  } catch (error) {
    if (error instanceof ToolInputError) {
      return { summary: error.message, data: {}, isError: true };
    }
    throw error;
  }
}
