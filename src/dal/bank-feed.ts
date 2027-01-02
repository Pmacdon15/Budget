import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { bankLimitOf, currentBankLimit } from "@/dal/bank-feed-access";
import { accountValues, syncBanks, webhookUrl } from "@/dal/bank-sync";
import { ConflictError, NotFoundError } from "@/dal/errors";
import { insertAccount, selectAccounts } from "@/db/accounts";
import {
  type BankAccountRow,
  type ConnectionRow,
  insertConnection,
  isSyncing,
  markDisconnected,
  selectActivity,
  selectBankAccounts,
  selectBankMonth,
  selectConnections,
  selectLiveConnections,
  setBankAccountTarget,
  setConnectionStatus,
  setStatementAccess,
  upsertBankAccounts,
} from "@/db/bank-feed";
import {
  type Account,
  type AccountType,
  institutionsMatch,
  isDebtType,
} from "@/lib/accounts";
import { type BankTarget, canImport, countBanks } from "@/lib/bank-feed";
import { type BankStatement, planBankStatement } from "@/lib/bank-statement";
import { decryptToken, encryptToken } from "@/lib/bank-token";
import { firstDayOf, lastDayOf } from "@/lib/month";
import {
  createLinkToken,
  exchangePublicToken,
  getItem,
  getAccounts as getPlaidAccounts,
  isPlaidConfigured,
  plaidEnvironment,
  removeItem,
} from "@/lib/plaid/client";

/*
 * Linked banks for the signed-in user: the Accounts page's bank feed. The
 * syncing itself is in src/dal/bank-sync.ts.
 */

const ACTIVITY_LIMIT = 15;

/** What the bank feed card shows. Null when this deployment has no Plaid. */
export const getBankFeed = cache(async () => {
  const userId = await requireUserId();
  if (!isPlaidConfigured()) return null;
  const [limit, connections, activity, syncing] = await Promise.all([
    currentBankLimit(),
    selectConnections(userId, plaidEnvironment()),
    selectActivity(userId, ACTIVITY_LIMIT),
    isSyncing(userId),
  ]);
  return { limit, connections, activity, syncing };
});

async function requireBankFeed() {
  const userId = await currentUserIdOrThrow();
  if (!isPlaidConfigured()) {
    throw new ConflictError("Linking a bank isn't set up yet.");
  }
  const limit = await currentBankLimit();
  if (limit === 0) {
    throw new ConflictError(
      "Linking a bank is part of a paid plan. Upgrade to use it.",
    );
  }
  return { userId, limit };
}

async function ownConnection(
  userId: string,
  id: string,
): Promise<ConnectionRow> {
  const [connection] = await selectLiveConnections(plaidEnvironment(), {
    userId,
    id,
  });
  if (!connection) throw new NotFoundError("That bank is no longer linked.");
  return connection;
}

const tooMany = (limit: number) =>
  `Your plan includes ${countBanks(limit)}. Upgrade to link more, or disconnect one first.`;

/** A token that opens Plaid's window for a new bank, or to sign in to `id` again. */
export async function startLink(id: string | null): Promise<string> {
  const { userId, limit } = await requireBankFeed();
  if (id) {
    const c = await ownConnection(userId, id);
    return createLinkToken({
      userId,
      webhookUrl: null,
      accessToken: decryptToken(c.tokenEnc, c.itemId),
    });
  }
  const live = await selectLiveConnections(plaidEnvironment(), { userId });
  if (live.length >= limit) throw new ConflictError(tooMany(limit));
  return createLinkToken({ userId, webhookUrl: webhookUrl() });
}

/**
 * Saves the bank the user just signed in to and returns whose banks to sync.
 * Plaid charges monthly for a login from here on, so one that can't be kept
 * is removed there again.
 */
export async function finishLink(publicToken: string): Promise<string> {
  const { userId, limit } = await requireBankFeed();
  const { accessToken, itemId } = await exchangePublicToken(publicToken);
  try {
    const [item, plaidAccounts] = await Promise.all([
      getItem(accessToken),
      getPlaidAccounts(accessToken),
    ]);
    const accounts = plaidAccounts.map(accountValues);
    const environment = plaidEnvironment();

    // The same login twice would import, and cost, everything twice.
    const [live, linked] = await Promise.all([
      selectLiveConnections(environment, { userId }),
      selectBankAccounts(userId),
    ]);
    const sameBank = live.filter(
      (c) => c.institutionId !== null && c.institutionId === item.institutionId,
    );
    const again = linked.some(
      (b) =>
        b.mask !== null &&
        sameBank.some((c) => c.id === b.connectionId) &&
        accounts.some((a) => a.mask === b.mask && a.type === b.type),
    );
    if (again) {
      throw new ConflictError(
        `${item.institutionName ?? "That bank"} is already linked. To link another of its accounts, disconnect it and link it again with every account picked.`,
      );
    }

    const id = await insertConnection(
      {
        userId,
        environment,
        itemId,
        tokenEnc: encryptToken(accessToken, itemId),
        institutionId: item.institutionId,
        institutionName: item.institutionName ?? "Bank",
        webhookUrl: webhookUrl(),
      },
      limit,
    );
    if (!id) throw new ConflictError(tooMany(limit));
    await upsertBankAccounts(userId, id, accounts);
    await matchAccounts(userId, id);
    return userId;
  } catch (error) {
    const saved = await selectLiveConnections(plaidEnvironment(), { itemId });
    // Once it's saved the user can see it and disconnect it themselves.
    if (saved.length === 0) await removeItem(accessToken);
    throw error;
  }
}

/** One month of a linked account, for its statement. Null when it has none. */
export async function getBankStatement(
  bankAccountId: string,
  month: string,
): Promise<BankStatement | null> {
  const userId = await currentUserIdOrThrow();
  const data = await selectBankMonth(
    userId,
    bankAccountId,
    firstDayOf(month),
    lastDayOf(month),
  );
  return data && planBankStatement(data, month);
}

/** After signing in again. Returns whose banks to sync. */
export async function finishReconnect(id: string): Promise<string> {
  const { userId } = await requireBankFeed();
  const connection = await ownConnection(userId, id);
  await setConnectionStatus(connection.id, "ok");
  // They may have just allowed it, so it's asked for again.
  await setStatementAccess(connection.id, null);
  return userId;
}

/** Sync now. Returns whose banks to sync. */
export async function startSync(): Promise<string> {
  const { userId } = await requireBankFeed();
  return userId;
}

const sameSide = (account: Pick<Account, "type">, bank: BankAccountRow) =>
  isDebtType(account.type) === isDebtType(bank.type);

/** Matches the accounts that are clearly ones already in Budget. */
async function matchAccounts(userId: string, connectionId: string) {
  const [accounts, banks] = await Promise.all([
    selectAccounts(userId),
    selectBankAccounts(userId),
  ]);
  const taken = new Set(banks.map((b) => b.accountId));
  for (const bank of banks) {
    if (bank.connectionId !== connectionId || !canImport(bank)) continue;
    const fits = accounts.filter(
      (a) =>
        bank.mask !== null &&
        a.lastFour === bank.mask &&
        sameSide(a, bank) &&
        (a.institution === null ||
          institutionsMatch(a.institution, bank.institutionName)),
    );
    const [only] = fits;
    if (!only || fits.length > 1 || taken.has(only.id)) continue;
    taken.add(only.id);
    await setBankAccountTarget(userId, bank.id, {
      accountId: only.id,
      ignored: false,
    });
  }
}

/** Chooses the Budget account a bank account goes to. Returns whose banks to sync. */
export async function chooseBankTarget(
  bankAccountId: string,
  target: BankTarget,
): Promise<string> {
  const { userId } = await requireBankFeed();
  const banks = await selectBankAccounts(userId);
  const bank = banks.find((b) => b.id === bankAccountId);
  if (!bank) throw new NotFoundError("That bank is no longer linked.");

  if (target === "ignore") {
    await setBankAccountTarget(userId, bank.id, {
      accountId: null,
      ignored: true,
    });
    return userId;
  }
  if (!canImport(bank)) {
    throw new ConflictError(
      "Budget can only import Canadian-dollar chequing, savings, credit card and line of credit accounts.",
    );
  }

  let accountId: string;
  if (target === "new") {
    // A second click must not make a second account.
    if (bank.accountId) return userId;
    accountId = await insertAccount(userId, {
      type: bank.type as AccountType,
      name: bank.name,
      institution: bank.institutionName,
      lastFour: bank.mask && /^\d{4}$/.test(bank.mask) ? bank.mask : null,
      creditLimitCents: bank.limitCents,
      availableCreditCents: isDebtType(bank.type) ? bank.availableCents : null,
      statementBalanceCents: null,
      paymentDueDate: null,
      minimumPaymentCents: null,
      balanceCents: bank.balanceCents ?? 0,
      balanceSource: bank.institutionName,
    });
  } else {
    const account = (await selectAccounts(userId)).find((a) => a.id === target);
    if (!account) throw new NotFoundError("That account no longer exists.");
    if (!sameSide(account, bank)) {
      throw new ConflictError(
        `${account.name} is a different kind of account. Pick another, or add a new one.`,
      );
    }
    if (banks.some((b) => b.id !== bank.id && b.accountId === target)) {
      throw new ConflictError(
        `${account.name} already gets another bank account's transactions.`,
      );
    }
    accountId = account.id;
  }
  const saved = await setBankAccountTarget(userId, bank.id, {
    accountId,
    ignored: false,
  });
  if (!saved) throw new NotFoundError("That account no longer exists.");
  return userId;
}

/**
 * Ends a connection at Plaid, which ends its monthly charge, then here. What
 * was imported stays. Always allowed, whatever the user's plan.
 */
export async function disconnectBank(id: string): Promise<void> {
  const userId = await currentUserIdOrThrow();
  await endConnection(await ownConnection(userId, id));
}

export async function endConnection(connection: ConnectionRow): Promise<void> {
  // Plaid first: if it fails, the token is still here to try again with.
  await removeItem(decryptToken(connection.tokenEnc, connection.itemId));
  await markDisconnected(connection.id);
}

/**
 * The daily job: catches up on anything a webhook missed. Banks a plan doesn't
 * cover are left linked but paused (see syncBanks). Only a deleted account's
 * banks are disconnected.
 */
export async function syncEveryone(deadline: number) {
  const byUser = Map.groupBy(
    await selectLiveConnections(plaidEnvironment()),
    (c) => c.userId,
  );
  const result = { synced: 0, paused: 0, disconnected: 0, failed: 0, left: 0 };
  for (const [userId, connections] of byUser) {
    if (Date.now() > deadline) {
      result.left++;
      continue;
    }
    try {
      if ((await bankLimitOf(userId)) === "deleted") {
        for (const c of connections) {
          await endConnection(c);
          result.disconnected++;
        }
        continue;
      }
      if ((await syncBanks(userId)) === "paused") result.paused++;
      else result.synced++;
    } catch (error) {
      console.error("the daily bank sync failed for a user", error);
      result.failed++;
    }
  }
  return result;
}
