import { vi } from "vitest";

/** A stand-in for Plaid's API: each bank login and what it answers. */

export type FakeAccount = {
  account_id: string;
  name: string;
  mask: string | null;
  type: string;
  subtype: string;
  balances: {
    current: number | null;
    available: number | null;
    limit: number | null;
    iso_currency_code: string;
  };
};

export type FakeTransaction = {
  transaction_id: string;
  account_id: string;
  amount: number;
  date: string;
  name: string;
  merchant_name?: string | null;
  pending: boolean;
  personal_finance_category?: { detailed: string } | null;
};

type Bank = {
  institution_id: string;
  institution_name: string;
  updatedAt: string | null;
  /** When Plaid last failed to reach the bank. */
  failedAt?: string;
  /** The bank hasn't sent its history yet. */
  notReady?: boolean;
  accounts: FakeAccount[];
  /** Each /transactions/sync page after the cursor "n". */
  pages: {
    added: FakeTransaction[];
    modified?: FakeTransaction[];
    removed?: { transaction_id: string }[];
  }[];
  error?: string;
  /** What /liabilities/get answers: card statements, or an error code. */
  cards?: Record<string, unknown>[] | string;
  removed?: boolean;
};

export const plaid = {
  banks: new Map<string, Bank>(),
  calls: [] as { path: string; body: Record<string, unknown> }[],
  key: null as Record<string, unknown> | null,
  /** Plaid hasn't given this client the Liabilities product. */
  noLiabilities: false,
  reset() {
    plaid.banks.clear();
    plaid.calls = [];
    plaid.key = null;
    plaid.noLiabilities = false;
  },
  called: (path: string) => plaid.calls.filter((c) => c.path === path),
};

const ok = (body: unknown) => Response.json(body);
const fail = (code: string) =>
  Response.json({ error_code: code }, { status: 400 });

/** `public-X` exchanges for `access-X`, which is bank X. */
function answer(path: string, body: Record<string, unknown>): Response {
  if (path === "/link/token/create") {
    return plaid.noLiabilities && body.additional_consented_products
      ? fail("INVALID_PRODUCT")
      : ok({ link_token: "link-1" });
  }
  if (path === "/webhook_verification_key/get") return ok({ key: plaid.key });
  if (path === "/item/public_token/exchange") {
    const name = String(body.public_token).replace("public-", "");
    return ok({ access_token: `access-${name}`, item_id: `item-${name}` });
  }
  const bank = plaid.banks.get(
    String(body.access_token).replace("access-", ""),
  );
  if (!bank || bank.removed) return fail("ITEM_NOT_FOUND");
  if (path === "/item/remove") {
    bank.removed = true;
    return ok({});
  }
  if (bank.error) return fail(bank.error);
  if (path === "/item/get") {
    return ok({
      item: {
        institution_id: bank.institution_id,
        institution_name: bank.institution_name,
      },
      status: {
        transactions: {
          last_successful_update: bank.updatedAt,
          last_failed_update: bank.failedAt ?? null,
        },
      },
    });
  }
  if (path === "/accounts/get") return ok({ accounts: bank.accounts });
  if (path === "/liabilities/get") {
    return typeof bank.cards === "string"
      ? fail(bank.cards)
      : ok({ liabilities: { credit: bank.cards ?? [] } });
  }
  if (path === "/item/webhook/update") return ok({});
  if (path === "/transactions/sync") {
    const at = Number(body.cursor ?? 0);
    const page = bank.pages[at];
    return ok({
      added: page?.added ?? [],
      modified: page?.modified ?? [],
      removed: page?.removed ?? [],
      next_cursor: String(Math.min(at + 1, bank.pages.length)),
      has_more: at + 1 < bank.pages.length,
      transactions_update_status: bank.notReady
        ? "NOT_READY"
        : "HISTORICAL_UPDATE_COMPLETE",
    });
  }
  throw new Error(`Unexpected Plaid call: ${path}`);
}

export function usePlaid() {
  plaid.reset();
  vi.stubEnv("PLAID_CLIENT_ID", "client");
  vi.stubEnv("PLAID_SECRET", "secret");
  vi.stubEnv("PLAID_ENV", "sandbox");
  vi.stubEnv("BANK_TOKEN_KEY", "ab".repeat(32));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.host !== "sandbox.plaid.com") throw new Error(`Blocked: ${url}`);
    const body = JSON.parse(String(init?.body));
    plaid.calls.push({ path: url.pathname, body });
    return answer(url.pathname, body);
  });
}

export const chequing = (
  id: string,
  mask: string | null,
  current: number,
): FakeAccount => ({
  account_id: id,
  name: "Everyday Chequing",
  mask,
  type: "depository",
  subtype: "checking",
  balances: {
    current,
    available: current,
    limit: null,
    iso_currency_code: "CAD",
  },
});

export const card = (
  id: string,
  mask: string | null,
  current: number,
): FakeAccount => ({
  account_id: id,
  name: "Visa",
  mask,
  type: "credit",
  subtype: "credit card",
  balances: {
    current,
    available: 5000 - current,
    limit: 5000,
    iso_currency_code: "CAD",
  },
});

export const tx = (
  id: string,
  account: string,
  amount: number,
  date: string,
  name: string,
  more: Partial<FakeTransaction> = {},
): FakeTransaction => ({
  transaction_id: id,
  account_id: account,
  amount,
  date,
  name,
  pending: false,
  ...more,
});
