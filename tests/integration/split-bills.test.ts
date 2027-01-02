import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvePendingIncome } from "@/actions/pending-income";
import FixedPage from "@/app/(app)/fixed/page";
import { updateFixedItemFor } from "@/dal/fixed-items";
import { buildMonthOverview } from "@/dal/overview";
import { insertFixedItem, selectFixedItems } from "@/db/fixed-items";
import { selectIncomeBetween } from "@/db/income";
import { insertPendingIncome } from "@/db/pending-income";
import { signInAs } from "../helpers/auth";
import { renderPage, searchParams, textOf } from "../helpers/render-page";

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

  it("takes a one-off share of a bill that isn't set up as split", async () => {
    const plain = await rentBill(false);
    expect(await approvePendingIncome(await etransfer(), plain)).toEqual({
      ok: true,
    });
    const overview = await buildMonthOverview(
      "user_a",
      "2026-12",
      1,
      "2027-06",
    );
    expect(overview.current.fixedCents).toBe(1_220_00);
    expect(overview.current.incomeCents).toBe(0);
    const text = textOf(
      await renderPage(FixedPage({ searchParams: searchParams("2026-12") })),
    );
    expect(text).toContain("of $2,000.00 · Their share −$780.00 received");
  });

  it("refuses a bill that isn't the user's, and keeps the item", async () => {
    const id = await etransfer();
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

describe("a split bill's expected share", () => {
  const rentExpecting = () =>
    insertFixedItem("user_a", {
      name: "Rent",
      category: "Housing",
      amountCents: 2_000_00,
      dueDay: 1,
      startMonth: "2026-11",
      isSplit: true,
      splitWith: "Becca",
      splitAmountCents: 780_00,
    });
  const fixedPage = async () =>
    textOf(
      await renderPage(FixedPage({ searchParams: searchParams("2026-12") })),
    );

  it("shows the bill at the user's part before the e-Transfer arrives", async () => {
    await rentExpecting();
    const overview = await buildMonthOverview(
      "user_a",
      "2026-12",
      1,
      "2027-06",
    );
    expect(overview.current.fixedCents).toBe(1_220_00);

    const text = await fixedPage();
    expect(text).toContain("$1,220.00 / month");
    expect(text).toContain("of $2,000.00 · Becca −$780.00 expected");
  });

  it("counts the share once after it's marked as the split", async () => {
    const rent = await rentExpecting();
    await approvePendingIncome(await etransfer(), rent);

    const overview = await buildMonthOverview(
      "user_a",
      "2026-12",
      1,
      "2027-06",
    );
    expect(overview.current.fixedCents).toBe(1_220_00);
    expect(overview.current.incomeCents).toBe(0);
    expect(await fixedPage()).toContain("Becca −$780.00 received");
  });

  it("is kept with the bill across an amount change, and cleared when split is off", async () => {
    const rent = await rentExpecting();
    await updateFixedItemFor("user_a", rent, {
      name: "Rent",
      category: "Housing",
      amount: 2_100_00,
      dueDay: 1,
      month: "2026-12",
      isEstimate: undefined,
      matchKeywords: undefined,
    });
    const newer = (await selectFixedItems("user_a")).find(
      (r) => r.startMonth === "2026-12",
    );
    expect(newer?.splitAmountCents).toBe(780_00);

    await updateFixedItemFor("user_a", String(newer?.id), {
      name: "Rent",
      category: "Housing",
      amount: 2_100_00,
      dueDay: 1,
      month: "2026-12",
      isEstimate: undefined,
      matchKeywords: undefined,
      isSplit: false,
    });
    const after = (await selectFixedItems("user_a")).find(
      (r) => r.startMonth === "2026-12",
    );
    expect(after).toMatchObject({
      isSplit: false,
      splitWith: null,
      splitAmountCents: null,
    });
  });
});
