import { z } from "zod";
import {
  type MatchableBill,
  matchBills,
  nameScore,
  tokens,
} from "@/lib/bill-matching";
import type { Category } from "@/lib/categories";
import {
  type MerchantMemory,
  merchantKey,
  rememberedCategory,
} from "@/lib/merchant-memory";
import { monthOfDate } from "@/lib/month";

/*
 * What to do with each transaction a linked bank reports. Pure functions:
 * src/dal/bank-sync.ts loads what's already in Budget, asks `planImport`, and
 * carries out the answer.
 *
 * The rules, in order:
 * 1. Money moved between the user's own accounts (a card payment) is a
 *    transfer, never spending.
 * 2. A charge or deposit already in Budget, typed in or sent by an AI app, is
 *    linked to it, never added again. If it was waiting on Review, the bank
 *    confirms it, so it's approved.
 * 3. Every other charge is added to the expenses straight away, as its fixed
 *    bill's payment when it is one. The bank is the proof, so nothing waits on
 *    Review. A receipt is attached later (src/dal/bank-receipts.ts).
 * 4. Half of a transfer (a payment to a card that isn't linked yet) is held
 *    until its other half shows up: it isn't spending.
 * 5. A deposit goes to Review, since it may be take-home or someone paying the
 *    user back. One that is surely take-home (`isKnownIncome`, or a repeating
 *    paycheque) is then approved by itself.
 */

/**
 * The Clerk features that unlock linking banks, and how many each allows.
 * Plaid bills for every linked bank, so each goes on a plan priced for it.
 */
const BANK_FEATURES = [
  { feature: "banks_1", banks: 1 },
  { feature: "banks_3", banks: 3 },
  { feature: "banks_5", banks: 5 },
];

/** What the biggest plan allows. */
export const MAX_BANKS = Math.max(...BANK_FEATURES.map((f) => f.banks));

/** How many banks someone may link: the most any of their features allows. */
export const bankLimit = (has: (feature: string) => boolean) =>
  Math.max(
    0,
    ...BANK_FEATURES.filter((f) => has(f.feature)).map((f) => f.banks),
  );

/** "1 bank", "3 banks". */
export const countBanks = (n: number) => `${n} ${n === 1 ? "bank" : "banks"}`;

/** The most history Plaid can ask a bank for, in days (24 months). */
export const HISTORY_DAYS = 730;

/** A charge posts up to this many days from the date on its receipt. */
export const MATCH_WINDOW_DAYS = 5;

/** With names that don't look alike, only a date this close is a match. */
const UNNAMED_WINDOW_DAYS = 2;

/** How alike a saved expense and a bank charge must read to be the same. */
const SAME_NAME_SCORE = 0.5;

export type BankAccountType =
  | "chequing"
  | "savings"
  | "credit_card"
  | "line_of_credit"
  | "unsupported";

export type BankConnectionStatus =
  | "ok"
  | "login_required"
  | "error"
  | "disconnected";

export type BankOutcome =
  | "new"
  | "waiting"
  | "added"
  | "review"
  | "matched"
  | "transfer"
  | "refund"
  | "seen";

/** Shown next to each transaction under "Recent bank activity". */
export const OUTCOME_LABELS: Record<BankOutcome, string> = {
  new: "Not imported yet",
  waiting: "Transfer, waiting for the other account",
  added: "Added",
  review: "Sent to Review",
  matched: "Already in Budget",
  transfer: "Transfer",
  refund: "Refund, not counted",
  seen: "Imported before",
};

/** Plaid's account type and subtype as one of Budget's account types. */
export function bankAccountType(
  type: string,
  subtype: string | null | undefined,
): BankAccountType {
  if (subtype?.includes("line of credit")) return "line_of_credit";
  if (type === "credit") return "credit_card";
  if (type === "depository") {
    return subtype === "savings" ? "savings" : "chequing";
  }
  return "unsupported";
}

/** Plaid's spending categories as Budget's, for a first guess on Review. */
const PLAID_CATEGORIES: [prefix: string, category: Category][] = [
  ["FOOD_AND_DRINK_GROCERIES", "Groceries"],
  ["FOOD_AND_DRINK", "Dining"],
  ["RENT_AND_UTILITIES_RENT", "Housing"],
  ["RENT_AND_UTILITIES", "Utilities"],
  ["HOME_IMPROVEMENT", "Housing"],
  ["GENERAL_SERVICES_AUTOMOTIVE", "Auto"],
  ["GENERAL_SERVICES_INSURANCE", "Insurance"],
  ["TRANSPORTATION", "Transportation"],
  ["TRAVEL", "Transportation"],
  ["MEDICAL", "Health"],
  ["PERSONAL_CARE", "Personal"],
  ["ENTERTAINMENT", "Entertainment"],
  ["BANK_FEES", "Debt"],
  ["LOAN_PAYMENTS_STUDENT_LOAN", "Student Loan"],
  ["LOAN_PAYMENTS_MORTGAGE", "Housing"],
  ["LOAN_PAYMENTS_CREDIT_CARD", "Debt"],
  ["LOAN_PAYMENTS_LINE_OF_CREDIT", "Debt"],
  ["LOAN_PAYMENTS", "Loan"],
];

export function categoryFromPlaid(code: string | null): Category {
  const hit = PLAID_CATEGORIES.find(([prefix]) => code?.startsWith(prefix));
  return hit?.[1] ?? "Other";
}

/** A posted transaction on an account the user matched to a Budget account. */
export type FeedTransaction = {
  id: string;
  accountId: string;
  accountType: Exclude<BankAccountType, "unsupported">;
  /** YYYY-MM-DD. */
  date: string;
  /** Positive: money out. Negative: money in. */
  amountCents: number;
  name: string;
  merchant: string | null;
  plaidCategory: string | null;
};

export type KnownExpense = {
  /** One expense, or every part of a split receipt. */
  ids: string[];
  /** Null: the primary chequing account. */
  accountId: string | null;
  date: string;
  amountCents: number;
  description: string;
  merchant: string | null;
};

export type KnownPending = Omit<KnownExpense, "ids"> & { id: string };

export type KnownTransfer = {
  id: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  date: string;
  amountCents: number;
  fromLinked: boolean;
  toLinked: boolean;
};

export type KnownIncome = {
  id: string;
  kind: "income" | "pending";
  accountId: string | null;
  date: string;
  amountCents: number;
};

export type FeedBill = MatchableBill & {
  category: string;
  startMonth: string;
  endMonth: string | null;
  seriesId: string;
};

/** What's already in Budget and not yet linked to a bank transaction. */
export type FeedContext = {
  primaryAccountId: string | null;
  expenses: KnownExpense[];
  pendingExpenses: KnownPending[];
  transfers: KnownTransfer[];
  income: KnownIncome[];
  bills: FeedBill[];
  /** `seriesId|YYYY-MM` for months an expense already paid. */
  paidBills: Set<string>;
  memory: MerchantMemory;
};

export type FeedAction =
  | { kind: "match_expense"; tx: FeedTransaction; expenseIds: string[] }
  | { kind: "match_pending"; tx: FeedTransaction; pendingId: string }
  | { kind: "match_income"; tx: FeedTransaction; income: KnownIncome }
  | {
      kind: "transfer";
      /** The side money left, and the side it reached. One may be missing. */
      out: FeedTransaction | null;
      in: FeedTransaction | null;
      /** A transfer already recorded in Budget, to link instead of adding. */
      transferId: string | null;
    }
  | {
      kind: "expense";
      tx: FeedTransaction;
      category: string;
      fixedItemId: string | null;
      /** The category is Plaid's guess, not one the user picked before. */
      guessed: boolean;
    }
  | { kind: "income"; tx: FeedTransaction }
  | { kind: "refund"; tx: FeedTransaction }
  | { kind: "wait"; tx: FeedTransaction };

const DAY_MS = 86_400_000;

export const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS,
  );

const isDebt = (tx: FeedTransaction) =>
  tx.accountType === "credit_card" || tx.accountType === "line_of_credit";

/** What the user sees the charge called. */
export const transactionLabel = (tx: {
  merchant: string | null;
  name: string;
}) => (tx.merchant ?? tx.name).trim();

/**
 * Names a bank gives to many different payees, so the category picked for one
 * says nothing about the next.
 */
const GENERIC =
  /\b(e-?\s?transfer|e-?tfr|interac|transfer|tfr|cheque|chq|withdrawal|abm|atm|bill payment|online payment|pay(ment)? (to|sent)|paypal|square|sq)\b/i;

export const isGenericName = (name: string) =>
  GENERIC.test(name) || tokens(name).length === 0;

/** Plaid's codes for moving money between one's own accounts. */
const OWN_TRANSFER =
  /^(LOAN_PAYMENTS_CREDIT_CARD_PAYMENT|LOAN_PAYMENTS_LINE_OF_CREDIT_PAYMENT|TRANSFER_(IN|OUT)_(ACCOUNT_TRANSFER|SAVINGS))/;
const TRANSFER_NAME =
  /\b(transfer|tfr|trsf|payment|pymt|pmt|paiement|visa|mastercard)\b/i;

/** How banks write a card payment or a move between accounts themselves. */
const OWN_TRANSFER_NAME =
  /\b(tfr|trsf|tf)[\s-]*(to|from|#?\d)|\bc\/c\b|\bcredit card (payment|pymt|pmt)\b|\bpayment (received|-? ?thank you)/i;

/** Surely between the user's own accounts, even with only one side known. */
const isOwnTransfer = (tx: FeedTransaction) =>
  OWN_TRANSFER.test(tx.plaidCategory ?? "") || OWN_TRANSFER_NAME.test(tx.name);

const readsAsTransfer = (tx: FeedTransaction) =>
  isOwnTransfer(tx) ||
  (!/\be-?\s?(transfer|tfr)\b|\binterac\b/i.test(tx.name) &&
    TRANSFER_NAME.test(tx.name));

/** Plaid's codes that mean a shop: money in from one is a refund. */
const SHOP =
  /^(FOOD_AND_DRINK|GENERAL_MERCHANDISE|HOME_IMPROVEMENT|MEDICAL|PERSONAL_CARE|GENERAL_SERVICES|TRANSPORTATION|TRAVEL|ENTERTAINMENT|RENT_AND_UTILITIES|BANK_FEES)/;

/**
 * Takes the best candidate out of `pool`, or nothing when it isn't clear. A
 * name that reads the same wins; otherwise only a lone candidate within a
 * couple of days counts, since emails and banks often name a shop differently.
 */
function takeMatch<T extends KnownExpense | KnownPending>(
  pool: T[],
  tx: FeedTransaction,
  primaryAccountId: string | null,
): T | null {
  const pick = bestMatch(
    pool.filter((e) => (e.accountId ?? primaryAccountId) === tx.accountId),
    tx,
  );
  if (pick) pool.splice(pool.indexOf(pick), 1);
  return pick;
}

/** The entry that is the same purchase as `tx`, by amount, day and name. */
export function bestMatch<
  T extends Pick<
    KnownExpense,
    "amountCents" | "date" | "description" | "merchant"
  >,
>(
  pool: T[],
  tx: Pick<FeedTransaction, "amountCents" | "date" | "name" | "merchant">,
): T | null {
  const close = pool.filter(
    (e) =>
      e.amountCents === tx.amountCents &&
      Math.abs(daysBetween(e.date, tx.date)) <= MATCH_WINDOW_DAYS,
  );
  const charge = {
    merchant: transactionLabel(tx),
    description: tx.name,
    amountCents: tx.amountCents,
    date: tx.date,
  };
  const scored = close
    .map((e) => ({
      e,
      days: Math.abs(daysBetween(e.date, tx.date)),
      name: nameScore(
        {
          id: "",
          name: e.description,
          merchant: e.merchant,
          amountCents: e.amountCents,
          dueDay: null,
        },
        charge,
      ),
    }))
    .sort((a, b) => a.days - b.days || b.name - a.name);
  const named = scored.find((s) => s.name >= SAME_NAME_SCORE);
  const near = scored.filter((s) => s.days <= UNNAMED_WINDOW_DAYS);
  return (named ?? (near.length === 1 ? near[0] : undefined))?.e ?? null;
}

/** A transfer already in Budget that `tx` is one side of. */
function recordedTransfer(
  transfers: KnownTransfer[],
  tx: FeedTransaction,
): KnownTransfer | undefined {
  const out = tx.amountCents > 0;
  return transfers
    .filter(
      (t) =>
        t.amountCents === Math.abs(tx.amountCents) &&
        (out
          ? t.fromAccountId === tx.accountId && !t.fromLinked
          : t.toAccountId === tx.accountId && !t.toLinked) &&
        Math.abs(daysBetween(t.date, tx.date)) <= MATCH_WINDOW_DAYS,
    )
    .sort(
      (a, b) =>
        Math.abs(daysBetween(a.date, tx.date)) -
        Math.abs(daysBetween(b.date, tx.date)),
    )[0];
}

/** Finds the other side of each move between the user's own accounts. */
function planTransfers(
  txs: FeedTransaction[],
  context: FeedContext,
  done: Set<string>,
): FeedAction[] {
  const actions: FeedAction[] = [];
  const recorded = context.transfers.map((t) => ({ ...t }));

  for (const tx of txs) {
    const known = recordedTransfer(recorded, tx);
    if (!known) continue;
    const out = tx.amountCents > 0;
    if (out) known.fromLinked = true;
    else known.toLinked = true;
    done.add(tx.id);
    actions.push({
      kind: "transfer",
      out: out ? tx : null,
      in: out ? null : tx,
      transferId: known.id,
    });
  }

  for (const out of txs) {
    if (out.amountCents <= 0 || done.has(out.id)) continue;
    const other = txs
      .filter(
        (t) =>
          !done.has(t.id) &&
          t.amountCents === -out.amountCents &&
          t.accountId !== out.accountId &&
          Math.abs(daysBetween(out.date, t.date)) <= MATCH_WINDOW_DAYS &&
          // Equal amounts alone could be a coincidence: a $50 shop and a $50
          // deposit. Both must be able to be a transfer, and one must say so.
          !SHOP.test(out.plaidCategory ?? "") &&
          !SHOP.test(t.plaidCategory ?? "") &&
          (readsAsTransfer(out) || readsAsTransfer(t)),
      )
      .sort(
        (a, b) =>
          Math.abs(daysBetween(out.date, a.date)) -
          Math.abs(daysBetween(out.date, b.date)),
      )[0];
    if (!other) continue;
    done.add(out.id);
    done.add(other.id);
    actions.push({ kind: "transfer", out, in: other, transferId: null });
  }
  return actions;
}

function planCharge(
  tx: FeedTransaction,
  context: FeedContext,
  paidBills: Set<string>,
): FeedAction {
  const expense = takeMatch(context.expenses, tx, context.primaryAccountId);
  if (expense) return { kind: "match_expense", tx, expenseIds: expense.ids };
  const pending = takeMatch(
    context.pendingExpenses,
    tx,
    context.primaryAccountId,
  );
  if (pending) return { kind: "match_pending", tx, pendingId: pending.id };

  if (isOwnTransfer(tx)) return { kind: "wait", tx };

  const month = monthOfDate(tx.date);
  const bills = context.bills.filter(
    (b) =>
      b.startMonth <= month &&
      (b.endMonth === null || b.endMonth >= month) &&
      !paidBills.has(`${b.seriesId}|${month}`),
  );
  const match = matchBills(bills, {
    merchant: transactionLabel(tx),
    description: tx.name,
    amountCents: tx.amountCents,
    date: tx.date,
  })[0];
  const bill = match && bills.find((b) => b.id === match.bill.id);
  if (match && bill && match.kind !== "amount_far") {
    paidBills.add(`${bill.seriesId}|${month}`);
    return {
      kind: "expense",
      tx,
      category: bill.category,
      fixedItemId: bill.id,
      guessed: false,
    };
  }

  const known = isGenericName(transactionLabel(tx))
    ? undefined
    : rememberedCategory(context.memory, tx.merchant, tx.name);
  return {
    kind: "expense",
    tx,
    category: known?.category ?? categoryFromPlaid(tx.plaidCategory),
    fixedItemId: null,
    guessed: known === undefined,
  };
}

function planDeposit(tx: FeedTransaction, income: KnownIncome[]): FeedAction {
  // Money in on a card is a payment or a refund, never take-home.
  if (isDebt(tx)) {
    return readsAsTransfer(tx) ? { kind: "wait", tx } : { kind: "refund", tx };
  }
  const index = income.findIndex(
    (i) =>
      i.amountCents === -tx.amountCents &&
      (i.accountId === null || i.accountId === tx.accountId) &&
      Math.abs(daysBetween(i.date, tx.date)) <= MATCH_WINDOW_DAYS,
  );
  if (index >= 0) {
    const [match] = income.splice(index, 1);
    if (match) return { kind: "match_income", tx, income: match };
  }
  if (SHOP.test(tx.plaidCategory ?? "")) return { kind: "refund", tx };
  if (isOwnTransfer(tx)) return { kind: "wait", tx };
  return { kind: "income", tx };
}

/**
 * One action per transaction (one per pair, for transfers), oldest first.
 * Nothing in Budget is matched twice. Doesn't change `context`.
 */
export function planImport(
  transactions: FeedTransaction[],
  context: FeedContext,
): FeedAction[] {
  const txs = transactions
    .filter((t) => t.amountCents !== 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const pools: FeedContext = {
    ...context,
    expenses: [...context.expenses],
    pendingExpenses: [...context.pendingExpenses],
  };
  const income = [...context.income];
  const paidBills = new Set(context.paidBills);
  const done = new Set<string>();

  const actions = planTransfers(txs, context, done);
  for (const tx of txs) {
    if (done.has(tx.id)) continue;
    actions.push(
      tx.amountCents > 0
        ? planCharge(tx, pools, paidBills)
        : planDeposit(tx, income),
    );
  }
  return actions;
}

/* ---------- Take-home ---------- */

/** Plaid's codes for pay, pensions, benefits and interest, not its "other". */
const INCOME_CODE = /^INCOME_(?!OTHER)/;
const PAYROLL_NAME = /\b(payroll|salary|paie)\b/i;
/** Anyone can send one, for anything, so its name alone proves nothing. */
const E_TRANSFER = /\be-?\s?(transfer|trf|tfr)\b|\binterac\b|\bvirement\b/i;

/** A saved take-home entry, or a share of a split, as the memory reads it. */
export type PayerChoice = { names: (string | null)[]; takeHome: boolean };

/** Payer → whether their last payment was take-home. `choices`: newest first. */
export function buildPayerMemory(
  choices: Iterable<PayerChoice>,
): Map<string, boolean> {
  const memory = new Map<string, boolean>();
  for (const { names, takeHome } of choices) {
    for (const name of names) {
      const key = merchantKey(name);
      if (key && !memory.has(key)) memory.set(key, takeHome);
    }
  }
  return memory;
}

/**
 * Whether a deposit is surely take-home: the last one from this payer was, or
 * the bank says it's pay. Anything else needs the user.
 */
export function isKnownIncome(
  tx: Pick<FeedTransaction, "name" | "merchant" | "plaidCategory">,
  memory: ReadonlyMap<string, boolean>,
): boolean {
  if (E_TRANSFER.test(tx.name)) return false;
  const label = transactionLabel(tx);
  if (!isGenericName(label)) {
    const last = memory.get(merchantKey(label) ?? "");
    if (last !== undefined) return last;
  }
  return INCOME_CODE.test(tx.plaidCategory ?? "") || PAYROLL_NAME.test(tx.name);
}

/* ---------- What the Accounts page shows ---------- */

export type LinkedBankAccount = {
  id: string;
  name: string;
  mask: string | null;
  type: BankAccountType;
  currency: string | null;
  accountId: string | null;
  ignored: boolean;
  /** Its oldest transaction's day, or null before any came in. */
  since: string | null;
};

/** Whether a bank gives its cards' statement details. Null: not asked yet. */
export type BankStatementAccess = "ok" | "consent" | "unavailable";

export type BankConnection = {
  id: string;
  institutionName: string;
  status: BankConnectionStatus;
  historyComplete: boolean;
  lastSyncedAt: string | null;
  bankUpdatedAt: string | null;
  statements: BankStatementAccess | null;
  /** Plaid's last try at this bank failed. It tries again by itself. */
  notResponding: boolean;
  accounts: LinkedBankAccount[];
};

export type BankActivity = {
  id: string;
  date: string;
  label: string;
  accountName: string;
  amountCents: number;
  outcome: BankOutcome;
};

/** Budget keeps one currency, so only Canadian-dollar accounts import. */
export const canImport = (a: Pick<LinkedBankAccount, "type" | "currency">) =>
  a.type !== "unsupported" && (a.currency === null || a.currency === "CAD");

/** Where a bank account goes: one of the user's accounts, a new one, or nowhere. */
export const bankTargetSchema = z.union([
  z.enum(["new", "ignore"]),
  z.uuid("Pick an account."),
]);
export type BankTarget = z.infer<typeof bankTargetSchema>;
