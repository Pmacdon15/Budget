import "server-only";
import { revalidateTag } from "next/cache";
import { bankLimitOf } from "@/dal/bank-feed-access";
import { recurringMatchFor, saveAsTakeHome } from "@/dal/pending-income";
import {
  applyStatementDetails,
  insertStatement,
  selectAccounts,
  selectStatements,
  setAccountBalanceIfNewer,
} from "@/db/accounts";
import {
  type ConnectionRow,
  insertBankPending,
  insertBankPendingIncome,
  linkExpenses,
  linkIncome,
  linkPendingExpense,
  markAdded,
  markDepositAdded,
  markDisconnected,
  markSeenBefore,
  releaseSyncLock,
  saveBankTransfer,
  saveSync,
  selectBankAccounts,
  selectLiveConnections,
  selectPayerChoices,
  selectUnhandled,
  selectUnlinked,
  selectWaitingDeposits,
  setConnectionStatus,
  setConnectionWebhook,
  setCreditDetails,
  setOutcome,
  setStatementAccess,
  takeSyncLock,
  upsertBankAccounts,
} from "@/db/bank-feed";
import { userDataTag } from "@/db/cache-tags";
import { selectRecentMerchantChoices } from "@/db/merchant-memory";
import { approvePendingExpense } from "@/db/pending-expenses";
import { selectPendingIncomeList } from "@/db/pending-income";
import {
  bankAccountType,
  buildPayerMemory,
  daysBetween,
  type FeedAction,
  isKnownIncome,
  MATCH_WINDOW_DAYS,
  planImport,
  transactionLabel,
} from "@/lib/bank-feed";
import { decryptToken } from "@/lib/bank-token";
import {
  buildMerchantMemory,
  MERCHANT_MEMORY_LIMIT,
  merchantKey,
} from "@/lib/merchant-memory";
import {
  GONE_CODES,
  getAccounts,
  getCardStatements,
  getItem,
  type PlaidAccount,
  PlaidError,
  plaidEnvironment,
  setWebhook,
  syncTransactions,
} from "@/lib/plaid/client";
import { siteOrigin } from "@/lib/site";

/*
 * Bringing a user's linked banks up to date. Runs without a session: from
 * Plaid's webhook, the daily job, and after the user links or syncs a bank.
 * Callers have already settled whose banks these are.
 *
 * Each step can be cut off and picked up by the next sync. First everything
 * the bank reported is saved with how far it was read, then each transaction
 * nothing was done with yet is turned into an entry (src/lib/bank-feed.ts
 * decides which).
 */

/** Stops starting new work here, well inside a function's 300 seconds. */
const TIME_BUDGET_MS = 200_000;

/** Entries written at once. */
const WRITE_BATCH = 8;

/** Where Plaid reports new transactions. Only production can be reached. */
export function webhookUrl(): string | null {
  return process.env.VERCEL_ENV === "production"
    ? `${siteOrigin()}/api/plaid/webhook`
    : null;
}

const toCents = (amount: number | null | undefined) =>
  amount == null ? null : Math.round(amount * 100);

export const accountValues = (a: PlaidAccount) => ({
  plaidAccountId: a.account_id,
  name: a.official_name ?? a.name,
  mask: a.mask ?? null,
  type: bankAccountType(a.type, a.subtype),
  currency: a.balances.iso_currency_code ?? null,
  balanceCents: toCents(a.balances.current),
  availableCents: toCents(a.balances.available),
  limitCents: toCents(a.balances.limit),
});

/**
 * Syncs the banks the user's plan covers. "busy" when another sync is running,
 * which may have read the bank before whatever this one was called for.
 *
 * The plan is checked here so nothing can sync around it. Banks it doesn't
 * cover are paused: still linked, but no expenses or balances come in. They
 * carry on from where they stopped once a plan covers them again. "paused"
 * when that's all of them. When Clerk can't answer, everything syncs: an
 * outage shouldn't stop what was paid for.
 */
export async function syncBanks(
  userId: string,
): Promise<"done" | "busy" | "paused"> {
  const limit = await bankLimitOf(userId);
  if (limit === 0 || limit === "deleted") return "paused";
  const deadline = Date.now() + TIME_BUDGET_MS;
  const lock = await takeSyncLock(userId);
  if (!lock) return "busy";
  try {
    const connections = await selectLiveConnections(plaidEnvironment(), {
      userId,
    });
    const paused = new Set(
      limit === "unknown"
        ? []
        : connections
            .toSorted(
              (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
            )
            .slice(limit)
            .map((c) => c.id),
    );
    const ready: ConnectionRow[] = [];
    for (const connection of connections) {
      if (Date.now() > deadline) break;
      if (paused.has(connection.id)) continue;
      if (await syncConnection(connection)) ready.push(connection);
    }
    await importNew(userId, deadline, paused);
    await addKnownIncome(userId, deadline);
    // Last: a bank can take a minute to answer, or not answer at all.
    for (const connection of ready) {
      if (Date.now() > deadline) break;
      await recordCardStatements(connection);
    }
  } finally {
    await releaseSyncLock(userId, lock);
    revalidateTag(userDataTag(userId), { expire: 0 });
  }
  return "done";
}

/**
 * Saves what one bank reports. A failure is shown on that bank only. True when
 * the bank is answering and has sent its history.
 */
async function syncConnection(connection: ConnectionRow): Promise<boolean> {
  try {
    const token = decryptToken(connection.tokenEnc, connection.itemId);
    // Its time first: whatever arrives while reading is then newer than it.
    const item = await getItem(token);
    const bankUpdatedAt = item.updatedAt ?? new Date().toISOString();
    const accounts = (await getAccounts(token)).map(accountValues);
    const sync = await syncTransactions(token, connection.cursor);

    await upsertBankAccounts(connection.userId, connection.id, accounts);
    await saveSync(connection, {
      changed: sync.changed.map((t) => ({
        plaidTransactionId: t.transaction_id,
        plaidAccountId: t.account_id,
        // The day it was bought, when the bank says: it's what receipts show.
        postedOn: t.authorized_date ?? t.date,
        name: t.name,
        merchant: t.merchant_name ?? null,
        amountCents: Math.round(t.amount * 100),
        category: t.personal_finance_category?.detailed ?? null,
        pending: t.pending,
      })),
      removed: sync.removed,
      cursor: sync.cursor,
      historyComplete: sync.historyComplete,
      bankUpdatedAt,
      notResponding: item.notResponding,
    });
    if (item.notResponding) {
      console.warn(`Plaid can't reach ${connection.institutionName} right now`);
    }
    await applyBalances(connection, bankUpdatedAt);

    const url = webhookUrl();
    if (url && url !== connection.webhookUrl) {
      await setWebhook(token, url);
      await setConnectionWebhook(connection.id, url);
    }
    return sync.historyComplete && !item.notResponding;
  } catch (error) {
    const code = error instanceof PlaidError ? error.code : "SYNC_FAILED";
    if (code === "PRODUCT_NOT_READY") return false;
    if (GONE_CODES.has(code)) {
      await markDisconnected(connection.id);
      return false;
    }
    if (code !== "ITEM_LOGIN_REQUIRED") {
      console.error(`syncing bank connection ${connection.id} failed`, error);
    }
    await setConnectionStatus(
      connection.id,
      code === "ITEM_LOGIN_REQUIRED" ? "login_required" : "error",
      code,
    );
    return false;
  }
}

/** Sets each matched account to the bank's own balance. */
async function applyBalances(connection: ConnectionRow, at: string) {
  const accounts = await selectBankAccounts(connection.userId);
  for (const a of accounts) {
    if (a.connectionId !== connection.id || !a.accountId || a.ignored) continue;
    if (a.balanceCents === null) continue;
    await setAccountBalanceIfNewer(
      connection.userId,
      a.accountId,
      a.balanceCents,
      { kind: "instant", at },
      connection.institutionName,
    );
    await setCreditDetails(
      connection.userId,
      a.accountId,
      a.limitCents,
      a.availableCents,
    );
  }
}

/** Plaid's answers that won't change until the user or the bank does. */
const STATEMENT_ACCESS: Record<string, "consent" | "unavailable"> = {
  ADDITIONAL_CONSENT_REQUIRED: "consent",
  PRODUCTS_NOT_SUPPORTED: "unavailable",
  NO_LIABILITY_ACCOUNTS: "unavailable",
  INVALID_PRODUCT: "unavailable",
};

/** An email and the bank can date the same statement a day or two apart. */
const SAME_STATEMENT_DAYS = 3;

/**
 * Records each credit card's latest statement: balance, due date and minimum
 * payment. Never fails the sync, as the transactions matter more.
 */
async function recordCardStatements(connection: ConnectionRow) {
  const { userId } = connection;
  if (connection.statements === "consent") return;
  if (connection.statements === "unavailable") return;
  const cards = (await selectBankAccounts(userId)).filter(
    (b) =>
      b.connectionId === connection.id &&
      b.type === "credit_card" &&
      b.accountId !== null &&
      !b.ignored,
  );
  // Asking starts a monthly charge, so never for a bank without a card.
  if (cards.length === 0) return;
  try {
    const [latest, recorded] = await Promise.all([
      getCardStatements(decryptToken(connection.tokenEnc, connection.itemId)),
      selectStatements(userId),
    ]);
    for (const s of latest) {
      const card = cards.find((c) => c.plaidAccountId === s.account_id);
      const balanceCents = toCents(s.last_statement_balance);
      const closingDate = s.last_statement_issue_date;
      if (!card?.accountId || balanceCents === null || !closingDate) continue;
      const known = recorded.some(
        (r) =>
          r.accountId === card.accountId &&
          Math.abs(daysBetween(r.closingDate, closingDate)) <=
            SAME_STATEMENT_DAYS,
      );
      if (known) continue;
      const values = {
        accountId: card.accountId,
        closingDate,
        balanceCents,
        minimumPaymentCents: toCents(s.minimum_payment_amount),
        paymentDueDate: s.next_payment_due_date ?? null,
        creditLimitCents: null,
        availableCreditCents: null,
        pdfPathname: null,
        source: connection.institutionName,
        client: "Bank feed",
      };
      await insertStatement(userId, values);
      await applyStatementDetails(userId, values);
    }
    await setStatementAccess(connection.id, "ok");
  } catch (error) {
    const code = error instanceof PlaidError ? error.code : "";
    const access = STATEMENT_ACCESS[code];
    if (access) await setStatementAccess(connection.id, access);
    else if (code !== "PRODUCT_NOT_READY") {
      console.error(`reading card statements failed`, error);
    }
  }
}

const dayBefore = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

/** Turns saved transactions nothing was done with yet into entries. */
async function importNew(
  userId: string,
  deadline: number,
  paused: ReadonlySet<string>,
): Promise<void> {
  await markSeenBefore(userId);
  const banks = await selectBankAccounts(userId);
  // Saved before its bank was paused: it waits with the bank.
  const pausedAccounts = new Set(
    banks.filter((b) => paused.has(b.connectionId)).map((b) => b.accountId),
  );
  const transactions = (await selectUnhandled(userId)).filter(
    (t) => !pausedAccounts.has(t.accountId),
  );
  const first = transactions.reduce<string | null>(
    (min, t) => (min === null || t.date < min ? t.date : min),
    null,
  );
  if (first === null) return;

  const [known, choices, accounts] = await Promise.all([
    selectUnlinked(userId, dayBefore(first, MATCH_WINDOW_DAYS)),
    selectRecentMerchantChoices(userId, MERCHANT_MEMORY_LIMIT),
    selectAccounts(userId),
  ]);
  const actions = planImport(transactions, {
    ...known,
    primaryAccountId: accounts.find((a) => a.isPrimary)?.id ?? null,
    memory: buildMerchantMemory(choices),
  });
  const bankName = (accountId: string) =>
    banks.find((b) => b.accountId === accountId)?.institutionName ?? "Bank";

  for (let i = 0; i < actions.length; i += WRITE_BATCH) {
    // The rest stays new, and the next sync carries on.
    if (Date.now() > deadline) return;
    await Promise.all(
      actions.slice(i, i + WRITE_BATCH).map(async (action) => {
        try {
          await carryOut(userId, action, bankName);
        } catch (error) {
          console.error(`importing a bank transaction failed`, error);
        }
      }),
    );
  }
}

/** How many past payments are looked at to recognise a payer. */
const PAYER_MEMORY_LIMIT = 500;

/**
 * Approves the deposits on Review that are surely take-home. Ones that waited
 * before count too: approving a payer once settles the rest. One at a time,
 * so two never fill the same repeating paycheque.
 */
async function addKnownIncome(userId: string, deadline: number) {
  const waiting = (await selectWaitingDeposits(userId)).filter(
    (d) => !d.unclear,
  );
  if (waiting.length === 0) return;
  const [choices, items] = await Promise.all([
    selectPayerChoices(userId, PAYER_MEMORY_LIMIT),
    selectPendingIncomeList(userId),
  ]);
  const memory = buildPayerMemory(choices);
  for (const deposit of waiting) {
    if (Date.now() > deadline) return;
    const item = items.find((i) => i.id === deposit.id);
    if (!item) continue;
    try {
      const match = await recurringMatchFor(userId, item);
      if (!match && !isKnownIncome(deposit, memory)) continue;
      await saveAsTakeHome(userId, deposit.id, match);
      await markDepositAdded(userId, deposit.transactionId);
      // The next one from them, in this same sync, is known too.
      const payer = merchantKey(transactionLabel(deposit));
      if (payer) memory.set(payer, true);
    } catch (error) {
      console.error("adding a bank deposit to take-home failed", error);
    }
  }
}

async function carryOut(
  userId: string,
  action: FeedAction,
  bankName: (accountId: string) => string,
): Promise<void> {
  switch (action.kind) {
    case "transfer":
      return saveBankTransfer(userId, action);
    case "match_expense":
      return linkExpenses(userId, action.tx.id, action.expenseIds);
    case "match_pending":
      // The user already confirmed it with their AI app, and now the bank
      // says it happened: nothing is left to review.
      await linkPendingExpense(
        userId,
        action.tx.id,
        action.pendingId,
        action.tx.accountId,
      );
      await approvePendingExpense(
        userId,
        action.pendingId,
        action.tx.accountId,
      );
      return;
    case "match_income":
      return linkIncome(
        userId,
        action.tx.id,
        action.income,
        action.tx.accountId,
      );
    case "income":
      return insertBankPendingIncome(userId, action.tx.id, {
        accountId: action.tx.accountId,
        label: transactionLabel(action.tx),
        source: bankName(action.tx.accountId),
      });
    case "expense": {
      const { tx } = action;
      const id = await insertBankPending(userId, tx.id, {
        accountId: tx.accountId,
        category: action.category,
        description: transactionLabel(tx),
        fixedItemId: action.fixedItemId,
        source: bankName(tx.accountId),
      });
      await approvePendingExpense(userId, id, tx.accountId);
      return markAdded(userId, tx.id, action.guessed);
    }
    case "refund":
      return setOutcome(userId, action.tx.id, "refund");
    case "wait":
      return setOutcome(userId, action.tx.id, "waiting");
  }
}
