import { describe, expect, it } from "vitest";
import {
  expectedTakeHomeCents,
  matchRecurringIncome,
  type RecurringCandidate,
  type RecurringIncomeHistory,
  recordedRecurringFor,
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

describe("matchRecurringIncome", () => {
  const alpine: RecurringCandidate = {
    id: "alpine",
    label: "Alpine Gasses",
    amountCents: 163_973,
    added: null,
    skipped: false,
  };
  const deposit = {
    payer: "Alpine Gases",
    label: "Alpine Gases pay",
    amountCents: 163_973,
    receivedOn: "2026-12-31",
  };
  const entry = {
    incomeId: "i1",
    placeholder: true,
    amountCents: 163_973,
    receivedOn: null,
  };

  it("matches by name despite a spelling slip, and adds the paycheque", () => {
    expect(matchRecurringIncome([alpine], deposit)).toEqual({
      recurringId: "alpine",
      label: "Alpine Gasses",
      mergeIntoIncomeId: null,
    });
  });

  it("allows net pay to move a little, but not a lot", () => {
    expect(
      matchRecurringIncome([alpine], { ...deposit, amountCents: 150_000 }),
    ).not.toBeNull();
    expect(
      matchRecurringIncome([alpine], { ...deposit, amountCents: 50_000 }),
    ).toBeNull();
  });

  it("fills in the entry added by hand, but never one a deposit made", () => {
    const byHand = { ...alpine, added: entry };
    expect(matchRecurringIncome([byHand], deposit)?.mergeIntoIncomeId).toBe(
      "i1",
    );
    const real = { ...alpine, added: { ...entry, placeholder: false } };
    expect(matchRecurringIncome([real], deposit)).toBeNull();
  });

  it("doesn't match on a generic word like 'pay' alone", () => {
    const tire = {
      ...alpine,
      id: "tire",
      label: "Tire Chalet pay",
      amountCents: 81_279,
    };
    expect(
      matchRecurringIncome([tire], { ...deposit, amountCents: 80_000 }),
    ).toBeNull();
  });

  it("falls back to the exact amount, and gives up when two different jobs could be it", () => {
    const other = { ...alpine, id: "x", label: "Side job" };
    expect(
      matchRecurringIncome([other], {
        payer: "ACME",
        label: "ACME",
        amountCents: 163_973,
        receivedOn: null,
      })?.recurringId,
    ).toBe("x");
    expect(
      matchRecurringIncome(
        [alpine, { ...alpine, id: "b", label: "Alpine Tires" }],
        deposit,
      ),
    ).toBeNull();
  });

  describe("paid twice a month by one employer", () => {
    const second = { ...alpine, id: "second" };
    const on = (receivedOn: string | null, placeholder = true) => ({
      ...alpine,
      added: { ...entry, placeholder, receivedOn, amountCents: 171_180 },
    });
    const matchOf = (items: RecurringCandidate[]) =>
      matchRecurringIncome(items, deposit);

    it("gives each deposit its own paycheque", () => {
      expect(matchOf([alpine, second])?.recurringId).toBe("alpine");
      expect(matchOf([on("2026-12-15", false), second])?.recurringId).toBe(
        "second",
      );
    });

    it("fills in the hand-added one only when it's the same pay", () => {
      expect(matchOf([on("2026-12-15"), second])?.recurringId).toBe("second");
      expect(matchOf([second, on("2026-12-30")])?.mergeIntoIncomeId).toBe("i1");
      expect(matchOf([second, on(null)])?.mergeIntoIncomeId).toBe("i1");
    });

    it("prefers one still expected over one skipped", () => {
      expect(matchOf([{ ...alpine, skipped: true }, second])?.recurringId).toBe(
        "second",
      );
    });

    it("calls it the same pay seen again only near the same day", () => {
      const first = on("2026-12-15", false);
      expect(recordedRecurringFor([first, second], deposit)).toBeNull();
      expect(
        recordedRecurringFor([first, second], {
          ...deposit,
          receivedOn: "2026-12-14",
        }),
      ).toEqual({ incomeId: "i1", label: "Alpine Gasses" });
      // Paid once a month, any day is the same pay.
      expect(recordedRecurringFor([first], deposit)).not.toBeNull();
    });
  });
});
