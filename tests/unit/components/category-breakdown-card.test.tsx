import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CategoryBreakdownCard,
  categoriesFor,
} from "@/components/charts/category-breakdown-card";
import type { BreakdownView } from "@/lib/schemas/category-filter";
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
    const past = [
      month("2026-07", 0),
      month("2026-08", 30_000),
      month("2026-09", 40_000),
    ];
    // The page's part: reads the URL again after each navigation.
    function Page() {
      const [url, setUrl] = useState("/expenses");
      nav.replace.mockImplementation((next: string) => {
        window.history.replaceState(null, "", next);
        setUrl(next);
      });
      const params = new URLSearchParams(url.split("?")[1]);
      return (
        <CategoryBreakdownCard
          categories={categories}
          past={past}
          view={(params.get("view") ?? "spending") as BreakdownView}
          compare={Number(params.get("compare") ?? 0)}
        />
      );
    }
    render(<Page />);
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
    expect(window.location.search).toBe("?month=2026-09&compare=3&view=fixed");

    fireEvent.click(screen.getByRole("tab", { name: "0" }));
    expect(screen.queryByText(/Nothing recorded in those/)).toBeNull();
  });

  it("offers only as many months as there are to compare with", () => {
    render(
      <CategoryBreakdownCard
        categories={categories}
        past={[{ month: "2026-09", categories }]}
      />,
    );
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Spending",
      "Fixed",
      "Both",
      "0",
      "1",
    ]);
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
