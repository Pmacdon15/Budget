import { billShares, expenseCost, isActive } from "@/lib/budget";
import { addMonths } from "@/lib/month";
import type { Expense, FixedItem, IncomeEntry } from "@/lib/types";

/*
 * Bills the user shares with someone (rent with a roommate). Money the other
 * person sends can be marked as the bill's split on the Review page, so it
 * pays the bill down instead of counting as take-home. Any other bill or
 * recent expense can be picked for a one-off share in the same way. Shared by
 * browser and server.
 */

/** A split bill the Review page offers for a payment. */
export type SplitBillOption = {
  id: string;
  name: string;
  splitWith: string | null;
  /** What they pay each month, when the bill says. */
  splitAmountCents: number | null;
};

/** The split bills active in `month`, one per bill. */
export function splitBillsIn(
  fixed: FixedItem[],
  month: string,
): SplitBillOption[] {
  return fixed
    .filter((f) => f.isSplit && isActive(f, month))
    .map((f) => ({
      id: f.id,
      name: f.name,
      splitWith: f.splitWith ?? null,
      splitAmountCents: f.splitAmountCents ?? null,
    }));
}

/** A bill or expense a payment can be marked as a one-off share of. */
export type SplitTarget = {
  kind: "bill" | "expense";
  id: string;
  name: string;
  /** The day an expense was made; null for a bill. */
  date: string | null;
  /** What it costs the user now, after shares already received. */
  costCents: number;
};

/** How many months before a payment its expense can have been made. */
export const SPLIT_MONTHS_BACK = 2;

/**
 * What a payment received in `month` could be a one-off share of: expenses
 * from that month and the two before it that still cost something, newest
 * first, then the month's bills that aren't set up as split (those have their
 * own button).
 */
export function splitTargetsIn(
  fixed: FixedItem[],
  expenses: Expense[],
  /** Shares already received for the bills. */
  income: IncomeEntry[],
  month: string,
): SplitTarget[] {
  const from = addMonths(month, -SPLIT_MONTHS_BACK);
  const { bills } = billShares(month, fixed, income);
  const billCost = (bill: FixedItem) =>
    bills.get(bill.id)?.netCents ?? bill.amountCents;
  return [
    ...expenses
      .filter((e) => e.month >= from && e.month <= month && expenseCost(e) > 0)
      .map((e) => ({
        kind: "expense" as const,
        id: e.id,
        name: e.description,
        date: e.spentOn,
        costCents: expenseCost(e),
      })),
    ...fixed
      .filter((f) => !f.isSplit && isActive(f, month) && billCost(f) > 0)
      .map((f) => ({
        kind: "bill" as const,
        id: f.id,
        name: f.name,
        date: null,
        costCents: billCost(f),
      })),
  ];
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);

/**
 * The split bill this payment looks like a share of. "Split with" must name
 * the payer: every word of it must be a word of the payer or label, so "Robb"
 * or "Becca Robb" matches an e-Transfer from "Becca Robb" / "REBECCA T ROBB"
 * ("Becca" alone matches the label, not "REBECCA"). When names don't settle
 * it, an amount equal to one bill's expected share does. Null when nothing,
 * or more than one bill, matches.
 */
export function suggestSplitBill(
  bills: SplitBillOption[],
  payer: string | null,
  label: string,
  amountCents?: number,
): string | null {
  const said = new Set([...words(payer ?? ""), ...words(label)]);
  const byName = bills.filter((b) => {
    const want = words(b.splitWith ?? "");
    return want.length > 0 && want.every((w) => said.has(w));
  });
  const byAmount = (list: SplitBillOption[]) =>
    amountCents === undefined
      ? []
      : list.filter((b) => b.splitAmountCents === amountCents);
  for (const candidates of [
    byName,
    byAmount(byName),
    byName.length === 0 ? byAmount(bills) : [],
  ]) {
    if (candidates.length === 1 && candidates[0]) return candidates[0].id;
  }
  return null;
}
