import { categoryTotals } from "@/lib/budget";
import { monthRange } from "@/lib/month";
import type {
  CategoryTotal,
  Expense,
  FixedItem,
  IncomeEntry,
  PastMonthCategories,
} from "@/lib/types";

/** The most earlier months the category charts can compare with. */
export const MAX_PAST_MONTHS = 3;

/** Category totals for each of the `count` months before `month`, oldest first. */
export function pastCategoryTotals(
  month: string,
  count: number,
  fixed: FixedItem[],
  expenses: Expense[],
  income: IncomeEntry[],
): PastMonthCategories[] {
  return monthRange(month, count + 1)
    .slice(0, -1)
    .map((m) => ({
      month: m,
      categories: categoryTotals(m, fixed, expenses, income),
    }));
}

/** A category's total this month next to what it was in earlier months. */
export type ComparedCategory = CategoryTotal & {
  /** Average of `past`. */
  averageCents: number;
  past: { month: string; cents: number }[];
};

/**
 * Sets each category against the average of the `past` months. A month with
 * nothing recorded at all is left out, so a new user's empty months don't
 * drag the average down; a category that is merely absent from a month counts
 * as zero. Categories with only past spending are kept, with nothing this month.
 */
export function compareCategories(
  current: CategoryTotal[],
  past: PastMonthCategories[],
): { months: string[]; categories: ComparedCategory[] } {
  const recorded = past.filter((p) =>
    p.categories.some((c) => c.totalCents > 0),
  );
  const byCategory = new Map(current.map((c) => [c.category, c]));
  for (const { categories } of recorded) {
    for (const { category, totalCents } of categories) {
      if (totalCents <= 0 || byCategory.has(category)) continue;
      byCategory.set(category, {
        category,
        fixedCents: 0,
        variableCents: 0,
        totalCents: 0,
      });
    }
  }
  const categories = [...byCategory.values()].map((c) => {
    const months = recorded.map((p) => ({
      month: p.month,
      cents:
        p.categories.find((x) => x.category === c.category)?.totalCents ?? 0,
    }));
    const total = months.reduce((sum, m) => sum + m.cents, 0);
    return {
      ...c,
      averageCents: months.length ? Math.round(total / months.length) : 0,
      past: months,
    };
  });
  return {
    months: recorded.map((p) => p.month),
    categories: categories.sort(
      (a, b) => b.totalCents - a.totalCents || b.averageCents - a.averageCents,
    ),
  };
}
