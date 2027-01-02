import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CategoryBreakdownCard,
  categoriesFor,
} from "@/components/charts/category-breakdown-card";
import type { CategoryTotal } from "@/lib/types";

const categories: CategoryTotal[] = [
  {
    category: "Housing",
    fixedCents: 150_000,
    variableCents: 5_000,
    totalCents: 155_000,
  },
  {
    category: "Groceries",
    fixedCents: 0,
    variableCents: 50_000,
    totalCents: 50_000,
  },
];

describe("categoriesFor", () => {
  it("keeps only spending, dropping categories with none", () => {
    expect(categoriesFor(categories, "spending")).toEqual([
      {
        category: "Groceries",
        fixedCents: 0,
        variableCents: 50_000,
        totalCents: 50_000,
      },
      {
        category: "Housing",
        fixedCents: 0,
        variableCents: 5_000,
        totalCents: 5_000,
      },
    ]);
  });

  it("keeps only fixed bills", () => {
    expect(categoriesFor(categories, "fixed")).toEqual([
      {
        category: "Housing",
        fixedCents: 150_000,
        variableCents: 0,
        totalCents: 150_000,
      },
    ]);
  });

  it("keeps both parts", () => {
    expect(categoriesFor(categories, "both")).toEqual(categories);
  });
});

describe("CategoryBreakdownCard", () => {
  it("starts on spending and switches views", () => {
    render(<CategoryBreakdownCard categories={categories} />);
    expect(
      screen.getByText("Spending only — fixed bills not included."),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Fixed" }));
    expect(
      screen.getByText("Fixed bills only — your share of split bills."),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Both" }));
    expect(
      screen.getByText("Fixed bills and spending together."),
    ).toBeVisible();
  });

  it("compares with the past months chosen", () => {
    const month = (m: string, cents: number) => ({
      month: m,
      categories: cents
        ? [
            {
              category: "Groceries",
              fixedCents: 0,
              variableCents: cents,
              totalCents: cents,
            },
          ]
        : [],
    });
    render(
      <CategoryBreakdownCard
        categories={categories}
        past={[
          month("2026-07", 0),
          month("2026-08", 30_000),
          month("2026-09", 40_000),
        ]}
      />,
    );
    expect(screen.queryByText(/Average of/)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "1" }));
    expect(screen.getByText(/^Sept? 26$/)).toBeVisible();

    // The empty month is left out of the average.
    fireEvent.click(screen.getByRole("tab", { name: "3" }));
    expect(screen.getByText(/^Average of Aug 26, Sept? 26$/)).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Fixed" }));
    expect(
      screen.getByText("Nothing recorded in those months to compare with."),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "0" }));
    expect(screen.queryByText(/Nothing recorded in those/)).toBeNull();
  });

  it("drops the view toggle when it only shows fixed bills", () => {
    render(
      <CategoryBreakdownCard
        categories={categories}
        past={[{ month: "2026-09", categories }]}
        fixedOnly
      />,
    );
    expect(screen.queryByRole("tab", { name: "Spending" })).toBeNull();
    // Only as many months as there are to compare with.
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "0",
      "1",
    ]);
  });

  it("says when the view has nothing", () => {
    render(
      <CategoryBreakdownCard
        categories={[categories[1] as CategoryTotal]}
        defaultView="fixed"
      />,
    );
    expect(screen.getByText("No fixed bills this month.")).toBeVisible();
  });
});
