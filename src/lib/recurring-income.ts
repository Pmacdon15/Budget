import { z } from "zod";
import type { ReceiptKind } from "@/lib/receipt-files";
import { idSchema, incomeSchema, monthSchema } from "@/lib/schemas";

/*
 * Repeating take-home: a paycheque expected every month. It's optional and
 * never counts on its own; each month the user adds it (at the usual amount or
 * a different one) or skips it. Shared by the browser and the server.
 */

/** Set up or edit a repeating paycheque. `month` is where it starts (or the month being viewed when editing). */
export const recurringIncomeSchema = incomeSchema.pick({
  label: true,
  amount: true,
  month: true,
});

/** Adds this month's deposit for a repeating paycheque, at whatever amount actually landed. */
export const recordRecurringIncomeSchema = z.object({
  recurringId: idSchema,
  month: monthSchema,
  amount: incomeSchema.shape.amount,
  receivedOn: incomeSchema.shape.receivedOn,
});

/** Skips (or un-skips) one month of a repeating paycheque. */
export const recurringMonthSchema = z.object({
  recurringId: idSchema,
  month: monthSchema,
});

export type RecurringIncomeFormValues = z.input<typeof recurringIncomeSchema>;
export type RecurringIncomeInput = z.output<typeof recurringIncomeSchema>;
export type RecordRecurringIncomeFormValues = z.input<
  typeof recordRecurringIncomeSchema
>;
export type RecordRecurringIncomeInput = z.output<
  typeof recordRecurringIncomeSchema
>;
export type RecurringMonthInput = z.output<typeof recurringMonthSchema>;

export type RecurringIncome = {
  id: string;
  label: string;
  amountCents: number;
  startMonth: string;
  endMonth: string | null;
};

/** Where a repeating paycheque stands in one month. */
export type RecurringIncomeStatus =
  | { state: "expected" }
  | {
      state: "added";
      amountCents: number;
      /** The take-home entry it became that month. */
      incomeId: string;
      receivedOn: string | null;
      /** Its pay stub (or deposit email), if any. */
      receiptId: string | null;
      receiptKind: ReceiptKind | null;
    }
  | { state: "skipped" };

export type RecurringIncomeForMonth = RecurringIncome & {
  status: RecurringIncomeStatus;
};

export function isActiveIn(item: RecurringIncome, month: string) {
  return (
    item.startMonth <= month &&
    (item.endMonth === null || item.endMonth >= month)
  );
}

/** A repeating paycheque with the months (in some range) it was added or skipped. */
export type RecurringIncomeHistory = RecurringIncome & {
  addedMonths: string[];
  skippedMonths: string[];
};

/**
 * What take-home `month` should come to: what was recorded plus each repeating
 * paycheque still expected (active, not added, not skipped). Null when no
 * repeating paycheque was active that month, so the chart draws no line there.
 */
export function expectedTakeHomeCents(
  incomeCents: number,
  items: RecurringIncomeHistory[],
  month: string,
): number | null {
  const active = items.filter((item) => isActiveIn(item, month));
  if (active.length === 0) return null;
  const pending = active
    .filter(
      (item) =>
        !item.addedMonths.includes(month) &&
        !item.skippedMonths.includes(month),
    )
    .reduce((total, item) => total + item.amountCents, 0);
  return incomeCents + pending;
}

/** A repeating paycheque a deposit could be, in the deposit's month. */
export type RecurringCandidate = {
  id: string;
  label: string;
  amountCents: number;
  /**
   * The take-home entry already added for it that month, if any.
   * `placeholder` is true when that entry was added by hand from the
   * Repeating card (no account, no payer: a pay stub the user attached
   * doesn't count), so a real deposit can fill it in.
   */
  added: { incomeId: string; placeholder: boolean } | null;
};

/** What approving a deposit does with the repeating paycheque it matches. */
export type RecurringMatch = {
  recurringId: string;
  label: string;
  /** The hand-added entry to fill in, or null to add the paycheque now. */
  mergeIntoIncomeId: string | null;
};

/** Words that say "pay" but not whose: they never decide a match alone. */
const GENERIC = new Set([
  "pay",
  "paid",
  "payment",
  "paycheck",
  "paycheque",
  "payroll",
  "deposit",
  "direct",
  "salary",
  "wages",
  "income",
  "inc",
  "ltd",
  "ltee",
  "llc",
  "corp",
  "co",
  "the",
]);

const nameWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !GENERIC.has(w));

/**
 * Two names share a word, allowing a small spelling slip: words of 4 or more
 * letters that start the same 4 letters and differ in length by at most 2
 * ("Gases" and "Gasses", "Alpine" and "Alpine").
 */
function sharesName(a: string, b: string): boolean {
  const left = nameWords(a);
  const right = nameWords(b);
  return left.some((x) =>
    right.some(
      (y) =>
        x === y ||
        (x.length >= 4 &&
          y.length >= 4 &&
          x.slice(0, 4) === y.slice(0, 4) &&
          Math.abs(x.length - y.length) <= 2),
    ),
  );
}

/** Net pay moves a little month to month: within 25% still counts as the same cheque. */
const closeAmount = (expected: number, actual: number) =>
  Math.abs(expected - actual) <= Math.round(expected * 0.25);

type Deposit = { payer: string | null; label: string; amountCents: number };

/**
 * Of `candidates`, the one paycheque a deposit is: one whose name the
 * deposit's payer or label shares, at an amount within 25%; failing that,
 * one at exactly the same amount. Null unless exactly one fits.
 */
function pickRecurring(
  candidates: RecurringCandidate[],
  deposit: Deposit,
): RecurringCandidate | null {
  const said = `${deposit.payer ?? ""} ${deposit.label}`;
  const byName = candidates.filter(
    (c) =>
      sharesName(c.label, said) &&
      closeAmount(c.amountCents, deposit.amountCents),
  );
  const byAmount = candidates.filter(
    (c) => c.amountCents === deposit.amountCents,
  );
  return byName.length === 1
    ? (byName[0] ?? null)
    : byName.length === 0 && byAmount.length === 1
      ? (byAmount[0] ?? null)
      : null;
}

/**
 * The repeating paycheque a deposit is, like a fixed bill matched by its
 * payment. A paycheque whose name the deposit's payer or label shares, at an
 * amount within 25%, matches; failing that, one at exactly the same amount
 * does. Only one may match. One already added that month by a real deposit
 * (not by hand) is left alone, so a second deposit never overwrites it.
 */
export function matchRecurringIncome(
  candidates: RecurringCandidate[],
  deposit: Deposit,
): RecurringMatch | null {
  const pick = pickRecurring(
    candidates.filter((c) => !c.added || c.added.placeholder),
    deposit,
  );
  if (!pick) return null;
  return {
    recurringId: pick.id,
    label: pick.label,
    mergeIntoIncomeId: pick.added?.incomeId ?? null,
  };
}

/**
 * The repeating paycheque a deposit (or its pay stub) looks like when that
 * paycheque was already recorded this month by a real deposit: the same pay
 * seen again, e.g. the pay stub for a deposit a bank alert already added.
 * Returns that take-home entry, or null.
 */
export function recordedRecurringFor(
  candidates: RecurringCandidate[],
  deposit: Deposit,
): { incomeId: string; label: string } | null {
  const pick = pickRecurring(
    candidates.filter((c) => c.added && !c.added.placeholder),
    deposit,
  );
  return pick?.added
    ? { incomeId: pick.added.incomeId, label: pick.label }
    : null;
}
