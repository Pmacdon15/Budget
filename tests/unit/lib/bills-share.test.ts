import { describe, expect, it } from "vitest";
import { billsIncomeBase } from "@/lib/bills-share";

const base = (
  month: string,
  incomeCents: number,
  rollingIncomeCents: number,
  recurringPendingCents: number | null = null,
) =>
  billsIncomeBase({
    month,
    thisMonth: "2026-12",
    incomeCents,
    rollingIncomeCents,
    recurringPendingCents,
  });

describe("billsIncomeBase", () => {
  it("uses the actual take-home for a month that's over", () => {
    expect(base("2026-11", 420_000, 475_000)).toEqual({
      kind: "actual",
      cents: 420_000,
    });
    expect(base("2026-11", 420_000, 475_000, 100_000)).toEqual({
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

  describe("with repeating paycheques", () => {
    it("expects what's recorded plus the paycheques still to come", () => {
      expect(base("2026-12", 78_000, 475_000, 300_000)).toEqual({
        kind: "expected",
        cents: 378_000,
      });
      expect(base("2027-01", 0, 475_000, 300_000)).toEqual({
        kind: "expected",
        cents: 300_000,
      });
    });

    it("uses what's recorded once every paycheque is in", () => {
      expect(base("2026-12", 310_000, 475_000, 0)).toEqual({
        kind: "actual",
        cents: 310_000,
      });
    });

    it("falls back to the average when every paycheque is skipped", () => {
      expect(base("2026-12", 0, 475_000, 0)).toEqual({
        kind: "expected",
        cents: 475_000,
      });
    });
  });

  describe("without repeating paycheques", () => {
    it("expects the average while this month is short of it", () => {
      expect(base("2026-12", 78_000, 475_000)).toEqual({
        kind: "expected",
        cents: 475_000,
      });
      expect(base("2027-01", 0, 475_000)).toEqual({
        kind: "expected",
        cents: 475_000,
      });
    });

    it("uses what's recorded once it reaches the average", () => {
      expect(base("2026-12", 500_000, 475_000)).toEqual({
        kind: "actual",
        cents: 500_000,
      });
    });
  });

  it("is null with nothing to compare against", () => {
    expect(base("2026-12", 0, 0)).toBeNull();
    expect(base("2026-10", 0, 0)).toBeNull();
    expect(base("2026-12", 0, 0, 0)).toBeNull();
  });
});
