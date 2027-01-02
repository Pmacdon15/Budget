import "server-only";
import { z } from "zod";
import { HISTORY_DAYS } from "@/lib/bank-feed";

/*
 * The few Plaid endpoints Budget calls (https://plaid.com/docs/api/). It uses
 * the Transactions product, and Liabilities for banks with a credit card: a
 * second monthly charge per bank, from the first /liabilities/get. The free endpoints /accounts/get and
 * /item/get give balances and their time, so the per-call Balance product and
 * the Transactions Refresh add-on are never charged.
 */

const HOSTS = {
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com",
} as const;

export type PlaidEnvironment = keyof typeof HOSTS;

export function plaidEnvironment(): PlaidEnvironment {
  return process.env.PLAID_ENV === "production" ? "production" : "sandbox";
}

/** Whether this deployment can link banks. Without it the feature is hidden. */
export function isPlaidConfigured(): boolean {
  return Boolean(
    process.env.PLAID_CLIENT_ID &&
      process.env.PLAID_SECRET &&
      process.env.BANK_TOKEN_KEY,
  );
}

/** Plaid refused. `code` is its error_code, such as ITEM_LOGIN_REQUIRED. */
export class PlaidError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    path: string,
  ) {
    // Never the response body: it can repeat parts of the request.
    super(`Plaid ${path} failed: ${code} (${status})`);
    this.name = "PlaidError";
  }
}

async function call<T>(
  path: string,
  body: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await fetch(`${HOSTS[plaidEnvironment()]}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID ?? "",
      "PLAID-SECRET": process.env.PLAID_SECRET ?? "",
      "Plaid-Version": "2020-09-14",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = z.object({ error_code: z.string() }).safeParse(json);
    throw new PlaidError(
      code.success ? code.data.error_code : "UNKNOWN",
      response.status,
      path,
    );
  }
  return schema.parse(json);
}

const accountSchema = z.object({
  account_id: z.string(),
  name: z.string(),
  official_name: z.string().nullish(),
  mask: z.string().nullish(),
  type: z.string(),
  subtype: z.string().nullish(),
  balances: z.object({
    current: z.number().nullish(),
    available: z.number().nullish(),
    limit: z.number().nullish(),
    iso_currency_code: z.string().nullish(),
  }),
});
export type PlaidAccount = z.infer<typeof accountSchema>;

const transactionSchema = z.object({
  transaction_id: z.string(),
  account_id: z.string(),
  amount: z.number(),
  date: z.string(),
  authorized_date: z.string().nullish(),
  name: z.string(),
  merchant_name: z.string().nullish(),
  pending: z.boolean(),
  personal_finance_category: z.object({ detailed: z.string() }).nullish(),
});
export type PlaidTransaction = z.infer<typeof transactionSchema>;

/** A token the browser opens Plaid's window with. `accessToken`: sign in again. */
export async function createLinkToken(options: {
  userId: string;
  webhookUrl: string | null;
  accessToken?: string;
}): Promise<string> {
  const create = (consent: object) =>
    call(
      "/link/token/create",
      {
        ...consent,
        client_name: "Budget",
        language: "en",
        country_codes: ["CA"],
        user: { client_user_id: options.userId },
        ...(options.webhookUrl ? { webhook: options.webhookUrl } : {}),
        ...(options.accessToken
          ? { access_token: options.accessToken }
          : {
              products: ["transactions"],
              transactions: { days_requested: HISTORY_DAYS },
            }),
      },
      z.object({ link_token: z.string() }),
    );
  try {
    // Asked for up front, and charged only once it's used.
    const r = await create({ additional_consented_products: ["liabilities"] });
    return r.link_token;
  } catch (error) {
    // A Plaid plan without Liabilities must still be able to link banks.
    if (!(error instanceof PlaidError && error.code === "INVALID_PRODUCT")) {
      throw error;
    }
    return (await create({})).link_token;
  }
}

const cardStatementSchema = z.object({
  account_id: z.string().nullish(),
  last_statement_balance: z.number().nullish(),
  last_statement_issue_date: z.string().nullish(),
  minimum_payment_amount: z.number().nullish(),
  next_payment_due_date: z.string().nullish(),
});

/** Each credit card's latest statement. */
export async function getCardStatements(accessToken: string) {
  const r = await call(
    "/liabilities/get",
    { access_token: accessToken },
    z.object({
      liabilities: z.object({ credit: z.array(cardStatementSchema).nullish() }),
    }),
  );
  return r.liabilities.credit ?? [];
}

export async function exchangePublicToken(publicToken: string) {
  const r = await call(
    "/item/public_token/exchange",
    { public_token: publicToken },
    z.object({ access_token: z.string(), item_id: z.string() }),
  );
  return { accessToken: r.access_token, itemId: r.item_id };
}

export async function getAccounts(
  accessToken: string,
): Promise<PlaidAccount[]> {
  const r = await call(
    "/accounts/get",
    { access_token: accessToken },
    z.object({ accounts: z.array(accountSchema) }),
  );
  return r.accounts;
}

/** The bank's id and name, and when Plaid last heard from it, or failed to. */
export async function getItem(accessToken: string) {
  const r = await call(
    "/item/get",
    { access_token: accessToken },
    z.object({
      item: z.object({
        institution_id: z.string().nullish(),
        institution_name: z.string().nullish(),
      }),
      status: z
        .object({
          transactions: z
            .object({
              last_successful_update: z.string().nullish(),
              last_failed_update: z.string().nullish(),
            })
            .nullish(),
        })
        .nullish(),
    }),
  );
  const updatedAt = r.status?.transactions?.last_successful_update ?? null;
  const failedAt = r.status?.transactions?.last_failed_update ?? null;
  return {
    institutionId: r.item.institution_id ?? null,
    institutionName: r.item.institution_name ?? null,
    updatedAt,
    notResponding:
      failedAt !== null &&
      (updatedAt === null || Date.parse(failedAt) > Date.parse(updatedAt)),
  };
}

/** Ends the connection at Plaid, which also ends its monthly charge. */
export async function removeItem(accessToken: string): Promise<void> {
  try {
    await call("/item/remove", { access_token: accessToken }, z.unknown());
  } catch (error) {
    // Already gone, e.g. the user removed it at my.plaid.com.
    if (error instanceof PlaidError && GONE_CODES.has(error.code)) return;
    throw error;
  }
}

/** Errors meaning the connection no longer exists at Plaid. */
export const GONE_CODES = new Set([
  "ITEM_NOT_FOUND",
  "USER_PERMISSION_REVOKED",
  "USER_ACCOUNT_REVOKED",
]);

export async function setWebhook(accessToken: string, url: string) {
  await call(
    "/item/webhook/update",
    { access_token: accessToken, webhook: url },
    z.unknown(),
  );
}

const syncSchema = z.object({
  added: z.array(transactionSchema),
  modified: z.array(transactionSchema),
  removed: z.array(z.object({ transaction_id: z.string() })),
  next_cursor: z.string(),
  has_more: z.boolean(),
  transactions_update_status: z.string().nullish(),
});

/** Times to start over when the data changes while it's being read. */
const SYNC_ATTEMPTS = 3;

/**
 * Everything that changed since `cursor`. Plaid requires starting over from
 * the same cursor when its data changes mid-read, so nothing is returned
 * until every page was read.
 */
export async function syncTransactions(
  accessToken: string,
  cursor: string | null,
) {
  for (let attempt = 1; ; attempt++) {
    const changed = new Map<string, PlaidTransaction>();
    const removed = new Set<string>();
    let next = cursor;
    try {
      for (;;) {
        const page = await call(
          "/transactions/sync",
          {
            access_token: accessToken,
            count: 500,
            ...(next ? { cursor: next } : {}),
          },
          syncSchema,
        );
        for (const t of [...page.added, ...page.modified]) {
          changed.set(t.transaction_id, t);
          removed.delete(t.transaction_id);
        }
        for (const t of page.removed) {
          changed.delete(t.transaction_id);
          removed.add(t.transaction_id);
        }
        // An empty cursor means the bank's data isn't ready yet.
        next = page.next_cursor || next;
        if (!page.has_more) {
          return {
            changed: [...changed.values()],
            removed: [...removed],
            cursor: next,
            historyComplete:
              page.transactions_update_status === "HISTORICAL_UPDATE_COMPLETE",
          };
        }
      }
    } catch (error) {
      const restart =
        error instanceof PlaidError &&
        error.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION";
      if (!restart || attempt >= SYNC_ATTEMPTS) throw error;
    }
  }
}

export async function getWebhookKey(keyId: string) {
  const r = await call(
    "/webhook_verification_key/get",
    { key_id: keyId },
    z.object({
      key: z.object({
        kty: z.literal("EC"),
        crv: z.literal("P-256"),
        x: z.string(),
        y: z.string(),
        expired_at: z.number().nullish(),
      }),
    }),
  );
  return r.key;
}
