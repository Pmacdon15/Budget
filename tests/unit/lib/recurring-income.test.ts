import { describe, expect, it } from "vitest";
import {
  expectedTakeHomeCents,
  type RecurringIncomeHistory,
} from "@/lib/recurring-income";

const pay = (
  overrides: Partial<RecurringIncomeHistory> = {},
): RecurringIncomeHistory => ({
  id: "a",
  label: "Paycheque",
  amountCents: 160_000,
  startMonth: "2026-09",
  endMonth: null,
  addedMonths: [],
  skippedMonths: [],
  ...overrides,
});

describe("expectedTakeHomeCents", () => {
  it("is null when nothing repeats that month", () => {
    expect(expectedTakeHomeCents(50_000, [pay()], "2026-08")).toBeNull();
    expect(
      expectedTakeHomeCents(50_000, [pay({ endMonth: "2026-10" })], "2026-11"),
    ).toBeNull();
  });

  it("adds paycheques still expected to what was recorded", () => {
    expect(
      expectedTakeHomeCents(
        20_000,
        [pay(), pay({ id: "b", amountCents: 40_000 })],
        "2026-11",
      ),
    ).toBe(220_000);
  });

  it("counts added and skipped paycheques as settled", () => {
    const items = [
      pay({ addedMonths: ["2026-11"] }),
      pay({ id: "b", amountCents: 40_000, skippedMonths: ["2026-11"] }),
    ];
    // The added deposit is already in the recorded income.
    expect(expectedTakeHomeCents(155_000, items, "2026-11")).toBe(155_000);
    expect(expectedTakeHomeCents(0, items, "2026-10")).toBe(200_000);
  });
});
