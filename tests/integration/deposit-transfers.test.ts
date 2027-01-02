import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvePendingIncomeAsTransfer } from "@/actions/pending-income";
import ReviewPage from "@/app/(app)/review/page";
import { insertAccount, selectAccounts, selectTransfers } from "@/db/accounts";
import { selectPayerChoices } from "@/db/bank-feed";
import { insertPendingIncome } from "@/db/pending-income";
import { deleteReceiptImage } from "@/lib/receipt-store";
import { signInAs } from "../helpers/auth";
import { renderPage, searchParams, textOf } from "../helpers/render-page";
import { rows } from "../helpers/test-db";

/*
 * Deposits on Review that were moved from another of the user's accounts: each
 * becomes one transfer, and the withdrawal it came from stops being spending.
 */

vi.mock("@/lib/receipt-store", () => ({
  putReceiptImage: vi.fn(),
  putReceiptFile: vi.fn(),
  readReceiptImage: vi.fn(),
  deleteReceiptImage: vi.fn(),
}));

const DAY = "2026-12-18";
const MISSING = "99999999-9999-4999-8999-999999999999";
let td: string;
let rbc: string;

const account = (userId: string, name: string, isPrimary: boolean) =>
  insertAccount(userId, {
    type: "chequing",
    name,
    institution: null,
    lastFour: null,
    creditLimitCents: null,
    availableCreditCents: null,
    statementBalanceCents: null,
    paymentDueDate: null,
    minimumPaymentCents: null,
    balanceCents: 1000_00,
    balanceSource: "manual",
    isPrimary,
  });

const deposit = (accountId: string | null = td) =>
  insertPendingIncome("user_a", {
    receivedOn: DAY,
    label: "E-TRANSFER ***2Dw",
    payer: null,
    amountCents: 115_55,
    accountId,
    source: "TD Canada Trust",
    client: "Bank feed",
    receipt: null,
  });

const one = async (sql: string, params: unknown[]) =>
  String((await rows(sql, params))[0]?.id);

const expense = (over: { userId?: string; receiptId?: string } = {}) =>
  one(
    `insert into expenses (user_id, month, spent_on, description, category,
                           amount_cents, account_id, receipt_id)
     values ($1, '2026-12', $2, 'INTERAC e-Transfer', 'Other', 11555, $3, $4)
     returning id`,
    [over.userId ?? "user_a", DAY, rbc, over.receiptId ?? null],
  );

const pendingExpense = () =>
  one(
    `insert into pending_expenses (user_id, spent_on, description, category,
                                   amount_cents, account_id, receipt)
     values ('user_a', $1, 'e-Transfer sent', 'Other', 11555, $2,
             '{"file_pathname": "receipts/user_a/email.html"}') returning id`,
    [DAY, rbc],
  );

/** A transaction a linked bank reported on `accountId`. */
async function bankTx(accountId: string, amountCents: number, outcome: string) {
  const key = `${accountId}-${amountCents}`;
  const connection = await one(
    `insert into bank_connections (user_id, environment, item_id, institution_name)
     values ('user_a', 'sandbox', $1, 'Bank') returning id`,
    [key],
  );
  const bank = await one(
    `insert into bank_accounts (user_id, connection_id, plaid_account_id, name,
                                type, account_id)
     values ('user_a', $1, $2, 'Chequing', 'chequing', $3) returning id`,
    [connection, key, accountId],
  );
  return one(
    `insert into bank_transactions (user_id, bank_account_id, posted_on, name,
                                    plaid_transaction_id, amount_cents, as_of,
                                    outcome)
     values ('user_a', $1, $2, 'GC 6053-DEPOSIT', $3, $4,
             now() - interval '1 hour', $5) returning id`,
    [bank, DAY, key, amountCents, outcome],
  );
}

const count = async (table: string) =>
  Number((await rows(`select count(*) as n from ${table}`))[0]?.n);

const review = async () =>
  textOf(
    await renderPage(ReviewPage({ searchParams: searchParams("2026-12") })),
  );

beforeEach(async () => {
  signInAs("user_a");
  td = await account("user_a", "TD Chequing", true);
  rbc = await account("user_a", "RBC Chequing", false);
  // Balances from before the money moved.
  await rows("update accounts set balance_as_of = '2026-12-01T12:00:00Z'");
});

describe("recording a deposit on Review as a transfer", () => {
  it("moves the money from the picked account, once, and isn't take-home", async () => {
    const id = await deposit(null);
    const source = { fromAccountId: rbc };
    expect(await approvePendingIncomeAsTransfer(id, source)).toEqual({
      ok: true,
    });
    expect(await approvePendingIncomeAsTransfer(id, source)).toMatchObject({
      ok: false,
    });

    expect(await selectTransfers("user_a")).toMatchObject([
      {
        fromAccountId: rbc,
        toAccountId: td,
        amountCents: 115_55,
        transferredOn: DAY,
      },
    ]);
    expect(await count("income")).toBe(0);
    expect(await count("pending_income")).toBe(0);
    const balances = (await selectAccounts("user_a")).map(
      (a) => a.balanceCents,
    );
    expect(balances).toEqual([1115_55, 884_45]);
  });

  it("suggests the expense it matches, and replaces it", async () => {
    const receiptId = await one(
      `insert into receipts (user_id, image_pathname)
       values ('user_a', 'receipts/user_a/slip.jpg') returning id`,
      [],
    );
    const spent = await expense({ receiptId });
    const id = await deposit();
    expect(await review()).toContain("Looks like a transfer from RBC Chequing");

    expect(
      await approvePendingIncomeAsTransfer(id, {
        withdrawal: { kind: "expense", id: spent },
      }),
    ).toEqual({ ok: true });
    expect(await count("expenses")).toBe(0);
    expect(await count("receipts")).toBe(0);
    expect(deleteReceiptImage).toHaveBeenCalledWith("receipts/user_a/slip.jpg");
    const balances = (await selectAccounts("user_a")).map(
      (a) => a.balanceCents,
    );
    expect(balances).toEqual([1115_55, 884_45]);
  });

  it("replaces a withdrawal from an email that waits on Review too", async () => {
    const sent = await pendingExpense();
    const id = await deposit();
    expect(await review()).toContain("Looks like a transfer from RBC Chequing");
    await approvePendingIncomeAsTransfer(id, {
      withdrawal: { kind: "pending", id: sent },
    });
    expect(await count("pending_expenses")).toBe(0);
    expect(await selectTransfers("user_a")).toHaveLength(1);
    expect(deleteReceiptImage).toHaveBeenCalledWith(
      "receipts/user_a/email.html",
    );
  });

  it("pairs bank transactions, and remembers that payer isn't take-home", async () => {
    const into = await bankTx(td, -115_55, "review");
    const out = await bankTx(rbc, 115_55, "waiting");
    const id = await deposit();
    await rows(
      "update pending_income set bank_transaction_id = $1 where id = $2",
      [into, id],
    );
    expect(await review()).toContain("Looks like a transfer from RBC Chequing");
    await approvePendingIncomeAsTransfer(id, {
      withdrawal: { kind: "bank", id: out },
    });
    expect(
      await rows(
        `select from_bank_transaction_id as f, to_bank_transaction_id as t,
                created_at < now() - interval '30 minutes' as dated_back
         from account_transfers`,
      ),
    ).toEqual([{ f: out, t: into, dated_back: true }]);
    expect(
      await rows("select distinct outcome from bank_transactions"),
    ).toEqual([{ outcome: "transfer" }]);
    expect(await selectPayerChoices("user_a", 10)).toEqual([
      { names: [null, null, "GC 6053-DEPOSIT"], takeHome: false },
    ]);
  });

  it("uses a transfer already recorded instead of adding another", async () => {
    const id = await deposit();
    const recorded = await one(
      `insert into account_transfers (user_id, from_account_id, to_account_id,
                                      amount_cents, transferred_on)
       values ('user_a', $1, $2, 11555, $3) returning id`,
      [rbc, td, DAY],
    );
    expect(await review()).toContain("Looks like a transfer from RBC Chequing");
    expect(
      await approvePendingIncomeAsTransfer(id, {
        withdrawal: { kind: "transfer", id: recorded },
      }),
    ).toEqual({ ok: true });
    expect(await count("account_transfers")).toBe(1);
    expect(await count("pending_income")).toBe(0);
  });

  it("leaves a fixed bill's payment alone", async () => {
    const spent = await expense();
    const bill = await one(
      `insert into fixed_items (user_id, name, category, amount_cents, start_month)
       values ('user_a', 'Rent', 'Housing', 11555, '2026-01') returning id`,
      [],
    );
    await rows(
      `insert into fixed_item_payments (user_id, fixed_item_id, month, expense_id)
       values ('user_a', $1, '2026-12', $2)`,
      [bill, spent],
    );
    const id = await deposit();
    expect(await review()).not.toContain("Looks like a transfer");
    expect(
      await approvePendingIncomeAsTransfer(id, {
        withdrawal: { kind: "expense", id: spent },
      }),
    ).toMatchObject({ ok: false });
    expect(await count("expenses")).toBe(1);
    expect(await count("pending_income")).toBe(1);
  });

  it("refuses the same account, and anything that isn't the user's", async () => {
    const id = await deposit();
    const theirs = await account("user_b", "Theirs", true);
    const spent = await expense({ userId: "user_b" });
    for (const source of [
      { fromAccountId: td },
      { fromAccountId: theirs },
      { fromAccountId: MISSING },
      { withdrawal: { kind: "expense" as const, id: spent } },
    ]) {
      expect(await approvePendingIncomeAsTransfer(id, source)).toMatchObject({
        ok: false,
      });
    }
    signInAs("user_b");
    expect(
      await approvePendingIncomeAsTransfer(id, { fromAccountId: theirs }),
    ).toMatchObject({ ok: false });
    expect(await count("account_transfers")).toBe(0);
    expect(await count("expenses")).toBe(1);
    expect(await count("pending_income")).toBe(1);
  });
});
