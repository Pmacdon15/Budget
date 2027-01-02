import { describe, expect, it, vi } from "vitest";
import {
  categoryFromPlaid,
  type FeedContext,
  type FeedTransaction,
  planImport,
} from "@/lib/bank-feed";
import { decryptToken, encryptToken } from "@/lib/bank-token";

const tx = (more: Partial<FeedTransaction>): FeedTransaction => ({
  id: "t",
  accountId: "chequing",
  accountType: "chequing",
  date: "2026-10-10",
  amountCents: 5000,
  name: "CORNER SHOP",
  merchant: null,
  plaidCategory: null,
  ...more,
});
const context = (more: Partial<FeedContext> = {}): FeedContext => ({
  primaryAccountId: "chequing",
  expenses: [],
  pendingExpenses: [],
  transfers: [],
  income: [],
  bills: [],
  paidBills: new Set(),
  memory: {},
  ...more,
});
const known = (id: string, more = {}) => ({
  ids: [id],
  accountId: null,
  date: "2026-10-09",
  amountCents: 5000,
  description: "Groceries",
  merchant: null,
  ...more,
});

describe("planImport", () => {
  it("doesn't pair a purchase with a deposit of the same amount", () => {
    const kinds = planImport(
      [
        tx({ id: "a" }),
        tx({
          id: "b",
          accountId: "other",
          amountCents: -5000,
          name: "INTERAC E-TRANSFER",
        }),
      ],
      context(),
    ).map((a) => a.kind);
    expect(kinds).toEqual(["expense", "income"]);
  });

  it("doesn't guess between two unnamed matches, or reach past five days", () => {
    const two = planImport(
      [tx({})],
      context({ expenses: [known("1"), known("2")] }),
    );
    expect(two[0]?.kind).toBe("expense");
    const old = planImport(
      [tx({})],
      context({
        expenses: [
          known("1", { date: "2026-10-04", description: "Corner shop" }),
        ],
      }),
    );
    expect(old[0]?.kind).toBe("expense");
  });

  it("uses one saved expense for one charge only", () => {
    const kinds = planImport(
      [tx({ id: "a" }), tx({ id: "b" })],
      context({ expenses: [known("1", { description: "Corner shop" })] }),
    ).map((a) => a.kind);
    expect(kinds).toEqual(["match_expense", "expense"]);
  });

  it("doesn't carry a category from one e-Transfer to the next", () => {
    const [action] = planImport(
      [tx({ name: "INTERAC E-TRANSFER" })],
      context({ memory: { "interac e transfer": "Housing" } }),
    );
    expect(action).toMatchObject({ category: "Other", guessed: true });
  });
});

describe("categoryFromPlaid", () => {
  it.each([
    ["LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT", "Student Loan"],
    ["LOAN_PAYMENTS_CAR_PAYMENT", "Loan"],
    ["LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT", "Loan"],
    ["LOAN_PAYMENTS_OTHER_PAYMENT", "Loan"],
    ["LOAN_PAYMENTS_MORTGAGE_PAYMENT", "Housing"],
    ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "Debt"],
    ["LOAN_PAYMENTS_LINE_OF_CREDIT_PAYMENT", "Debt"],
    ["BANK_FEES_OVERDRAFT_FEES", "Debt"],
    [null, "Other"],
  ])("files %s under %s", (code, category) => {
    expect(categoryFromPlaid(code)).toBe(category);
  });
});

describe("bank tokens", () => {
  it("only open with the same key, on the same login, untouched", () => {
    vi.stubEnv("BANK_TOKEN_KEY", "ab".repeat(32));
    const stored = encryptToken("access-1", "item-1");
    expect(decryptToken(stored, "item-1")).toBe("access-1");
    expect(() => decryptToken(stored, "item-2")).toThrow();
    vi.stubEnv("BANK_TOKEN_KEY", "cd".repeat(32));
    expect(() => decryptToken(stored, "item-1")).toThrow();
    vi.stubEnv("BANK_TOKEN_KEY", "short");
    expect(() => encryptToken("x", "y")).toThrow(/32 bytes/);
  });
});
