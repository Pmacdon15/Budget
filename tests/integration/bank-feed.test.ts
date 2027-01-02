import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
import { insertAccount, selectAccounts } from "@/db/accounts";
import { takeSyncLock } from "@/db/bank-feed";
import { insertExpense, updateExpenseRow } from "@/db/expenses";
import { insertFixedItem } from "@/db/fixed-items";
import { insertPendingExpense } from "@/db/pending-expenses";
import { deleteExpenseKeepingUndo, restoreExpense } from "@/db/undo";
import { addExpense, listExpenses } from "@/mcp/tools";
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

  it("sends deposits to Review and skips refunds", async () => {
    plaid.banks.set(
      "td",
      td([
        tx("t1", "c1", -1500, D, "ACME PAYROLL"),
        tx("t2", "v1", -20, D, "AMAZON REFUND"),
      ]),
    );
    await link();
    expect(
      await rows("select label, amount_cents from pending_income"),
    ).toEqual([{ label: "ACME PAYROLL", amount_cents: 150_000 }]);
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

  it("disconnects daily who stopped paying, but not when Clerk is down", async () => {
    plaid.banks.set("td", td([tx("t1", "v1", 5, D, "CAFE")]));
    await link();
    billing.features.clear();
    billing.down = true;
    expect(await (await runCron()).json()).toMatchObject({ disconnected: 0 });
    expect(plaid.banks.get("td")?.removed).toBeUndefined();

    billing.down = false;
    expect(await (await runCron()).json()).toMatchObject({ disconnected: 1 });
    expect(plaid.banks.get("td")?.removed).toBe(true);
    expect(await expenses()).toHaveLength(1);
    expect(
      await rows("select status, access_token_enc from bank_connections"),
    ).toEqual([{ status: "disconnected", access_token_enc: null }]);
  });

  it("keeps the oldest banks after a move to a smaller plan", async () => {
    for (const i of [1, 2, 3]) {
      plaid.banks.set(`b${i}`, {
        ...td([]),
        institution_id: `ins_${i}`,
        accounts: [chequing(`a${i}`, null, 1)],
      });
      await finishLink(`public-b${i}`);
      await rows(
        "update bank_connections set created_at = now() - $1::int * interval '1 day' where item_id = $2",
        [10 - i, `item-b${i}`],
      );
    }
    billing.features.set(USER, ["banks_1"]);
    expect(await (await runCron()).json()).toMatchObject({
      disconnected: 2,
      synced: 1,
    });
    expect([1, 2, 3].map((i) => plaid.banks.get(`b${i}`)?.removed)).toEqual([
      undefined,
      true,
      true,
    ]);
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
