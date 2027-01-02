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

/** What an expense cost the user once what others sent back is taken off. */
export const expenseCost = (
  expense: Pick<Expense, "amountCents" | "sharedCents">,
) => expense.amountCents - (expense.sharedCents ?? 0);

/** How a split bill stands in one month. */
export type BillShare = {
  /** What the bill costs the user after the other person's part. */
  netCents: number;
  /** The other person's part taken off the bill. */
  coveredCents: number;
  /** What they actually sent for it this month. */
  receivedCents: number;
  /** What they're expected to pay each month, if the bill says. */
  expectedCents: number | null;
};

/**
 * What each bill active in `month` costs the user once the other person's
 * part is taken off: the part they're expected to pay (the bill's
 * `splitAmountCents`), or what they actually sent (income with
 * `splitBillId`) when that's more, never below zero. Money they sent counts
 * toward that part first and leaves take-home by as much. Anything beyond the
 * bill, or sent for a bill not active that month, stays take-home.
 */
export function billShares(
  month: string,
  fixed: FixedItem[],
  income: IncomeEntry[],
) {
  const sent = new Map<string, number>();
  for (const entry of income) {
    if (entry.month !== month || !entry.splitBillId) continue;
    sent.set(
      entry.splitBillId,
      (sent.get(entry.splitBillId) ?? 0) + entry.amountCents,
    );
  }
  const bills = new Map<string, BillShare>();
  let fixedCoveredCents = 0;
  let incomeCoveredCents = 0;
  for (const item of fixed) {
    if (!isActive(item, month)) continue;
    const series = seriesOf(item);
    const received = sent.get(series) ?? 0;
    const expected =
      item.isSplit && item.splitAmountCents != null
        ? item.splitAmountCents
        : null;
    const covered = Math.min(
      item.amountCents,
      Math.max(expected ?? 0, received),
    );
    const fromIncome = Math.min(received, covered);
    sent.set(series, received - fromIncome);
    fixedCoveredCents += covered;
    incomeCoveredCents += fromIncome;
    bills.set(item.id, {
      netCents: item.amountCents - covered,
      coveredCents: covered,
      receivedCents: received,
      expectedCents: expected,
    });
  }
  return {
    /** Each active bill's split, by its row id. */
    bills,
    /** How much the month's bills went down by. */
    fixedCoveredCents,
    /** How much of what people sent went to their bills, not take-home. */
    incomeCoveredCents,
  };
}

export function totalsFor(
  month: string,
  fixed: FixedItem[],
  income: IncomeEntry[],
  expenses: Expense[],
): MonthTotals {
  const { fixedCoveredCents, incomeCoveredCents } = billShares(
    month,
    fixed,
    income,
  );
  const incomeCents =
    sum(
      income
        .filter((i) => i.month === month)
        .map((i) => i.amountCents - (i.splitExpense?.cents ?? 0)),
    ) - incomeCoveredCents;
  const fixedCents =
    sum(fixed.filter((f) => isActive(f, month)).map((f) => f.amountCents)) -
    fixedCoveredCents;
  const variableCents = sum(
    expenses.filter((e) => e.month === month).map(expenseCost),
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
  const { bills } = billShares(month, fixed, income);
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
    const cents = bills.get(item.id)?.netCents ?? item.amountCents;
    entry.fixedCents += cents;
    entry.totalCents += cents;
  }
  for (const expense of expenses) {
    if (expense.month !== month) continue;
    const entry = get(expense.category);
    entry.variableCents += expenseCost(expense);
    entry.totalCents += expenseCost(expense);
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}
