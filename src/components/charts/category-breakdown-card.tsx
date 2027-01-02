"use client";

import { useState } from "react";
import { CategoryBars } from "@/components/charts/category-bars";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { compareCategories, MAX_PAST_MONTHS } from "@/lib/category-comparison";
import { monthLabel } from "@/lib/month";
import type { CategoryTotal, PastMonthCategories } from "@/lib/types";
import { cn } from "@/lib/utils";

export type BreakdownView = "spending" | "fixed" | "both";

/** 0 (off) up to the most months there are to compare with. */
const PAST_MONTH_CHOICES = Array.from(
  { length: MAX_PAST_MONTHS + 1 },
  (_, n) => n,
);

const DESCRIPTIONS: Record<BreakdownView, string> = {
  spending: "Spending only — fixed bills not included.",
  fixed: "Fixed bills only — your share of split bills.",
  both: "Fixed bills and spending together.",
};

const EMPTY: Record<BreakdownView, string> = {
  spending: "No spending this month.",
  fixed: "No fixed bills this month.",
  both: "Nothing recorded this month.",
};

/** What a category counts in the chosen view. */
export function categoriesFor(
  categories: CategoryTotal[],
  view: BreakdownView,
): CategoryTotal[] {
  return categories
    .map((c) => {
      if (view === "both") return c;
      const cents = view === "fixed" ? c.fixedCents : c.variableCents;
      return {
        ...c,
        fixedCents: view === "fixed" ? cents : 0,
        variableCents: view === "spending" ? cents : 0,
        totalCents: cents,
      };
    })
    .filter((c) => c.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents);
}

/**
 * "By category" with a toggle between spending, fixed bills, or both.
 * `categories` holds both parts for each category (from the month overview).
 * With `past` (oldest first), a second toggle marks each bar with the average
 * of the last 1 to 3 of those months. `fixedOnly` drops the first toggle.
 */
export function CategoryBreakdownCard({
  categories,
  past = [],
  fixedOnly = false,
  defaultView = fixedOnly ? "fixed" : "spending",
  className,
}: {
  categories: CategoryTotal[];
  past?: PastMonthCategories[];
  fixedOnly?: boolean;
  defaultView?: BreakdownView;
  className?: string;
}) {
  const [view, setView] = useState<BreakdownView>(defaultView);
  const [pastMonths, setPastMonths] = useState(0);
  const current = categoriesFor(categories, view);
  const comparison =
    pastMonths > 0
      ? compareCategories(
          current,
          past.slice(-pastMonths).map((p) => ({
            month: p.month,
            categories: categoriesFor(p.categories, view),
          })),
        )
      : null;
  const shown = comparison?.categories ?? current;
  const choices = past.length;

  return (
    <Card className={cn(className)}>
      <CardHeader>
        <CardTitle>By category</CardTitle>
        <CardDescription>
          {fixedOnly ? "Where your fixed costs go." : DESCRIPTIONS[view]}
        </CardDescription>
        {fixedOnly ? null : (
          <Tabs
            value={view}
            onValueChange={(v) => setView(v as BreakdownView)}
            className="mt-2"
          >
            <TabsList aria-label="Show in chart">
              <TabsTrigger value="spending">Spending</TabsTrigger>
              <TabsTrigger value="fixed">Fixed</TabsTrigger>
              <TabsTrigger value="both">Both</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {choices > 0 ? (
          <Tabs
            value={pastMonths}
            onValueChange={(v) => setPastMonths(Number(v))}
            className="mt-1 flex-row! items-center"
          >
            <span className="text-muted-foreground text-sm">
              Compare with past months
            </span>
            <TabsList aria-label="Past months to compare with">
              {PAST_MONTH_CHOICES.filter((n) => n <= choices).map((n) => (
                <TabsTrigger key={n} value={n} className="min-w-7">
                  {n}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground text-sm">
            {EMPTY[view]}
          </p>
        ) : (
          <CategoryBars
            categories={shown}
            stacked={view === "both"}
            compared={Boolean(comparison?.months.length)}
          />
        )}
        {comparison ? <ComparisonKey months={comparison.months} /> : null}
      </CardContent>
    </Card>
  );
}

/** Says what the line across each bar stands for. */
function ComparisonKey({ months }: { months: string[] }) {
  if (months.length === 0) {
    return (
      <p className="mt-3 text-muted-foreground text-xs">
        Nothing recorded in those months to compare with.
      </p>
    );
  }
  const names = months.map((m) => monthLabel(m, "short")).join(", ");
  return (
    <p className="mt-3 flex items-center gap-2 text-muted-foreground text-xs">
      <span aria-hidden className="h-4 w-0.5 shrink-0 bg-foreground" />
      {months.length === 1 ? names : `Average of ${names}`}
    </p>
  );
}
