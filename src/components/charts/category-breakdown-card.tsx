"use client";

import { usePathname, useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { CategoryFilterBars } from "@/components/charts/category-filter-bars";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type BreakdownView,
  breakdownViewQuery,
} from "@/lib/schemas/category-filter";
import type { CategoryTotal } from "@/lib/types";
import { cn } from "@/lib/utils";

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
 * The view and the clicked bar live in the URL; `view` and `category` are what
 * the page read from it.
 */
export function CategoryBreakdownCard({
  categories,
  defaultView = "spending",
  view: urlView = defaultView,
  category = null,
  className,
}: {
  categories: CategoryTotal[];
  /** The page's own view, left out of the URL. */
  defaultView?: BreakdownView;
  view?: BreakdownView;
  category?: string | null;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [, startTransition] = useTransition();
  const [view, setView] = useOptimistic(urlView);
  const shown = categoriesFor(categories, view);

  const changeView = (next: BreakdownView) => {
    const qs = breakdownViewQuery(window.location.search, next, defaultView);
    startTransition(() => {
      setView(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  };

  return (
    <Card className={cn(className)}>
      <CardHeader>
        <CardTitle>By category</CardTitle>
        <CardDescription>{DESCRIPTIONS[view]}</CardDescription>
        <Tabs
          value={view}
          onValueChange={(v) => changeView(v as BreakdownView)}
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
          <CategoryFilterBars
            categories={shown}
            stacked={view === "both"}
            category={category}
          />
        )}
      </CardContent>
    </Card>
  );
}
