import { describe, expect, it } from "vitest";
import { insertBillPayment, selectPaidBillIds } from "@/db/bill-payments";
import { insertExpense } from "@/db/expenses";
import { insertFixedItem } from "@/db/fixed-items";
import { rows } from "../../helpers/test-db";

const MONTH = "2026-10";

const bill = (name: string) => ({
  name,
  category: "Housing",
  amountCents: 150_000,
  dueDay: 1,
  startMonth: "2026-01",
});

async function expenseId(userId: string) {
  await insertExpense(userId, {
    month: MONTH,
    spentOn: "2026-10-01",
    description: "Rent e-Transfer",
    category: "Housing",
    amountCents: 150_000,
  });
  const [row] = await rows(
    "select id from expenses where user_id = $1 order by created_at desc limit 1",
    [userId],
  );
  return String(row?.id);
}

const payment = async (fixedItemId: string) => {
  const [row] = await rows(
    `select user_id, to_char(paid_on, 'YYYY-MM-DD') as paid_on, amount_cents,
            expense_id
     from fixed_item_payments where fixed_item_id = $1 and month = $2`,
    [fixedItemId, MONTH],
  );
  return row ?? null;
};

describe("db/bill-payments", () => {
  it("marks the user's own bill paid, then fills in details without clearing them", async () => {
    const id = await insertFixedItem("user_a", bill("Rent"));
    const paidBy = await expenseId("user_a");

    expect(await insertBillPayment("user_a", id, MONTH)).toBe(true);
    expect(
      await insertBillPayment("user_a", id, MONTH, {
        paidOn: "2026-10-01",
        amountCents: 150_000,
        expenseId: paidBy,
      }),
    ).toBe(true);
    expect(await insertBillPayment("user_a", id, MONTH)).toBe(true);

    expect(await selectPaidBillIds("user_a", MONTH)).toEqual([id]);
    expect(await payment(id)).toEqual({
      user_id: "user_a",
      paid_on: "2026-10-01",
      amount_cents: 150_000,
      expense_id: paidBy,
    });
  });

  it("never marks or changes another user's bill", async () => {
    const theirs = await insertFixedItem("user_b", bill("Their rent"));
    await insertBillPayment("user_b", theirs, MONTH);

    expect(
      await insertBillPayment("user_a", theirs, MONTH, {
        paidOn: "2026-10-02",
        amountCents: 1,
      }),
    ).toBe(false);

    expect(await selectPaidBillIds("user_a", MONTH)).toEqual([]);
    expect(await payment(theirs)).toEqual({
      user_id: "user_b",
      paid_on: null,
      amount_cents: null,
      expense_id: null,
    });
  });

  it("never links another user's expense as the payment", async () => {
    const id = await insertFixedItem("user_a", bill("Rent"));
    const theirExpense = await expenseId("user_b");

    expect(
      await insertBillPayment("user_a", id, MONTH, { expenseId: theirExpense }),
    ).toBe(true);
    expect((await payment(id))?.expense_id).toBeNull();
  });
});
