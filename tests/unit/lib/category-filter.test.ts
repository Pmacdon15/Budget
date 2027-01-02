import { describe, expect, it } from "vitest";
import {
  billsMatching,
  breakdownViewFrom,
  breakdownViewQuery,
  categoryFilterQuery,
  categoryFrom,
  compareFrom,
  compareQuery,
} from "@/lib/schemas/category-filter";
import { EMPTY_SEARCH } from "@/lib/schemas/expense-search";
import type { FixedItem } from "@/lib/types";

const bill = (name: string, category: string, amountCents: number) =>
  ({ id: name, name, category, amountCents }) as FixedItem;

const bills = [
  bill("Storage", "Housing", 5_000),
  bill("Rent", "Housing", 83_000),
  bill("Phone", "Utilities", 6_500),
];
const names = (items: FixedItem[]) => items.map((b) => b.name);

describe("reading the URL", () => {
  it("drops values it doesn't know", async () => {
    const bad = Promise.resolve({ view: "pie", category: "Yachts" });
    expect(await breakdownViewFrom(bad, "fixed")).toBe("fixed");
    expect(await categoryFrom(bad)).toBeNull();
  });

  it("reads the view and category", async () => {
    const good = Promise.resolve({ view: "fixed", category: "Housing" });
    expect(await breakdownViewFrom(good, "spending")).toBe("fixed");
    expect(await categoryFrom(good)).toBe("Housing");
  });
});

describe("writing the URL", () => {
  it("replaces the search but keeps the month and view", () => {
    expect(
      categoryFilterQuery("month=2026-09&view=fixed&q=old&min=5", "Housing"),
    ).toBe("month=2026-09&view=fixed&category=Housing&scope=month");
  });

  it("clears the category", () => {
    expect(
      categoryFilterQuery("view=fixed&category=Housing&scope=month", null),
    ).toBe("view=fixed");
  });

  it("leaves out the page's default view", () => {
    expect(breakdownViewQuery("view=both&q=gas", "spending", "spending")).toBe(
      "q=gas",
    );
    expect(breakdownViewQuery("", "spending", "fixed")).toBe("view=spending");
  });
});

describe("comparing with past months", () => {
  it("reads 0 to 3 and treats anything else as off", async () => {
    const read = (compare?: string) =>
      compareFrom(Promise.resolve({ compare }));
    expect(await read("2")).toBe(2);
    expect(await read("9")).toBe(0);
    expect(await read("x")).toBe(0);
    expect(await read()).toBe(0);
  });

  it("leaves 0 out of the URL", () => {
    expect(compareQuery("view=both", 3)).toBe("view=both&compare=3");
    expect(compareQuery("view=both&compare=3", 0)).toBe("view=both");
  });
});

describe("billsMatching", () => {
  const housing = { ...EMPTY_SEARCH, category: "Housing" as const };

  it("lists the category's bills, largest first, when the view has them", () => {
    expect(names(billsMatching(bills, housing, "fixed"))).toEqual([
      "Rent",
      "Storage",
    ]);
    expect(billsMatching(bills, housing, "both")).toHaveLength(2);
    expect(billsMatching(bills, housing, "spending")).toEqual([]);
  });

  it("lists every bill without a category, but only for one month", () => {
    expect(billsMatching(bills, EMPTY_SEARCH, "fixed")).toHaveLength(3);
    expect(
      billsMatching(bills, { ...housing, allMonths: true }, "fixed"),
    ).toEqual([]);
  });

  it("follows the text and amount filters", () => {
    expect(
      names(billsMatching(bills, { ...housing, q: "REN" }, "fixed")),
    ).toEqual(["Rent"]);
    expect(
      names(billsMatching(bills, { ...housing, maxCents: 10_000 }, "fixed")),
    ).toEqual(["Storage"]);
  });
});
