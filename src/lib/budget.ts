import type {
  CategoryTotal,
  Expense,
  FixedItem,
  IncomeEntry,
  MonthTotals,
} from "@/lib/types";

/** Pure budget math, safe to use on the server and in the browser. */

export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function isActive(
  item: Pick<FixedItem, "startMonth" | "endMonth">,
  month: string,
) {
  return (
    item.startMonth <= month &&
    (item.endMonth === null || item.endMonth >= month)
  );
}

const seriesOf = (item: Pick<FixedItem, "id" | "seriesId">) =>
  item.seriesId ?? item.id;

/**
 * What each bill active in `month` costs the user once the shares other people
 * sent for it (income with `splitBillId`) are taken off, never below zero, and
 * what's left of those shares: a share bigger than the bill, or for a bill not
 * active that month, still counts as take-home.
 */
export function billShares(
  month: string,
  fixed: FixedItem[],
  income: IncomeEntry[],
) {
  const shares = new Map<string, number>();
  for (const entry of income) {
    if (entry.month !== month || !entry.splitBillId) continue;
    shares.set(
      entry.splitBillId,
      (shares.get(entry.splitBillId) ?? 0) + entry.amountCents,
    );
  }
  const netCents = new Map<string, number>();
  let coveredCents = 0;
  for (const item of fixed) {
    if (!isActive(item, month)) continue;
    const series = seriesOf(item);
    const share = shares.get(series) ?? 0;
    const covered = Math.min(share, item.amountCents);
    shares.set(series, share - covered);
    coveredCents += covered;
    netCents.set(item.id, item.amountCents - covered);
  }
  return {
    /** Each active bill's cost after shares, by its row id. */
    netCents,
    /** How much of the month's shares went to paying bills down. */
    coveredCents,
  };
}

export function totalsFor(
  month: string,
  fixed: FixedItem[],
  income: IncomeEntry[],
  expenses: Expense[],
): MonthTotals {
  const { coveredCents } = billShares(month, fixed, income);
  const incomeCents =
    sum(income.filter((i) => i.month === month).map((i) => i.amountCents)) -
    coveredCents;
  const fixedCents =
    sum(fixed.filter((f) => isActive(f, month)).map((f) => f.amountCents)) -
    coveredCents;
  const variableCents = sum(
    expenses.filter((e) => e.month === month).map((e) => e.amountCents),
  );
  const spentCents = fixedCents + variableCents;
  return {
    month,
    incomeCents,
    fixedCents,
    variableCents,
    spentCents,
    netCents: incomeCents - spentCents,
  };
}

export function categoryTotals(
  month: string,
  fixed: FixedItem[],
  expenses: Expense[],
  /** Shares of split bills in it lower those bills' categories. */
  income: IncomeEntry[] = [],
): CategoryTotal[] {
  const { netCents } = billShares(month, fixed, income);
  const map = new Map<string, CategoryTotal>();
  const get = (category: string) => {
    let entry = map.get(category);
    if (!entry) {
      entry = { category, fixedCents: 0, variableCents: 0, totalCents: 0 };
      map.set(category, entry);
    }
    return entry;
  };
  for (const item of fixed) {
    if (!isActive(item, month)) continue;
    const entry = get(item.category);
    const cents = netCents.get(item.id) ?? item.amountCents;
    entry.fixedCents += cents;
    entry.totalCents += cents;
  }
  for (const expense of expenses) {
    if (expense.month !== month) continue;
    const entry = get(expense.category);
    entry.variableCents += expense.amountCents;
    entry.totalCents += expense.amountCents;
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}
