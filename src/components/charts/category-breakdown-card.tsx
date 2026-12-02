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
import type { CategoryTotal } from "@/lib/types";
import { cn } from "@/lib/utils";

export type BreakdownView = "spending" | "fixed" | "both";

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
 */
export function CategoryBreakdownCard({
  categories,
  defaultView = "spending",
  className,
}: {
  categories: CategoryTotal[];
  defaultView?: BreakdownView;
  className?: string;
}) {
  const [view, setView] = useState<BreakdownView>(defaultView);
  const shown = categoriesFor(categories, view);

  return (
    <Card className={cn(className)}>
      <CardHeader>
        <CardTitle>By category</CardTitle>
        <CardDescription>{DESCRIPTIONS[view]}</CardDescription>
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
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground text-sm">
            {EMPTY[view]}
          </p>
        ) : (
          <CategoryBars categories={shown} stacked={view === "both"} />
        )}
      </CardContent>
    </Card>
  );
}
