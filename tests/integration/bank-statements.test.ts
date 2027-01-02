import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/bank-statements/[id]/route";
import {
  finishLink,
  finishReconnect,
  getBankFeed,
  getBankStatement,
  startLink,
} from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { insertAccount, insertStatement } from "@/db/accounts";
import { billing, signInAs } from "../helpers/auth";
import { card, chequing, plaid, tx, usePlaid } from "../helpers/fake-plaid";
import { rows } from "../helpers/test-db";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}));

const USER = "user_a";
let visa: string;

const account = (type: "chequing" | "credit_card", lastFour: string) =>
  insertAccount(USER, {
    type,
    name: type,
    institution: "TD",
    lastFour,
    balanceCents: 0,
    creditLimitCents: null,
    availableCreditCents: null,
    statementBalanceCents: null,
    paymentDueDate: null,
    minimumPaymentCents: null,
    balanceSource: "manual",
  });

const latest = {
  account_id: "v1",
  last_statement_balance: 180.5,
  last_statement_issue_date: "2026-11-20",
  minimum_payment_amount: 10,
  next_payment_due_date: "2026-12-11",
};

const addBank = (cards?: Record<string, unknown>[] | string) =>
  plaid.banks.set("td", {
    institution_id: "ins_td",
    institution_name: "TD",
    updatedAt: new Date().toISOString(),
    accounts: [chequing("c1", "6597", 1000), card("v1", "9474", 200)],
    cards,
    pages: [
      {
        added: [
          tx("t1", "c1", 30, "2026-09-15", "HYDRO"),
          tx("t2", "c1", -500, "2026-10-05", "ACME PAYROLL"),
          tx("t3", "c1", 100, "2026-10-31", "GROCER"),
          tx("t4", "c1", 40, "2026-11-01", "GROCER"),
          tx("t5", "v1", 50, "2026-10-10", "CAFE"),
          tx("t6", "v1", 20, "2026-11-10", "CAFE"),
        ],
      },
    ],
  });

const link = async () => syncBanks(await finishLink("public-td"));
const statements = () =>
  rows(
    `select account_id, to_char(closing_date, 'YYYY-MM-DD') as closing,
            balance_cents::int as balance, minimum_payment_cents::int as minimum
     from account_statements`,
  );
const access = async () => (await getBankFeed())?.connections[0]?.statements;
const bankAccount = async (plaidId: string) =>
  String(
    (
      await rows(
        `select id from bank_accounts where plaid_account_id = '${plaidId}'`,
      )
    )[0]?.id,
  );

beforeEach(async () => {
  usePlaid();
  billing.features.set(USER, ["banks_5"]);
  await account("chequing", "6597");
  visa = await account("credit_card", "9474");
});

describe("card statements from the bank", () => {
  it("records the latest one once, with its due date", async () => {
    addBank([latest]);
    await link();
    await syncBanks(USER);
    expect(await statements()).toEqual([
      {
        account_id: visa,
        closing: "2026-11-20",
        balance: 18_050,
        minimum: 1000,
      },
    ]);
    const [row] = await rows(
      `select to_char(payment_due_date, 'YYYY-MM-DD') as due from accounts where id = '${visa}'`,
    );
    expect(row?.due).toBe("2026-12-11");
    expect(await access()).toBe("ok");
  });

  it("leaves one an email already recorded a day apart", async () => {
    await insertStatement(USER, {
      accountId: visa,
      closingDate: "2026-11-21",
      balanceCents: 18_050,
      minimumPaymentCents: null,
      paymentDueDate: null,
      creditLimitCents: null,
      availableCreditCents: null,
      pdfPathname: null,
      source: null,
      client: null,
    });
    addBank([latest]);
    await link();
    expect(await statements()).toHaveLength(1);
  });

  it("waits for permission, then gets them once it's given", async () => {
    addBank("ADDITIONAL_CONSENT_REQUIRED");
    await link();
    expect(await access()).toBe("consent");
    // The transactions came in all the same.
    expect(await rows("select * from bank_transactions")).toHaveLength(6);
    await syncBanks(USER);
    expect(plaid.called("/liabilities/get")).toHaveLength(1);

    const bank = plaid.banks.get("td");
    if (bank) bank.cards = [latest];
    const id = String((await getBankFeed())?.connections[0]?.id);
    await startLink(id);
    expect(plaid.called("/link/token/create").at(-1)?.body).toMatchObject({
      additional_consented_products: ["liabilities"],
    });
    await syncBanks(await finishReconnect(id));
    expect(await statements()).toHaveLength(1);
  });

  it("stops asking a bank that doesn't share them", async () => {
    addBank("PRODUCTS_NOT_SUPPORTED");
    await link();
    await syncBanks(USER);
    expect(await access()).toBe("unavailable");
    expect(plaid.called("/liabilities/get")).toHaveLength(1);
  });

  it("never asks for a bank with no card, as asking costs money", async () => {
    addBank([latest]);
    plaid.banks.get("td")?.accounts.pop();
    await link();
    expect(plaid.called("/liabilities/get")).toHaveLength(0);
  });

  it("can still link banks when Plaid hasn't allowed it", async () => {
    plaid.noLiabilities = true;
    expect(await startLink(null)).toBe("link-1");
  });
});

describe("a bank that isn't answering", () => {
  it("is said so, and isn't asked for statements until it answers", async () => {
    addBank([latest]);
    const bank = plaid.banks.get("td");
    if (!bank) throw new Error("no bank");
    const pages = bank.pages;
    Object.assign(bank, {
      updatedAt: null,
      failedAt: new Date().toISOString(),
      notReady: true,
      pages: [],
    });
    await link();
    expect((await getBankFeed())?.connections[0]).toMatchObject({
      status: "ok",
      notResponding: true,
      historyComplete: false,
    });
    expect(plaid.called("/liabilities/get")).toHaveLength(0);

    Object.assign(bank, {
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      notReady: false,
      pages,
    });
    await syncBanks(USER);
    expect((await getBankFeed())?.connections[0]).toMatchObject({
      notResponding: false,
      historyComplete: true,
    });
    expect(await statements()).toHaveLength(1);
  });
});

describe("monthly statements", () => {
  beforeEach(async () => {
    addBank([]);
    await link();
  });

  it("works the balances back from today's", async () => {
    expect(
      await getBankStatement(await bankAccount("c1"), "2026-10"),
    ).toMatchObject({
      openingCents: 64_000,
      closingCents: 104_000,
      outCents: 10_000,
      inCents: 50_000,
      startsOn: null,
      transactions: [{ name: "ACME PAYROLL" }, { name: "GROCER" }],
    });
    // On a card, spending raises what's owed.
    expect(
      await getBankStatement(await bankAccount("v1"), "2026-10"),
    ).toMatchObject({
      openingCents: 13_000,
      closingCents: 18_000,
      startsOn: "2026-10-10",
    });
  });

  it("downloads as a PDF, to its owner only", async () => {
    const id = await bankAccount("c1");
    const get = (month: string) =>
      GET(new Request(`https://budget.test/x?month=${month}`), {
        params: Promise.resolve({ id }),
      });
    const response = await get("2026-10");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");

    expect((await get("2026-08")).status).toBe(404); // before its history
    expect((await get("2999-01")).status).toBe(404); // not over yet
    expect((await get("nope")).status).toBe(404);
    signInAs("user_b");
    expect((await get("2026-10")).status).toBe(404);
  });
});
