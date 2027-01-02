import { z } from "zod";
import { CATEGORY_NAMES } from "@/lib/categories";
import { MAX_PAST_MONTHS } from "@/lib/category-comparison";
import {
  type ExpenseSearch,
  expenseSearchQuery,
} from "@/lib/schemas/expense-search";
import type { SearchParams } from "@/lib/search-params";
import type { FixedItem } from "@/lib/types";

/*
 * What the "By category" charts keep in the URL: the chosen view
 * (`?view=`), how many past months to compare with (`?compare=`) and the bar that was clicked (`?category=`, the same parameter the Spending
 * search uses). A bad value is dropped, as in the search.
 */

export const BREAKDOWN_VIEWS = ["spending", "fixed", "both"] as const;
export type BreakdownView = (typeof BREAKDOWN_VIEWS)[number];

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);

const viewSchema = z.preprocess(
  first,
  z.enum(BREAKDOWN_VIEWS).nullable().catch(null),
);

const categorySchema = z.preprocess(
  first,
  z.enum(CATEGORY_NAMES).nullable().catch(null),
);

const compareSchema = z.preprocess(
  first,
  z.coerce.number().int().min(0).max(MAX_PAST_MONTHS).catch(0),
);

/** How many past months to compare with. Await it inside `<Suspense>`. */
export async function compareFrom(searchParams: SearchParams) {
  return compareSchema.parse((await searchParams).compare ?? 0);
}

/** The view, or the page's own default. Await it inside `<Suspense>`. */
export async function breakdownViewFrom(
  searchParams: SearchParams,
  defaultView: BreakdownView,
) {
  return viewSchema.parse((await searchParams).view) ?? defaultView;
}

/** Await it inside `<Suspense>`. */
export async function categoryFrom(searchParams: SearchParams) {
  return categorySchema.parse((await searchParams).category);
}

/** The query string with the chart showing `view`; the page's default is left out. */
export function breakdownViewQuery(
  current: URLSearchParams | string,
  view: BreakdownView,
  defaultView: BreakdownView,
) {
  const next = new URLSearchParams(current);
  if (view === defaultView) next.delete("view");
  else next.set("view", view);
  return next.toString();
}

/** The query string comparing with `months` past months; 0 is left out. */
export function compareQuery(
  current: URLSearchParams | string,
  months: number,
) {
  const next = new URLSearchParams(current);
  if (months === 0) next.delete("compare");
  else next.set("compare", String(months));
  return next.toString();
}

/**
 * The query string after clicking a bar: that category in the month shown,
 * replacing any other search so the list adds up to the bar. `null` clears it.
 */
export function categoryFilterQuery(
  current: URLSearchParams | string,
  category: string | null,
) {
  return expenseSearchQuery(
    current,
    category ? { category, scope: "month" } : {},
  );
}

/**
 * The fixed bills to list on Spending: those the search matches, when the
 * chart's view counts bills. A search across all months is about expenses only.
 */
export function billsMatching(
  bills: FixedItem[],
  search: ExpenseSearch,
  view: BreakdownView,
) {
  if (view === "spending" || search.allMonths) return [];
  const text = search.q.toLowerCase();
  return bills
    .filter(
      (b) =>
        (!search.category || b.category === search.category) &&
        (b.name.toLowerCase().includes(text) ||
          b.merchant?.toLowerCase().includes(text)) &&
        (search.minCents === null || b.amountCents >= search.minCents) &&
        (search.maxCents === null || b.amountCents <= search.maxCents),
    )
    .sort((a, b) => b.amountCents - a.amountCents);
}
