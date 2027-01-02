import { beforeEach, describe, expect, it } from "vitest";
import ExpensesPage from "@/app/(app)/expenses/page";
import FixedPage from "@/app/(app)/fixed/page";
import { insertExpense } from "@/db/expenses";
import { insertFixedItem } from "@/db/fixed-items";
import { renderPage, textOf } from "../helpers/render-page";

const MONTH = "2026-10";

beforeEach(async () => {
  for (const [name, category, amountCents] of [
    ["Apartment", "Housing", 83_000],
    ["Mobile plan", "Utilities", 6_500],
  ] as const) {
    await insertFixedItem("user_a", {
      name,
      category,
      amountCents,
      dueDay: 1,
      startMonth: "2026-01",
    });
  }
  for (const [description, category, amountCents] of [
    ["New lamp", "Housing", 4_000],
    ["Costco run", "Groceries", 45_000],
  ] as const) {
    await insertExpense("user_a", {
      month: MONTH,
      spentOn: "2026-10-05",
      description,
      category,
      amountCents,
    });
  }
});

const render = async (
  page: typeof ExpensesPage | typeof FixedPage,
  params: Record<string, string>,
) =>
  textOf(
    await renderPage(
      page({ searchParams: Promise.resolve({ month: MONTH, ...params }) }),
    ),
  );

describe("Spending, filtered by a bar", () => {
  it("lists the category's bills in the Fixed view", async () => {
    const text = await render(ExpensesPage, {
      view: "fixed",
      category: "Housing",
      scope: "month",
    });
    expect(text).toContain("Apartment");
    expect(text).toContain("1 fixed bill in October 2026 · $830.00");
    expect(text).not.toContain("New lamp");
    expect(text).not.toContain("Mobile plan");
  });

  it("lists bills and spending in the Both view", async () => {
    const text = await render(ExpensesPage, {
      view: "both",
      category: "Housing",
    });
    expect(text).toContain("Apartment");
    expect(text).toContain("New lamp");
    expect(text).not.toContain("Costco run");
  });

  it("lists only spending in the Spending view", async () => {
    const text = await render(ExpensesPage, { category: "Housing" });
    expect(text).toContain("New lamp");
    expect(text).not.toContain("Apartment");
  });

  it("follows the view without a category too", async () => {
    const fixed = await render(ExpensesPage, { view: "fixed" });
    expect(fixed).toContain("$895.00 in fixed bills");
    expect(fixed).toContain("Mobile plan");
    expect(fixed).not.toContain("Costco run");
    const both = await render(ExpensesPage, { view: "both" });
    expect(both).toContain("Mobile plan");
    expect(both).toContain("Costco run");
  });

  it("searches expenses only across all months", async () => {
    const text = await render(ExpensesPage, { view: "fixed", q: "costco" });
    expect(text).toContain("Costco run");
    expect(text).not.toContain("Mobile plan");
  });

  it("keeps the chart in a month with bills but no spending", async () => {
    const text = await render(ExpensesPage, { month: "2026-09" });
    expect(text).toContain("No spending logged");
    expect(text).toContain("By category");
  });
});

describe("Fixed bills, filtered by a bar", () => {
  it("narrows the list and its totals, with a way back", async () => {
    const text = await render(FixedPage, { category: "Housing" });
    expect(text).toContain("$830.00 / month");
    expect(text).toContain(": 1 active bill.");
    expect(text).toContain("Show all");
    expect(text).not.toContain("Mobile plan");
  });

  it("says when the category has no bills that month", async () => {
    const text = await render(FixedPage, { category: "Dining" });
    expect(text).toContain("Nothing to show here in October 2026.");
  });

  it("adds the category's spending in the Both view", async () => {
    const text = await render(FixedPage, { view: "both", category: "Housing" });
    expect(text).toContain("$870.00 spent and billed");
    expect(text).toContain("1 active bill and 1 expense.");
    expect(text).toContain("Apartment");
    expect(text).toContain("New lamp");
    expect(text).not.toContain("Costco run");
  });

  it("lists only spending in the Spending view", async () => {
    const text = await render(FixedPage, { view: "spending" });
    expect(text).toContain("Costco run");
    expect(text).not.toContain("Mobile plan");
  });

  it("lists every bill without a category", async () => {
    const text = await render(FixedPage, {});
    expect(text).toContain("Apartment");
    expect(text).toContain("Mobile plan");
    expect(text).not.toContain("Show all");
  });
});
