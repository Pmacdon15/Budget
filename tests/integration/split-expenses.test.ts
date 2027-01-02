import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvePendingIncomeForExpense } from "@/actions/pending-income";
import { deleteExpenseWithUndo, undoDelete } from "@/actions/undo";
import ExpensesPage from "@/app/(app)/expenses/page";
import IncomePage from "@/app/(app)/income/page";
import ReviewPage from "@/app/(app)/review/page";
import { buildMonthOverview } from "@/dal/overview";
import { insertExpense, selectExpensesBetween } from "@/db/expenses";
import { selectIncomeBetween } from "@/db/income";
import {
  insertPendingIncome,
  selectPendingIncomeList,
} from "@/db/pending-income";
import { selectSpendingByCategory } from "@/db/rollover";
import { signInAs } from "../helpers/auth";
import { renderPage, searchParams, textOf } from "../helpers/render-page";
import { rows } from "../helpers/test-db";

/*
 * Money a friend sends back for a one-off expense, marked as its split on the
 * Review page: the expense costs less instead of the money being take-home.
 */

vi.mock("@/lib/receipt-store", () => ({
  putReceiptImage: vi.fn(),
  putReceiptFile: vi.fn(),
  readReceiptImage: vi.fn(),
  deleteReceiptImage: vi.fn(),
}));

const etransfer = (amountCents: number, receivedOn = "2026-12-10") =>
  insertPendingIncome("user_a", {
    receivedOn,
    label: "Sam Lee",
    payer: "SAM LEE",
    amountCents,
    accountId: null,
    source: null,
    client: "Claude",
    receipt: null,
  });

async function dinner(userId = "user_a", spentOn = "2026-12-05") {
  await insertExpense(userId, {
    month: spentOn.slice(0, 7),
    spentOn,
    description: "Team dinner",
    category: "Dining",
    amountCents: 260_00,
  });
  const [row] = await rows(
    "select id from expenses where user_id = $1 order by created_at desc limit 1",
    [userId],
  );
  return String(row?.id);
}

const overview = (month = "2026-12") =>
  buildMonthOverview("user_a", month, 2, "2027-06");

beforeEach(() => signInAs("user_a"));

describe("marking income as an expense's split", () => {
  it("lowers the expense, its category and the rollover, not take-home", async () => {
    const id = await dinner();
    const payment = await etransfer(130_00);
    expect(await approvePendingIncomeForExpense(payment, id)).toEqual({
      ok: true,
    });

    const { current, categories } = await overview();
    expect(current).toMatchObject({ incomeCents: 0, variableCents: 130_00 });
    expect(categories[0]).toMatchObject({
      category: "Dining",
      totalCents: 130_00,
    });
    expect(
      await selectSpendingByCategory("user_a", "2026-12", "2026-12"),
    ).toEqual([{ month: "2026-12", category: "Dining", totalCents: 130_00 }]);

    const page = searchParams("2026-12");
    const spending = textOf(
      await renderPage(ExpensesPage({ searchParams: page })),
    );
    expect(spending).toContain("$130.00 spent");
    expect(spending).toContain("of $260.00 · split −$130.00");
    expect(
      textOf(await renderPage(IncomePage({ searchParams: page }))),
    ).toContain("Team dinner split");
  });

  it("counts anything sent beyond the expense as take-home", async () => {
    const id = await dinner();
    await approvePendingIncomeForExpense(await etransfer(200_00), id);
    await approvePendingIncomeForExpense(await etransfer(100_00), id);

    const { current } = await overview();
    expect(current).toMatchObject({ incomeCents: 40_00, variableCents: 0 });
    const income = await selectIncomeBetween("user_a", "2026-12", "2026-12");
    expect(income.map((i) => i.splitExpense?.cents).sort()).toEqual([
      200_00, 60_00,
    ]);
  });

  it("lowers an earlier month's expense when paid back later", async () => {
    const id = await dinner("user_a", "2026-11-28");
    await approvePendingIncomeForExpense(await etransfer(130_00), id);
    const { current, previous } = await overview();
    expect(current.incomeCents).toBe(0);
    expect(previous.variableCents).toBe(130_00);
  });

  it("refuses someone else's expense and keeps the item", async () => {
    const theirs = await dinner("user_b");
    const payment = await etransfer(130_00);
    expect(await approvePendingIncomeForExpense(payment, theirs)).toMatchObject(
      { ok: false },
    );
    expect(await selectPendingIncomeList("user_a")).toHaveLength(1);
  });

  it("becomes take-home when the expense is deleted, and a split again on undo", async () => {
    const id = await dinner();
    await approvePendingIncomeForExpense(await etransfer(130_00), id);

    const deleted = await deleteExpenseWithUndo(id);
    expect((await overview()).current.incomeCents).toBe(130_00);

    if (!deleted.ok) throw new Error("not deleted");
    expect(await undoDelete(deleted.undoId)).toEqual({ ok: true });
    expect((await overview()).current.incomeCents).toBe(0);
    const [expense] = await selectExpensesBetween(
      "user_a",
      "2026-12",
      "2026-12",
    );
    expect(expense?.sharedCents).toBe(130_00);
  });

  it("offers the split on Review", async () => {
    await dinner();
    await etransfer(130_00);
    expect(
      textOf(
        await renderPage(ReviewPage({ searchParams: searchParams("2026-12") })),
      ),
    ).toContain("Split…");
  });
});
