import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CategoryBreakdownCard,
  categoriesFor,
} from "@/components/charts/category-breakdown-card";
import type { CategoryTotal } from "@/lib/types";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/expenses",
  useRouter: () => ({ replace: nav.replace }),
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/expenses?month=2026-09");
});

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
  it("starts on spending and puts a new view in the URL", () => {
    render(<CategoryBreakdownCard categories={categories} />);
    expect(
      screen.getByText("Spending only — fixed bills not included."),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Fixed" }));
    expect(nav.replace).toHaveBeenCalledWith(
      "/expenses?month=2026-09&view=fixed",
      { scroll: false },
    );
  });

  it("shows the view from the URL", () => {
    render(<CategoryBreakdownCard categories={categories} view="both" />);
    expect(
      screen.getByText("Fixed bills and spending together."),
    ).toBeVisible();
  });

  it("says when the view has nothing", () => {
    render(
      <CategoryBreakdownCard
        categories={[categories[1] as CategoryTotal]}
        view="fixed"
      />,
    );
    expect(screen.getByText("No fixed bills this month.")).toBeVisible();
  });
});
