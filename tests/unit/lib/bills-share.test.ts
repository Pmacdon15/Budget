import { describe, expect, it } from "vitest";
import { billsIncomeBase } from "@/lib/bills-share";

const base = (month: string, incomeCents: number, rollingIncomeCents: number) =>
  billsIncomeBase({
    month,
    thisMonth: "2026-12",
    incomeCents,
    rollingIncomeCents,
  });

describe("billsIncomeBase", () => {
  it("uses the actual take-home for a month that's over", () => {
    expect(base("2026-11", 420_000, 475_000)).toEqual({
      kind: "actual",
      cents: 420_000,
    });
  });

  it("falls back to the average for a past month with nothing recorded", () => {
    expect(base("2026-11", 0, 475_000)).toEqual({
      kind: "expected",
      cents: 475_000,
    });
  });

  it("uses the expected take-home for this month while it's short of the average", () => {
    expect(base("2026-12", 78_000, 475_000)).toEqual({
      kind: "expected",
      cents: 475_000,
    });
    expect(base("2027-01", 0, 475_000)).toEqual({
      kind: "expected",
      cents: 475_000,
    });
  });

  it("uses what's recorded this month once it reaches the average", () => {
    expect(base("2026-12", 500_000, 475_000)).toEqual({
      kind: "actual",
      cents: 500_000,
    });
  });

  it("is null with nothing to compare against", () => {
    expect(base("2026-12", 0, 0)).toBeNull();
    expect(base("2026-10", 0, 0)).toBeNull();
  });
});
