import "server-only";
import { createHash } from "node:crypto";
import { canReadReceipts } from "@/dal/receipt-reading-access";
import { claimReceiptScan } from "@/dal/receipt-scans";
import { claimBlobUpload } from "@/dal/receipt-upload-limits";
import {
  countExpensesSharingReceipt,
  selectExpenseById,
  setExpenseReceipt,
} from "@/db/expenses";
import { selectIncomeById } from "@/db/income";
import { setIncomeReceipt } from "@/db/receipt-files";
import { emailDocument, emailHtmlToText } from "@/lib/email-html";
import type { ReceiptDetails } from "@/lib/pending-expenses";
import {
  NOT_IN_PLAN,
  type ReadableReceipt,
  readReceiptSafely,
  type ScanResult,
} from "@/lib/receipt-ai";
import {
  EMAIL_CONTENT_TYPE,
  FILE_CONTENT_TYPE,
  MAX_EMAIL_HTML_CHARS,
  newReceiptFilePathname,
  PDF_CONTENT_TYPE,
} from "@/lib/receipt-files";
import {
  IMAGE_CONTENT_TYPE,
  newReceiptImagePathname,
} from "@/lib/receipt-image";
import {
  deleteReceiptImage,
  putReceiptFile,
  putReceiptImage,
} from "@/lib/receipt-store";
import {
  classifyUpload,
  type IncomeUploadResponse,
  isReadableText,
  type UploadReading,
  type UploadResponse,
  uploadName,
} from "@/lib/receipt-upload";

/*
 * A file the user uploads in Budget as one of their expenses' receipt (or a
 * take-home entry's pay stub): a PDF, a photo, an email (HTML) or any other
 * file. It replaces the receipt the expense had (on every part of a split). PDFs, photos and text are read
 * with AI, counted against the same scan limit as photo scans, so the user
 * can confirm the amount. Called by the upload route with the Clerk user id
 * it already checked.
 */

/** Why an upload was refused, with the HTTP status the route answers. */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** For a 429: whole seconds until the user can try again. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export type Upload = { bytes: Uint8Array; name: string; type: string };

/** Removes copies that were stored but not kept, or were replaced. */
const discardReceiptFiles = (pathnames: (string | null | undefined)[]) =>
  Promise.all(
    pathnames
      .filter((p): p is string => Boolean(p))
      .map((p) => deleteReceiptImage(p)),
  );

const sha256 = (value: Uint8Array | string) =>
  createHash("sha256").update(value).digest("hex");

/** What the reader is given, or null when the file can't be read. */
function readableOf(
  kind: ReturnType<typeof classifyUpload>,
  upload: Upload,
  html: string | null,
): ReadableReceipt | null {
  if (kind === "photo") return { kind: "jpeg", bytes: upload.bytes };
  if (kind === "pdf") return { kind: "pdf", bytes: upload.bytes };
  if (kind === "email" && html)
    return { kind: "text", text: emailHtmlToText(html) };
  if (kind === "file" && isReadableText(upload.name, upload.type)) {
    return { kind: "text", text: new TextDecoder().decode(upload.bytes) };
  }
  return null;
}

/**
 * Stores the file and reads it (when it can be read and the scan limit
 * allows), returning the receipt to save on its target. Throws an
 * UploadError when it can't be kept.
 */
async function storeUpload(
  userId: string,
  upload: Upload,
): Promise<{
  details: ReceiptDetails;
  kind: UploadResponse["kind"];
  reading: UploadReading;
}> {
  const kind = classifyUpload(upload.bytes, upload.name, upload.type);
  const name = uploadName(upload.name);
  let html: string | null = null;
  if (kind === "email") {
    html = new TextDecoder().decode(upload.bytes);
    if (html.length > MAX_EMAIL_HTML_CHARS) {
      throw new UploadError("That email is too large to save.", 413);
    }
  }

  // What goes in the store, worked out first so its size can be claimed
  // against the day's upload budget before anything is stored or read.
  const fileKind =
    kind === "photo"
      ? null
      : kind === "pdf"
        ? "pdf"
        : kind === "email"
          ? "email"
          : "file";
  const body: Uint8Array<ArrayBuffer> | string =
    fileKind === "email"
      ? emailDocument({
          subject: name?.replace(/\.html?$/i, "") ?? null,
          from: null,
          date: null,
          html,
          text: null,
        })
      : new Uint8Array(upload.bytes);
  const storedBytes =
    typeof body === "string" ? Buffer.byteLength(body, "utf8") : body.length;

  // Every upload counts, readable or not, so files the reader can't open
  // (a .docx, a zip) can't fill the store without limit either.
  const uploadClaim = await claimBlobUpload(userId, storedBytes);
  if (!uploadClaim.allowed) {
    throw new UploadError(
      uploadClaim.message,
      429,
      uploadClaim.retryAfterSeconds,
    );
  }

  const readable = readableOf(kind, upload, html);
  let reading: ScanResult | null = null;
  let limited: string | undefined;
  if (readable && !(await canReadReceipts())) {
    reading = NOT_IN_PLAN;
  } else if (readable) {
    const claim = await claimReceiptScan(userId);
    if (claim.allowed) reading = await readReceiptSafely(readable);
    else limited = claim.message;
  }
  const fields = reading?.fields ?? {};

  const details: ReceiptDetails = {
    merchant: fields.merchant ?? null,
    purchasedOn: fields.purchasedOn ?? null,
    subtotalCents: fields.subtotalCents ?? null,
    taxCents: fields.taxCents ?? null,
    totalCents: fields.totalCents ?? null,
    rawText: fields.rawText ?? null,
    imagePathname: null,
    filePathname: null,
    fileKind: null,
    fileName: name,
    fileBytes: upload.bytes.length,
    currency: fields.currency ?? null,
    contentHash: sha256(upload.bytes),
  };

  if (fileKind === null) {
    details.imagePathname = newReceiptImagePathname(userId);
    await putReceiptImage(
      details.imagePathname,
      new Blob([new Uint8Array(upload.bytes)], { type: IMAGE_CONTENT_TYPE }),
    );
  } else {
    const contentType =
      fileKind === "pdf"
        ? PDF_CONTENT_TYPE
        : fileKind === "email"
          ? EMAIL_CONTENT_TYPE
          : FILE_CONTENT_TYPE;
    details.fileKind = fileKind;
    details.filePathname = newReceiptFilePathname(userId, fileKind);
    if (fileKind === "email") {
      details.emailSubject = name?.replace(/\.html?$/i, "") ?? null;
      details.fileBytes = storedBytes;
    }
    await putReceiptFile(
      details.filePathname,
      new Blob([body], { type: contentType }),
      contentType,
    );
  }

  return {
    details,
    kind: kind === "photo" ? "photo" : (details.fileKind ?? "file"),
    reading: {
      recognised: reading?.recognised ?? false,
      fields,
      ...(reading?.unavailable ? { unavailable: true } : {}),
      ...(reading?.notInPlan ? { notInPlan: true } : {}),
      ...(limited ? { limited } : {}),
      ...(readable ? {} : { unreadable: true }),
    },
  };
}

export async function uploadExpenseReceipt(
  userId: string,
  expenseId: string,
  upload: Upload,
): Promise<UploadResponse> {
  // The expense first, so a wrong id stores and reads nothing.
  const expense = await selectExpenseById(userId, expenseId);
  if (!expense) throw new UploadError("That expense wasn't found.", 404);

  const { details, kind, reading } = await storeUpload(userId, upload);
  const saved = await setExpenseReceipt(userId, expenseId, details);
  if (!saved) {
    await discardReceiptFiles([details.imagePathname, details.filePathname]);
    throw new UploadError("That expense wasn't found.", 404);
  }
  await discardReceiptFiles(saved.replacedFiles);

  return {
    kind,
    reading,
    expense: {
      id: expense.id,
      amountCents: expense.amountCents,
      parts: Math.max(1, await countExpensesSharingReceipt(userId, expenseId)),
    },
  };
}

/**
 * A pay stub (or any file) the user uploads for one of their take-home
 * entries, such as a repeating paycheque they added by hand. It replaces the
 * receipt the entry had; nothing else about the entry changes here.
 */
export async function uploadIncomeReceipt(
  userId: string,
  incomeId: string,
  upload: Upload,
): Promise<IncomeUploadResponse> {
  const entry = await selectIncomeById(userId, incomeId);
  if (!entry) throw new UploadError("That take-home entry wasn't found.", 404);

  const { details, kind, reading } = await storeUpload(userId, upload);
  const saved = await setIncomeReceipt(userId, incomeId, details);
  if (!saved) {
    await discardReceiptFiles([details.imagePathname, details.filePathname]);
    throw new UploadError("That take-home entry wasn't found.", 404);
  }
  await discardReceiptFiles(saved.replacedFiles);

  return {
    kind,
    reading,
    income: { id: entry.id, amountCents: entry.amountCents },
  };
}
