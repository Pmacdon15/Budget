import { describe, expect, it } from "vitest";
import { compareCategories } from "@/lib/category-comparison";

const spent = (category: string, cents: number) => ({
  category,
  fixedCents: 0,
  variableCents: cents,
  totalCents: cents,
});

describe("compareCategories", () => {
  it("averages each category, counting months it was absent as zero", () => {
    const { months, categories } = compareCategories(
      [spent("Groceries", 500)],
      [
        { month: "2026-08", categories: [spent("Groceries", 300)] },
        { month: "2026-09", categories: [spent("Dining", 101)] },
      ],
    );
    expect(months).toEqual(["2026-08", "2026-09"]);
    expect(categories).toEqual([
      {
        ...spent("Groceries", 500),
        averageCents: 150,
        past: [
          { month: "2026-08", cents: 300 },
          { month: "2026-09", cents: 0 },
        ],
      },
      // Nothing this month, but kept so the drop shows.
      {
        ...spent("Dining", 0),
        averageCents: 51,
        past: [
          { month: "2026-08", cents: 0 },
          { month: "2026-09", cents: 101 },
        ],
      },
    ]);
  });

  it("leaves out months with nothing recorded", () => {
    const { months, categories } = compareCategories(
      [spent("Groceries", 500)],
      [
        { month: "2026-08", categories: [] },
        { month: "2026-09", categories: [spent("Groceries", 400)] },
      ],
    );
    expect(months).toEqual(["2026-09"]);
    expect(categories[0]?.averageCents).toBe(400);
  });
});
