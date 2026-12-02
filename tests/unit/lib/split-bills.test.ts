import { describe, expect, it } from "vitest";
import { billShares, categoryTotals, totalsFor } from "@/lib/budget";
import { splitBillsIn, suggestSplitBill } from "@/lib/split-bills";
import { expense, fixedItem, incomeEntry } from "../../helpers/fixtures";

const rent = fixedItem({
  id: "rent",
  name: "Rent",
  category: "Housing",
  amountCents: 2_000_00,
  startMonth: "2026-01",
  endMonth: null,
  isSplit: true,
  splitWith: "Becca",
});
const phone = fixedItem({
  id: "phone",
  name: "Phone",
  category: "Utilities",
  amountCents: 80_00,
  startMonth: "2026-01",
  endMonth: null,
});
const pay = incomeEntry({ id: "pay", month: "2026-12", amountCents: 3_000_00 });
const share = incomeEntry({
  id: "share",
  month: "2026-12",
  amountCents: 780_00,
  splitBillId: "rent",
});

describe("split bills in the month's totals", () => {
  it("takes a roommate's share off the bill instead of counting it as take-home", () => {
    const totals = totalsFor("2026-12", [rent, phone], [pay, share], []);
    expect(totals.incomeCents).toBe(3_000_00);
    expect(totals.fixedCents).toBe(2_080_00 - 780_00);
    // Left over is the same either way: only where the money shows changes.
    expect(totals.netCents).toBe(3_780_00 - 2_080_00);
  });

  it("lowers the bill's category, not the others", () => {
    const categories = categoryTotals(
      "2026-12",
      [rent, phone],
      [expense({ month: "2026-12", category: "Housing", amountCents: 10_00 })],
      [pay, share],
    );
    expect(categories.find((c) => c.category === "Housing")).toMatchObject({
      fixedCents: 1_220_00,
      totalCents: 1_230_00,
    });
    expect(categories.find((c) => c.category === "Utilities")?.fixedCents).toBe(
      80_00,
    );
  });

  it("counts a share bigger than the bill as take-home, never a negative bill", () => {
    const big = { ...share, amountCents: 2_500_00 };
    const totals = totalsFor("2026-12", [rent], [big], []);
    expect(totals.fixedCents).toBe(0);
    expect(totals.incomeCents).toBe(500_00);
  });

  it("follows the bill across an amount change (its series)", () => {
    const raised = {
      ...rent,
      id: "rent-2027",
      seriesId: "rent",
      amountCents: 2_100_00,
      startMonth: "2027-01",
    };
    const old = { ...rent, endMonth: "2026-12" };
    const january = { ...share, month: "2027-01" };
    const { bills } = billShares("2027-01", [old, raised], [january]);
    expect(bills.get("rent-2027")?.netCents).toBe(2_100_00 - 780_00);
  });

  it("keeps a share for a bill that isn't running as take-home", () => {
    const totals = totalsFor("2026-12", [], [share], []);
    expect(totals.incomeCents).toBe(780_00);
    expect(totals.fixedCents).toBe(0);
  });
});

describe("a bill's expected split amount", () => {
  const expecting = { ...rent, splitAmountCents: 780_00 };

  it("counts only the user's part before the share arrives", () => {
    const totals = totalsFor("2026-12", [expecting], [pay], []);
    expect(totals.fixedCents).toBe(1_220_00);
    expect(totals.incomeCents).toBe(3_000_00);
    expect(billShares("2026-12", [expecting], []).bills.get("rent")).toEqual({
      netCents: 1_220_00,
      coveredCents: 780_00,
      receivedCents: 0,
      expectedCents: 780_00,
    });
  });

  it("doesn't count the share twice once it arrives", () => {
    const totals = totalsFor("2026-12", [expecting], [pay, share], []);
    expect(totals.fixedCents).toBe(1_220_00);
    expect(totals.incomeCents).toBe(3_000_00);
  });

  it("takes off what was sent when it's more than expected", () => {
    const more = { ...share, amountCents: 1_000_00 };
    const totals = totalsFor("2026-12", [expecting], [pay, more], []);
    expect(totals.fixedCents).toBe(1_000_00);
    expect(totals.incomeCents).toBe(3_000_00);
  });

  it("still expects the rest when less was sent", () => {
    const less = { ...share, amountCents: 500_00 };
    const totals = totalsFor("2026-12", [expecting], [pay, less], []);
    expect(totals.fixedCents).toBe(1_220_00);
    expect(totals.incomeCents).toBe(3_000_00);
  });

  it("is ignored once the bill isn't split", () => {
    const off = { ...expecting, isSplit: false };
    expect(totalsFor("2026-12", [off], [], []).fixedCents).toBe(2_000_00);
  });
});

describe("splitBillsIn", () => {
  it("lists only split bills active that month", () => {
    const ended = { ...rent, id: "old", endMonth: "2026-06" };
    expect(splitBillsIn([rent, phone, ended], "2026-12")).toEqual([
      { id: "rent", name: "Rent", splitWith: "Becca", splitAmountCents: null },
    ]);
  });
});

describe("suggestSplitBill", () => {
  const bills = [
    {
      id: "rent",
      name: "Rent",
      splitWith: "Becca Robb",
      splitAmountCents: null,
    },
    { id: "net", name: "Internet", splitWith: "Sam", splitAmountCents: null },
  ];

  it("matches the payer or label by every word of who it's split with", () => {
    expect(suggestSplitBill(bills, "REBECCA T ROBB", "Becca Robb")).toBe(
      "rent",
    );
    expect(suggestSplitBill(bills, "SAM LEE", "Sam Lee")).toBe("net");
  });

  it("falls back to an amount equal to a bill's expected share", () => {
    const priced = [
      { ...bills[0], splitWith: null, splitAmountCents: 780_00 },
      { ...bills[1], splitAmountCents: 50_00 },
    ];
    expect(suggestSplitBill(priced, "SOMEONE", "Someone", 780_00)).toBe("rent");
    expect(suggestSplitBill(priced, "SOMEONE", "Someone", 1_00)).toBeNull();
  });

  it("suggests nothing for a stranger, or a bill with no name", () => {
    expect(suggestSplitBill(bills, "DRIFT LANDSCAPING", "Drift")).toBeNull();
    expect(
      suggestSplitBill(
        [{ id: "x", name: "X", splitWith: null, splitAmountCents: null }],
        "A",
        "A",
      ),
    ).toBeNull();
  });
});
