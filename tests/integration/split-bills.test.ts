import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvePendingIncome } from "@/actions/pending-income";
import { updateFixedItemFor } from "@/dal/fixed-items";
import { buildMonthOverview } from "@/dal/overview";
import { insertFixedItem, selectFixedItems } from "@/db/fixed-items";
import { selectIncomeBetween } from "@/db/income";
import { insertPendingIncome } from "@/db/pending-income";
import { signInAs } from "../helpers/auth";

/*
 * A bill shared with a roommate: their e-Transfer, marked as the bill's split
 * on the Review page, lowers the bill instead of counting as take-home.
 */

vi.mock("@/lib/receipt-store", () => ({
  putReceiptImage: vi.fn(),
  putReceiptFile: vi.fn(),
  readReceiptImage: vi.fn(),
  deleteReceiptImage: vi.fn(),
}));

const etransfer = () =>
  insertPendingIncome("user_a", {
    receivedOn: "2026-12-01",
    label: "Becca Robb",
    payer: "REBECCA T ROBB",
    amountCents: 780_00,
    accountId: null,
    source: null,
    client: "Claude",
    receipt: null,
  });

const rentBill = (isSplit: boolean) =>
  insertFixedItem("user_a", {
    name: "Rent",
    category: "Housing",
    amountCents: 2_000_00,
    dueDay: 1,
    startMonth: "2026-11",
    isSplit,
    splitWith: isSplit ? "Becca" : null,
  });

beforeEach(() => signInAs("user_a"));

describe("marking income as a bill's split", () => {
  it("saves it against the bill, which then costs only the user's part", async () => {
    const rent = await rentBill(true);
    const id = await etransfer();

    expect(await approvePendingIncome(id, rent)).toEqual({ ok: true });

    const [entry] = await selectIncomeBetween("user_a", "2026-12", "2026-12");
    expect(entry).toMatchObject({ amountCents: 780_00, splitBillId: rent });

    const overview = await buildMonthOverview(
      "user_a",
      "2026-12",
      1,
      "2027-06",
    );
    expect(overview.current.incomeCents).toBe(0);
    expect(overview.current.fixedCents).toBe(1_220_00);
    expect(
      overview.categories.find((c) => c.category === "Housing")?.fixedCents,
    ).toBe(1_220_00);
  });

  it("keeps the split after the bill's amount changes", async () => {
    const rent = await rentBill(true);
    await updateFixedItemFor("user_a", rent, {
      name: "Rent",
      category: "Housing",
      amount: 2_100_00,
      dueDay: 1,
      month: "2026-12",
      isEstimate: undefined,
      matchKeywords: undefined,
    });
    const rows = await selectFixedItems("user_a");
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.isSplit && r.splitWith === "Becca")).toBe(true);

    // The newer row is offered, and the share is filed under the series.
    const december = rows.find((r) => r.startMonth === "2026-12");
    await approvePendingIncome(await etransfer(), december?.id);
    const [entry] = await selectIncomeBetween("user_a", "2026-12", "2026-12");
    expect(entry?.splitBillId).toBe(rent);
    const overview = await buildMonthOverview(
      "user_a",
      "2026-12",
      1,
      "2027-06",
    );
    expect(overview.current.fixedCents).toBe(2_100_00 - 780_00);
  });

  it("refuses a bill that isn't split, or isn't the user's, and keeps the item", async () => {
    const plain = await rentBill(false);
    const id = await etransfer();
    expect(await approvePendingIncome(id, plain)).toMatchObject({ ok: false });

    signInAs("user_b");
    const theirs = await insertFixedItem("user_b", {
      name: "Rent",
      category: "Housing",
      amountCents: 1_00,
      dueDay: null,
      startMonth: "2026-01",
      isSplit: true,
    });
    signInAs("user_a");
    expect(await approvePendingIncome(id, theirs)).toMatchObject({ ok: false });

    // Still waiting for review: approving as plain income works.
    expect(await approvePendingIncome(id)).toEqual({ ok: true });
    const [entry] = await selectIncomeBetween("user_a", "2026-12", "2026-12");
    expect(entry?.splitBillId).toBeNull();
  });
});
