import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkDuplicateExpense } from "@/actions/duplicate-expenses";
import { createExpense } from "@/actions/expenses";
import { GET as cron } from "@/app/api/cron/bank-feed/route";
import { POST as webhook } from "@/app/api/plaid/webhook/route";
import {
  chooseBankTarget,
  disconnectBank,
  finishLink,
  getBankFeed,
  startLink,
} from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { approveIncome } from "@/dal/pending-income";
import { insertAccount, selectAccounts } from "@/db/accounts";
import { takeSyncLock } from "@/db/bank-feed";
import { insertExpense, updateExpenseRow } from "@/db/expenses";
import { insertFixedItem } from "@/db/fixed-items";
import { insertIncome } from "@/db/income";
import { insertPendingExpense } from "@/db/pending-expenses";
import { insertRecurring } from "@/db/recurring-income";
import { deleteExpenseKeepingUndo, restoreExpense } from "@/db/undo";
import { newReceiptImagePathname } from "@/lib/receipt-image";
import type { ExpenseFormValues } from "@/lib/schemas";
import {
  addExpense,
  attachReceipt,
  listExpenses,
  readReceipt,
} from "@/mcp/tools";
import { billing, signInAs } from "../helpers/auth";
import { card, chequing, plaid, tx, usePlaid } from "../helpers/fake-plaid";
import { rows } from "../helpers/test-db";

const afterTasks: Promise<unknown>[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
  after: (task: () => Promise<unknown>) => {
    afterTasks.push(task());
  },
}));
vi.mock("@/lib/receipt-store", () => ({
  putReceiptImage: vi.fn(async () => {}),
  putReceiptFile: vi.fn(async () => {}),
  deleteReceiptImage: vi.fn(async () => {}),
}));

const USER = "user_a";
const caller = { userId: USER, client: "Claude" };
const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const D = day(3);

const details = {
  institution: "TD",
  creditLimitCents: null,
  availableCreditCents: null,
  statementBalanceCents: null,
  paymentDueDate: null,
  minimumPaymentCents: null,
  balanceSource: "manual",
};
let cheq: string;
let visa: string;

/** Accounts set up a while ago, so the bank's balance is the newer one. */
async function addAccounts() {
  cheq = await insertAccount(USER, {
    ...details,
    type: "chequing",
    name: "TD Chequing",
    lastFour: "6597",
    balanceCents: 10_000,
  });
  visa = await insertAccount(USER, {
    ...details,
    type: "credit_card",
    name: "TD Visa",
    lastFour: "9474",
    balanceCents: 0,
  });
  await rows(
    "update accounts set balance_as_of = now() - interval '30 days', created_at = now() - interval '30 days'",
  );
}

const td = (added: ReturnType<typeof tx>[], updatedAt = new Date()) => ({
  institution_id: "ins_td",
  institution_name: "TD Canada Trust",
  updatedAt: updatedAt.toISOString(),
  accounts: [chequing("c1", "6597", 1234.56), card("v1", "9474", 200)],
  pages: [{ added }],
});

async function link(name = "td") {
  const userId = await finishLink(`public-${name}`);
  expect(await syncBanks(userId)).toBe("done");
}

const expenses = () =>
  rows(
    `select e.description, e.category, e.amount_cents, e.account_id, e.unpaid,
            e.fixed_item_id, e.receipt_id, e.category_guessed, e.id,
            e.bank_transaction_id
     from expenses e order by e.amount_cents`,
  );
const pendingCount = async () =>
  Number((await rows("select count(*) as n from pending_expenses"))[0]?.n);

beforeEach(async () => {
  usePlaid();
  afterTasks.length = 0;
  billing.features.set(USER, ["banks_5"]);
  await addAccounts();
});

describe("importing", () => {
  it("adds charges straight to expenses and follows the bank's balance", async () => {
    plaid.banks.set(
      "td",
      td([
        tx("t1", "v1", 45.67, D, "SHELL C01234", {
          merchant_name: "Shell",
          personal_finance_category: { detailed: "TRANSPORTATION_GAS" },
        }),
        tx("t2", "c1", 12, D, "MYSTERY SHOP"),
        tx("t3", "c1", 9.99, D, "STILL PENDING", { pending: true }),
      ]),
    );
    await link();

    expect(await pendingCount()).toBe(0);
    expect(await expenses()).toMatchObject([
      { description: "MYSTERY SHOP", category: "Other", account_id: cheq },
      {
        description: "Shell",
        category: "Transportation",
        amount_cents: 4567,
        account_id: visa,
        category_guessed: true,
      },
    ]);
    // The bank's number already has those charges: they don't come off again.
    const accounts = await selectAccounts(USER);
    expect(accounts.find((a) => a.id === cheq)?.balanceCents).toBe(123_456);
    expect(accounts.find((a) => a.id === visa)).toMatchObject({
      balanceCents: 20_000,
      creditLimitCents: 500_000,
    });
  });

  it("adds nothing twice when synced again", async () => {
    plaid.banks.set("td", td([tx("t1", "v1", 45.67, D, "SHELL")]));
    await link();
    await rows("update bank_connections set sync_cursor = null");
    await syncBanks(USER);
    expect(await expenses()).toHaveLength(1);
  });

  it("links a charge already entered by hand, and marks it paid", async () => {
    await insertExpense(USER, {
      month: D.slice(0, 7),
      spentOn: day(4),
      description: "Shell gas",
      category: "Auto",
      amountCents: 4567,
      accountId: visa,
    });
    await rows("update expenses set unpaid = true");
    plaid.banks.set("td", td([tx("t1", "v1", 45.67, D, "SHELL C01234")]));
    await link();
    const all = await expenses();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      description: "Shell gas",
      category: "Auto",
      unpaid: false,
    });
    expect(all[0]?.bank_transaction_id).not.toBeNull();
    const accounts = await selectAccounts(USER);
    expect(accounts.find((a) => a.id === visa)?.balanceCents).toBe(20_000);
  });

  it("approves what an AI app sent to Review once the bank reports it", async () => {
    await insertPendingExpense(USER, {
      spentOn: day(4),
      description: "Costco run",
      merchant: "Costco Wholesale",
      category: "Groceries",
      amountCents: 8000,
      source: "email",
      client: "Claude",
      accountId: visa,
    });
    plaid.banks.set("td", td([tx("t1", "v1", 80, D, "COSTCO WHOLESALE W55")]));
    await link();
    expect(await pendingCount()).toBe(0);
    expect(await expenses()).toMatchObject([
      {
        description: "Costco run",
        category: "Groceries",
        category_guessed: false,
      },
    ]);
  });

  it("counts a card payment as a transfer, and a fixed bill as its payment", async () => {
    await insertFixedItem(USER, {
      name: "Netflix",
      category: "Subscriptions",
      amountCents: 2099,
      dueDay: null,
      startMonth: "2020-01",
    } as Parameters<typeof insertFixedItem>[1]);
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", 300, D, "TFR-TO C/C"),
        tx("t2", "v1", -300, D, "PAYMENT - THANK YOU"),
        tx("t3", "v1", 20.99, D, "NETFLIX.COM", { merchant_name: "Netflix" }),
      ]),
    );
    await link();
    expect(
      await rows(
        "select from_account_id, to_account_id, amount_cents from account_transfers",
      ),
    ).toMatchObject([
      { from_account_id: cheq, to_account_id: visa, amount_cents: 30_000 },
    ]);
    const all = await expenses();
    expect(all).toHaveLength(1);
    expect(all[0]?.fixed_item_id).not.toBeNull();
    expect(await rows("select * from fixed_item_payments")).toHaveLength(1);
  });

  it("holds half a transfer until the other account is chosen", async () => {
    await rows("update accounts set last_four = null where id = $1", [visa]);
    const bank = td([
      tx("t1", "c1", 300, D, "TFR-TO C/C"),
      tx("t2", "v1", -300, D, "PAYMENT - THANK YOU"),
    ]);
    plaid.banks.set("td", bank);
    await link();
    expect(await expenses()).toHaveLength(0);
    const [open] = await rows(
      "select id from bank_accounts where account_id is null",
    );
    await chooseBankTarget(String(open?.id), visa);
    await syncBanks(USER);
    expect(await rows("select * from account_transfers")).toHaveLength(1);
    expect(await expenses()).toHaveLength(0);
  });

  const takeHome = () =>
    rows(
      "select label, amount_cents, account_id, recurring_id from income order by received_on, label",
    );
  const waiting = async () =>
    (await rows("select label from pending_income order by label")).map(
      (r) => r.label,
    );
  const outcome = async (label: string) =>
    (
      await rows(
        `select distinct outcome from bank_transactions where name = '${label}'`,
      )
    ).map((r) => r.outcome);

  it("adds pay to take-home by itself, and leaves the rest on Review", async () => {
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", -1500, D, "ACME PAYROLL"),
        tx("t2", "c1", -900, D, "CANADA CCB", {
          personal_finance_category: { detailed: "INCOME_GOVERNMENT_BENEFITS" },
        }),
        tx("t3", "c1", -50, D, "INTERAC E-TRANSFER SAM", {
          personal_finance_category: { detailed: "INCOME_SALARY" },
        }),
        tx("t4", "c1", -75, D, "NORTHWIND LTD"),
      ]),
    );
    await link();
    expect(await takeHome()).toEqual([
      expect.objectContaining({
        label: "ACME PAYROLL",
        amount_cents: 150_000,
        account_id: cheq,
      }),
      expect.objectContaining({ label: "CANADA CCB", amount_cents: 90_000 }),
    ]);
    expect(await waiting()).toEqual([
      "INTERAC E-TRANSFER SAM",
      "NORTHWIND LTD",
    ]);
    expect(await outcome("ACME PAYROLL")).toEqual(["added"]);
    expect(await outcome("NORTHWIND LTD")).toEqual(["review"]);
    // The bank's own balance already has the pay in it.
    const accounts = await selectAccounts(USER);
    expect(accounts.find((a) => a.id === cheq)?.balanceCents).toBe(123_456);

    await syncBanks(USER);
    expect(await takeHome()).toHaveLength(2);
  });

  it("learns a payer from Review, for what waits and what comes next", async () => {
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", -75, day(20), "NORTHWIND LTD"),
        tx("t2", "c1", -80, D, "NORTHWIND LTD"),
      ]),
    );
    await link();
    expect(await takeHome()).toHaveLength(0);
    const [first] = await rows(
      "select id from pending_income order by received_on",
    );
    await approveIncome(String(first?.id));
    plaid.banks
      .get("td")
      ?.pages.push({ added: [tx("t3", "c1", -90, day(1), "NORTHWIND LTD")] });
    await syncBanks(USER);
    expect((await takeHome()).map((i) => i.amount_cents)).toEqual([
      7500, 8000, 9000,
    ]);
    expect(await waiting()).toEqual([]);
  });

  it("keeps asking about someone whose last payment was a share of a bill", async () => {
    plaid.banks.set("td", td([tx("t1", "c1", -75, day(9), "PAT SMITH")]));
    await link();
    const bill = await insertFixedItem(USER, {
      name: "Rent",
      category: "Housing",
      amountCents: 150_000,
      dueDay: 1,
      startMonth: "2020-01",
      endMonth: null,
    });
    const [first] = await rows("select id from pending_income");
    await approveIncome(String(first?.id), bill);
    plaid.banks
      .get("td")
      ?.pages.push({ added: [tx("t2", "c1", -75, D, "PAT SMITH")] });
    await syncBanks(USER);
    expect(await waiting()).toEqual(["PAT SMITH"]);
  });

  it("counts two deposits as a repeating paycheque once a month", async () => {
    const date = "2026-11-06";
    await insertRecurring(USER, {
      label: "Alpine",
      amountCents: 150_000,
      startMonth: "2026-01",
    });
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", -1500, date, "ALPINE GASES LTD"),
        tx("t2", "c1", -1490, "2026-11-20", "ALPINE GASES LTD"),
      ]),
    );
    await link();
    const pay = await takeHome();
    expect(pay.map((i) => i.amount_cents)).toEqual([150_000, 149_000]);
    expect(pay.map((i) => i.recurring_id !== null)).toEqual([true, false]);
  });

  it("asks when the same amount was already typed in that month", async () => {
    await insertIncome(USER, {
      month: "2026-11",
      label: "Pay",
      amountCents: 150_000,
      receivedOn: null,
    });
    plaid.banks.set(
      "td",
      td([tx("t1", "c1", -1500, "2026-11-06", "ACME PAYROLL")]),
    );
    await link();
    expect(await takeHome()).toHaveLength(1);
    expect(await waiting()).toEqual(["ACME PAYROLL"]);
  });

  it("sends deposits to Review and skips refunds", async () => {
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", -1500, D, "ACME LTD"),
        tx("t2", "v1", -20, D, "AMAZON REFUND"),
      ]),
    );
    await link();
    expect(
      await rows("select label, amount_cents from pending_income"),
    ).toEqual([{ label: "ACME LTD", amount_cents: 150_000 }]);
    expect(await expenses()).toHaveLength(0);
  });

  it("remembers a category the user corrects, not one it guessed", async () => {
    plaid.banks.set("td", td([tx("t1", "v1", 5, D, "BLUE DOOR CAFE")]));
    await link();
    const [first] = await expenses();
    await updateExpenseRow(USER, String(first?.id), {
      month: D.slice(0, 7),
      spentOn: D,
      description: "Coffee with Sam",
      category: "Dining",
      amountCents: 500,
    });
    plaid.banks
      .get("td")
      ?.pages.push({ added: [tx("t2", "v1", 6, day(1), "BLUE DOOR CAFE")] });
    await syncBanks(USER);
    expect((await expenses())[1]).toMatchObject({
      category: "Dining",
      category_guessed: false,
    });
  });

  it("brings nothing back after unlinking and linking the same bank", async () => {
    const t = [tx("t1", "v1", 5, D, "CAFE"), tx("t2", "v1", 5, D, "CAFE")];
    plaid.banks.set("td", td(t));
    await link();
    const [c] = await rows("select id from bank_connections");
    await disconnectBank(String(c?.id));
    expect(plaid.banks.get("td")?.removed).toBe(true);
    expect(await expenses()).toHaveLength(2);

    // A new login gives every account and transaction a new id.
    const again = td([
      ...t.map((x) => ({
        ...x,
        transaction_id: `${x.transaction_id}b`,
        account_id: "v2",
      })),
      tx("t3b", "v2", 5, D, "CAFE"),
    ]);
    again.accounts = [card("v2", "9474", 200)];
    plaid.banks.set("td2", again);
    await link("td2");
    expect(await expenses()).toHaveLength(3);
  });

  it("keeps an expense when the bank takes the charge back, and can undo its delete", async () => {
    plaid.banks.set("td", td([tx("t1", "v1", 5, D, "CAFE")]));
    await link();
    const [e] = await expenses();
    const undo = await deleteExpenseKeepingUndo(USER, String(e?.id));
    plaid.banks
      .get("td")
      ?.pages.push({ added: [], removed: [{ transaction_id: "t1" }] });
    await syncBanks(USER);
    expect(await rows("select * from bank_transactions")).toHaveLength(0);
    expect(await restoreExpense(USER, String(undo), 10)).toBe(true);
    expect((await expenses())[0]?.bank_transaction_id).toBeNull();
  });
});

describe("receipts sent through the MCP", () => {
  const receipt = {
    merchant: "Costco Wholesale",
    total: 80,
    text: "COSTCO WHOLESALE TOTAL 80.00",
    email: { message_id: "m1", subject: "Your receipt", text: "TOTAL 80.00" },
  };

  beforeEach(async () => {
    plaid.banks.set("td", td([tx("t1", "v1", 80, D, "WHOLESALE CLUB W55")]));
    await link();
  });

  it("puts the receipt and category on the bank's expense, with no review", async () => {
    const result = await addExpense(caller, {
      amount: 80,
      date: day(4),
      merchant: "Costco Wholesale",
      description: "Costco groceries",
      category: "Groceries",
      receipt,
    });
    expect(result.data).toMatchObject({
      status: "matched_bank_expense",
      has_receipt: true,
    });
    expect(await pendingCount()).toBe(0);
    const all = await expenses();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      description: "Costco groceries",
      category: "Groceries",
      category_guessed: false,
    });
    expect(all[0]?.receipt_id).not.toBeNull();

    const listed = await listExpenses(caller, {});
    expect(listed.data.expenses).toMatchObject([
      { from_bank: true, has_receipt: true },
    ]);

    // The same email again is a duplicate, not a second expense.
    const twice = await addExpense(caller, {
      amount: 80,
      date: day(4),
      merchant: "Costco Wholesale",
      category: "Groceries",
      account_id: visa,
      receipt,
    });
    expect(twice.data.status).toBe("possible_duplicate");
  });

  it("stands in the bank's record until the real receipt is attached", async () => {
    const record = {
      bank: "TD Canada Trust",
      last_four: "9474",
      date: D,
      listed_as: "WHOLESALE CLUB W55",
      amount: 80,
    };
    const [before] = (await listExpenses(caller, {})).data.expenses as Record<
      string,
      unknown
    >[];
    expect(before).toMatchObject({ has_receipt: false, bank_record: record });
    const expense_id = String(before?.id);
    expect((await readReceipt(caller, { expense_id })).data).toMatchObject({
      receipt_kind: "bank_record",
      bank_record: record,
    });
    const stranger = await readReceipt(
      { userId: "user_b", client: null },
      { expense_id },
    );
    expect(stranger.isError).toBe(true);

    const attached = await attachReceipt(caller, { expense_id, ...receipt });
    expect(attached.data.status).toBe("attached");
    const [after] = (await listExpenses(caller, {})).data.expenses as Record<
      string,
      unknown
    >[];
    expect(after).toMatchObject({ has_receipt: true, from_bank: true });
    expect(after).not.toHaveProperty("bank_record");
    expect((await readReceipt(caller, { expense_id })).data.receipt_kind).toBe(
      "email",
    );
  });

  const scanned = () => ({
    description: "Costco groceries",
    category: "Groceries" as const,
    amount: "80.00",
    spentOn: day(4),
    receiptImage: newReceiptImagePathname(USER),
    receiptMerchant: "Costco Wholesale",
    receiptTotal: "80.00",
    accountId: visa,
  });

  it("puts a receipt scanned in Budget on the bank's expense, without a warning", async () => {
    const form = scanned() as unknown as ExpenseFormValues;
    expect(await checkDuplicateExpense(form)).toBeNull();
    await createExpense(form);
    const all = await expenses();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      description: "Costco groceries",
      category: "Groceries",
    });
    expect(all[0]?.receipt_id).not.toBeNull();
    const [e] = await rows(
      "select to_char(spent_on, 'YYYY-MM-DD') as d from expenses",
    );
    expect(e?.d).toBe(D);

    // It has its receipt now, so the same one again is a duplicate.
    expect(
      await checkDuplicateExpense(scanned() as unknown as ExpenseFormValues),
    ).toMatchObject({ scanned: true });
  });

  it("still warns about a scan paid from another account", async () => {
    const form = {
      ...scanned(),
      accountId: cheq,
    } as unknown as ExpenseFormValues;
    expect(await checkDuplicateExpense(form)).toMatchObject({
      fromBank: true,
    });
  });

  it("leaves cash, other amounts and other people's charges alone", async () => {
    const cash = await addExpense(caller, {
      amount: 80,
      date: day(20),
      merchant: "Market",
      category: "Groceries",
      account_id: "cash",
    });
    expect(cash.data.status).toBe("pending_review");
    const other = await addExpense(
      { userId: "user_b", client: null },
      { amount: 80, date: D, merchant: "Costco", category: "Groceries" },
    );
    expect(other.data.status).toBe("pending_review");
    expect((await expenses())[0]?.receipt_id).toBeNull();
  });
});

describe("who can link, and how many", () => {
  it("needs the plan's feature", async () => {
    billing.features.clear();
    await expect(startLink(null)).rejects.toThrow(/paid plan/);
    await expect(finishLink("public-td")).rejects.toThrow(/paid plan/);
    expect(plaid.calls).toHaveLength(0);
    expect(await getBankFeed()).toMatchObject({ limit: 0 });
  });

  it("asks for two years, and stops at five banks, removing the sixth at Plaid", async () => {
    await startLink(null);
    expect(plaid.called("/link/token/create")[0]?.body).toMatchObject({
      products: ["transactions"],
      transactions: { days_requested: 730 },
      country_codes: ["CA"],
    });
    for (let i = 1; i <= 6; i++) {
      plaid.banks.set(`b${i}`, {
        ...td([]),
        institution_id: `ins_${i}`,
        accounts: [chequing(`a${i}`, null, 1)],
      });
      const linking = finishLink(`public-b${i}`);
      if (i <= 5) await linking;
      else await expect(linking).rejects.toThrow(/includes 5 banks/);
    }
    expect(plaid.banks.get("b6")?.removed).toBe(true);
    await expect(startLink(null)).rejects.toThrow(/includes 5 banks/);
  });

  it.each([
    ["banks_1", 1],
    ["banks_3", 3],
  ])("%s allows %i", async (feature, limit) => {
    billing.features.set(USER, [feature]);
    for (let i = 1; i <= limit + 1; i++) {
      plaid.banks.set(`b${i}`, {
        ...td([]),
        institution_id: `ins_${i}`,
        accounts: [chequing(`a${i}`, null, 1)],
      });
      const linking = finishLink(`public-b${i}`);
      if (i <= limit) await linking;
      else await expect(linking).rejects.toThrow(/Your plan includes/);
    }
    expect(plaid.banks.get(`b${limit + 1}`)?.removed).toBe(true);
    expect((await getBankFeed())?.connections).toHaveLength(limit);
  });

  it("refuses the same login twice", async () => {
    plaid.banks.set("td", td([]));
    plaid.banks.set("td2", td([]));
    await link();
    await expect(finishLink("public-td2")).rejects.toThrow(/already linked/);
    expect(plaid.banks.get("td2")?.removed).toBe(true);
    expect(plaid.banks.get("td")?.removed).toBeUndefined();
  });

  it("encrypts the token and keeps it from other users", async () => {
    plaid.banks.set("td", td([]));
    await link();
    const [c] = await rows("select id, access_token_enc from bank_connections");
    expect(c?.access_token_enc).not.toContain("access-td");
    signInAs("user_b");
    billing.features.set("user_b", ["banks_5"]);
    await expect(disconnectBank(String(c?.id))).rejects.toThrow(
      /no longer linked/,
    );
    const [b] = await rows("select id from bank_accounts");
    await expect(chooseBankTarget(String(b?.id), "new")).rejects.toThrow();
  });

  it("adds a new account once, with the bank's balance", async () => {
    await rows("delete from accounts");
    plaid.banks.set("td", td([tx("t1", "v1", 5, D, "CAFE")]));
    await link();
    const banks = await rows(
      "select id from bank_accounts where type = 'credit_card'",
    );
    await chooseBankTarget(String(banks[0]?.id), "new");
    await chooseBankTarget(String(banks[0]?.id), "new");
    await syncBanks(USER);
    expect(await selectAccounts(USER)).toMatchObject([
      { type: "credit_card", balanceCents: 20_000, lastFour: "9474" },
    ]);
    expect(await expenses()).toHaveLength(1);
  });
});

describe("keeping up", () => {
  it("shows when the bank wants a new sign-in", async () => {
    const bank = td([]);
    plaid.banks.set("td", bank);
    await link();
    Object.assign(bank, { error: "ITEM_LOGIN_REQUIRED" });
    await syncBanks(USER);
    expect((await getBankFeed())?.connections).toMatchObject([
      { status: "login_required" },
    ]);
  });

  it("runs one sync at a time", async () => {
    await takeSyncLock(USER);
    expect(await syncBanks(USER)).toBe("busy");
  });

  const runCron = () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-1234567");
    return cron(
      new Request("https://budget.test/api/cron/bank-feed", {
        headers: { authorization: "Bearer cron-secret-1234567" },
      }),
    );
  };

  const connections = () =>
    rows(
      "select status, access_token_enc is null as gone from bank_connections",
    );
  const balanceOf = async (id: string) =>
    (await selectAccounts(USER)).find((a) => a.id === id)?.balanceCents;

  it("imports nothing without the plan, keeps the bank, and catches up after", async () => {
    const bank = td([tx("t1", "v1", 5, D, "CAFE")]);
    plaid.banks.set("td", bank);
    await link();
    bank.pages.push({ added: [tx("t2", "v1", 6, day(1), "BAKERY")] });
    bank.accounts = [chequing("c1", "6597", 50), card("v1", "9474", 300)];
    billing.features.clear();
    plaid.calls.length = 0;

    expect(await syncBanks(USER)).toBe("paused");
    expect(await (await runCron()).json()).toMatchObject({
      paused: 1,
      synced: 0,
      disconnected: 0,
    });
    // Plaid isn't even asked, and the bank stays linked.
    expect(plaid.calls).toHaveLength(0);
    expect(await expenses()).toHaveLength(1);
    expect(await balanceOf(visa)).toBe(20_000);
    expect(await connections()).toEqual([{ status: "ok", gone: false }]);

    billing.features.set(USER, ["banks_1"]);
    expect(await syncBanks(USER)).toBe("done");
    expect(await expenses()).toHaveLength(2);
    expect(await balanceOf(visa)).toBe(30_000);
  });

  it("keeps importing when Clerk is down", async () => {
    const bank = td([]);
    plaid.banks.set("td", bank);
    await link();
    bank.pages.push({ added: [tx("t1", "v1", 5, D, "CAFE")] });
    billing.features.clear();
    billing.down = true;
    expect(await (await runCron()).json()).toMatchObject({ synced: 1 });
    expect(await expenses()).toHaveLength(1);
  });

  it("disconnects the banks of a deleted account", async () => {
    plaid.banks.set("td", td([]));
    await link();
    billing.deleted.add(USER);
    expect(await (await runCron()).json()).toMatchObject({ disconnected: 1 });
    expect(plaid.banks.get("td")?.removed).toBe(true);
    expect(await connections()).toEqual([
      { status: "disconnected", gone: true },
    ]);
  });

  it("pauses the newest banks after a move to a smaller plan", async () => {
    const old = { ...td([]), accounts: [chequing("c1", "6597", 1)] };
    const recent = {
      ...td([]),
      institution_id: "ins_2",
      accounts: [card("v1", "9474", 2)],
    };
    plaid.banks.set("old", old);
    plaid.banks.set("recent", recent);
    await finishLink("public-old");
    await rows(
      "update bank_connections set created_at = now() - interval '1 day'",
    );
    await finishLink("public-recent");
    // One saved for each bank but not turned into an expense yet.
    await rows("update bank_accounts set account_id = null");
    old.pages.push({ added: [tx("t1", "c1", 5, D, "CAFE")] });
    recent.pages.push({ added: [tx("t2", "v1", 6, D, "BAKERY")] });
    await syncBanks(USER);
    await rows(
      "update bank_accounts set account_id = case mask when '6597' then $1::uuid else $2::uuid end",
      [cheq, visa],
    );
    recent.pages.push({ added: [tx("t3", "v1", 7, D, "DELI")] });

    billing.features.set(USER, ["banks_1"]);
    expect(await syncBanks(USER)).toBe("done");
    expect(await expenses()).toMatchObject([{ description: "CAFE" }]);
    expect(await connections()).toHaveLength(2);
    expect(recent).not.toHaveProperty("removed");

    billing.features.set(USER, ["banks_3"]);
    await syncBanks(USER);
    expect(await expenses()).toHaveLength(3);
  });

  it("refuses the daily job without its secret", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-1234567");
    const response = await cron(new Request("https://budget.test/"));
    expect(response.status).toBe(401);
  });
});

describe("webhook", () => {
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const b64 = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");

  function signed(
    body: string,
    {
      key = keys.privateKey as KeyObject,
      iat = Date.now() / 1000,
      alg = "ES256",
      hashOf = body,
    } = {},
  ) {
    const head = b64({ alg, kid: crypto.randomUUID(), typ: "JWT" });
    const claims = b64({
      iat,
      request_body_sha256: createHash("sha256").update(hashOf).digest("hex"),
    });
    const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return new Request("https://budget.test/api/plaid/webhook", {
      method: "POST",
      body,
      headers: { "Plaid-Verification": `${head}.${claims}.${signature}` },
    });
  }

  const news = JSON.stringify({
    webhook_type: "TRANSACTIONS",
    webhook_code: "SYNC_UPDATES_AVAILABLE",
    item_id: "item-td",
  });

  beforeEach(async () => {
    plaid.key = {
      ...keys.publicKey.export({ format: "jwk" }),
      expired_at: null,
    };
    plaid.banks.set("td", td([]));
    await link();
    plaid.banks.get("td")?.pages.push({
      added: [tx("t1", "v1", 5, D, "CAFE")],
    });
  });

  it("imports what Plaid says is new", async () => {
    expect((await webhook(signed(news))).status).toBe(200);
    await Promise.all(afterTasks);
    expect(await expenses()).toHaveLength(1);
  });

  it("imports nothing when the plan has no banks", async () => {
    billing.features.clear();
    await webhook(signed(news));
    await Promise.all(afterTasks);
    expect(await expenses()).toHaveLength(0);
    expect((await getBankFeed())?.connections).toHaveLength(1);
  });

  it("refuses anything not freshly signed by Plaid", async () => {
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const bad = [
      signed(news, { key: stranger.privateKey }),
      signed(news, { iat: Date.now() / 1000 - 600 }),
      signed(news, { alg: "none" }),
      signed(news, { hashOf: "{}" }),
      new Request("https://budget.test/", { method: "POST", body: news }),
    ];
    for (const request of bad) {
      expect((await webhook(request)).status).toBe(401);
    }
    expect(afterTasks).toHaveLength(0);
  });

  it("disconnects when the user revokes access at Plaid", async () => {
    await webhook(
      signed(
        JSON.stringify({
          webhook_type: "ITEM",
          webhook_code: "USER_PERMISSION_REVOKED",
          item_id: "item-td",
        }),
      ),
    );
    await Promise.all(afterTasks);
    expect((await getBankFeed())?.connections).toEqual([]);
  });
});
