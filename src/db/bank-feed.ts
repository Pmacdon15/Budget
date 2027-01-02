import "server-only";
import { randomUUID } from "node:crypto";
import { db, type Row } from "@/db/client";
import type {
  BankAccountType,
  BankActivity,
  BankConnection,
  BankConnectionStatus,
  BankOutcome,
  BankStatementAccess,
  FeedBill,
  FeedTransaction,
  KnownExpense,
  KnownIncome,
  KnownPending,
  KnownTransfer,
  LinkedBankAccount,
  PayerChoice,
} from "@/lib/bank-feed";

/** Raw SQL for linked banks and their transactions. Callers handle auth and rules. */

const iso = (value: unknown) =>
  value == null
    ? null
    : (value instanceof Date ? value : new Date(String(value))).toISOString();

/* ---------- Connections ---------- */

/** A connection with what a sync needs. The token is still encrypted. */
export type ConnectionRow = {
  id: string;
  userId: string;
  itemId: string;
  tokenEnc: string;
  cursor: string | null;
  webhookUrl: string | null;
  institutionId: string | null;
  institutionName: string;
  statements: BankStatementAccess | null;
  /** When it was linked, in milliseconds. */
  createdAt: number;
};

const toConnectionRow = (r: Row): ConnectionRow => ({
  id: String(r.id),
  userId: String(r.user_id),
  itemId: String(r.item_id),
  tokenEnc: String(r.access_token_enc),
  cursor: r.sync_cursor ?? null,
  webhookUrl: r.webhook_url ?? null,
  institutionId: r.institution_id ?? null,
  institutionName: String(r.institution_name),
  statements: r.statements ?? null,
  createdAt: new Date(r.created_at).getTime(),
});

/** Connections still live at Plaid: one user's, one by id or Item, or all. */
export async function selectLiveConnections(
  environment: string,
  filter: { userId?: string; id?: string; itemId?: string } = {},
): Promise<ConnectionRow[]> {
  const rows = await db()`
    select id, user_id, item_id, access_token_enc, sync_cursor, webhook_url,
           institution_id, institution_name, statements, created_at
    from bank_connections
    where environment = ${environment} and status <> 'disconnected'
      and access_token_enc is not null
      and (${filter.userId ?? null}::text is null or user_id = ${filter.userId ?? null})
      and (${filter.id ?? null}::uuid is null or id = ${filter.id ?? null}::uuid)
      and (${filter.itemId ?? null}::text is null or item_id = ${filter.itemId ?? null})
    -- The one left longest comes first, so a run cut short is fair.
    order by last_synced_at nulls first, id
  `;
  return rows.map(toConnectionRow);
}

/**
 * Saves a new connection, unless the user already has `max`, or made five
 * more than that in the last 30 days: Plaid charges for each one's month even when it's
 * removed right away. Null when they did.
 */
export async function insertConnection(
  values: {
    userId: string;
    environment: string;
    itemId: string;
    tokenEnc: string;
    institutionId: string | null;
    institutionName: string;
    webhookUrl: string | null;
  },
  max: number,
): Promise<string | null> {
  const [row] = await db()`
    insert into bank_connections (user_id, environment, item_id,
                                  access_token_enc, institution_id,
                                  institution_name, webhook_url)
    select ${values.userId}, ${values.environment}, ${values.itemId},
           ${values.tokenEnc}, ${values.institutionId},
           ${values.institutionName}, ${values.webhookUrl}
    where (select count(*) from bank_connections
           where user_id = ${values.userId}
             and environment = ${values.environment}
             and status <> 'disconnected') < ${max}
      and (select count(*) from bank_connections
           where user_id = ${values.userId}
             and environment = ${values.environment}
             and created_at > now() - interval '30 days') < ${max + 5}
    returning id
  `;
  return row ? String(row.id) : null;
}

export async function setConnectionStatus(
  id: string,
  status: BankConnectionStatus,
  errorCode: string | null = null,
): Promise<void> {
  await db()`
    update bank_connections set status = ${status}, error_code = ${errorCode}
    where id = ${id} and status <> 'disconnected'
  `;
}

export async function setStatementAccess(
  id: string,
  statements: BankStatementAccess | null,
): Promise<void> {
  await db()`update bank_connections set statements = ${statements} where id = ${id}`;
}

/**
 * One month of a linked account as the bank reported it, oldest first.
 * `laterCents` is what left the account after that month (money in counts
 * against it), which takes today's balance back to the month's end. Null when
 * the account isn't the user's.
 */
export async function selectBankMonth(
  userId: string,
  bankAccountId: string,
  from: string,
  to: string,
) {
  const [accounts, transactions] = await Promise.all([
    db()`
      select b.name, b.mask, b.type, b.balance_cents, c.institution_name,
             coalesce(sum(t.amount_cents) filter (where t.posted_on > ${to}::date), 0)::bigint as later_cents,
             to_char(min(t.posted_on), 'YYYY-MM-DD') as since
      from bank_accounts b
      join bank_connections c on c.id = b.connection_id
      left join bank_transactions t
        on t.bank_account_id = b.id and not t.pending
      where b.id = ${bankAccountId} and b.user_id = ${userId}
      group by b.id, c.id
    `,
    db()`
      select to_char(posted_on, 'YYYY-MM-DD') as date, name, amount_cents
      from bank_transactions
      where bank_account_id = ${bankAccountId} and user_id = ${userId}
        and not pending and posted_on between ${from}::date and ${to}::date
      order by posted_on, created_at, id
    `,
  ]);
  const [a] = accounts;
  if (!a) return null;
  return {
    institutionName: String(a.institution_name),
    name: String(a.name),
    mask: a.mask == null ? null : String(a.mask),
    type: a.type as BankAccountType,
    balanceCents: a.balance_cents == null ? null : Number(a.balance_cents),
    laterCents: Number(a.later_cents),
    since: a.since == null ? null : String(a.since),
    transactions: transactions.map((t) => ({
      date: String(t.date),
      name: String(t.name),
      amountCents: Number(t.amount_cents),
    })),
  };
}

export async function setConnectionWebhook(id: string, url: string) {
  await db()`update bank_connections set webhook_url = ${url} where id = ${id}`;
}

/** Forgets the token. What was imported stays. */
export async function markDisconnected(id: string): Promise<void> {
  await db()`
    update bank_connections
    set status = 'disconnected', access_token_enc = null, sync_cursor = null,
        disconnected_at = now()
    where id = ${id}
  `;
}

/** The user's live connections with their accounts, for the Accounts page. */
/** The error_code of a bank that still works, but that Plaid can't reach now. */
const NOT_RESPONDING = "NOT_RESPONDING";

export async function selectConnections(
  userId: string,
  environment: string,
): Promise<BankConnection[]> {
  const [connections, accounts] = await Promise.all([
    db()`
      select id, institution_name, status, history_complete, last_synced_at,
             bank_updated_at, statements, error_code
      from bank_connections
      where user_id = ${userId} and environment = ${environment}
        and status <> 'disconnected'
      order by created_at, id
    `,
    db()`
      select b.id, b.connection_id, b.name, b.mask, b.type, b.currency,
             b.account_id, b.ignored,
             (select to_char(min(t.posted_on), 'YYYY-MM-DD')
              from bank_transactions t
              where t.bank_account_id = b.id and not t.pending) as since
      from bank_accounts b where b.user_id = ${userId}
      order by b.created_at, b.name, b.id
    `,
  ]);
  return connections.map((c) => ({
    id: String(c.id),
    institutionName: String(c.institution_name),
    status: c.status as BankConnectionStatus,
    historyComplete: Boolean(c.history_complete),
    lastSyncedAt: iso(c.last_synced_at),
    bankUpdatedAt: iso(c.bank_updated_at),
    statements: c.statements ?? null,
    notResponding: c.error_code === NOT_RESPONDING,
    accounts: accounts
      .filter((a) => a.connection_id === c.id)
      .map(toLinkedAccount),
  }));
}

/* ---------- Bank accounts ---------- */

const toLinkedAccount = (r: Row): LinkedBankAccount => ({
  id: String(r.id),
  name: String(r.name),
  mask: r.mask ?? null,
  type: r.type as BankAccountType,
  currency: r.currency ?? null,
  accountId: r.account_id ?? null,
  ignored: Boolean(r.ignored),
  since: r.since ?? null,
});

export type BankAccountValues = {
  plaidAccountId: string;
  name: string;
  mask: string | null;
  type: BankAccountType;
  currency: string | null;
  balanceCents: number | null;
  availableCents: number | null;
  limitCents: number | null;
};

/** Saves the login's accounts, keeping which Budget account each goes to. */
export async function upsertBankAccounts(
  userId: string,
  connectionId: string,
  accounts: BankAccountValues[],
): Promise<void> {
  if (accounts.length === 0) return;
  await db()`
    insert into bank_accounts (user_id, connection_id, plaid_account_id, name,
                               mask, type, currency, balance_cents,
                               available_cents, limit_cents)
    select ${userId}, ${connectionId}::uuid, a."plaidAccountId", a.name, a.mask,
           a.type, a.currency, a."balanceCents", a."availableCents", a."limitCents"
    from jsonb_to_recordset(${JSON.stringify(accounts)}::jsonb) as a(
      "plaidAccountId" text, name text, mask text, type text, currency text,
      "balanceCents" bigint, "availableCents" bigint, "limitCents" bigint)
    on conflict (plaid_account_id) do update
    set name = excluded.name, mask = excluded.mask, type = excluded.type,
        currency = excluded.currency, balance_cents = excluded.balance_cents,
        available_cents = excluded.available_cents,
        limit_cents = excluded.limit_cents
    where bank_accounts.user_id = excluded.user_id
  `;
}

export type BankAccountRow = LinkedBankAccount & {
  plaidAccountId: string;
  connectionId: string;
  balanceCents: number | null;
  availableCents: number | null;
  limitCents: number | null;
  institutionName: string;
};

/** The accounts of the user's live connections. */
export async function selectBankAccounts(
  userId: string,
): Promise<BankAccountRow[]> {
  const rows = await db()`
    select b.id, b.connection_id, b.plaid_account_id, b.name, b.mask, b.type,
           b.currency, b.account_id, b.ignored, b.balance_cents, b.available_cents,
           b.limit_cents, c.institution_name
    from bank_accounts b
    join bank_connections c on c.id = b.connection_id
    where b.user_id = ${userId} and c.status <> 'disconnected'
    order by b.created_at, b.name, b.id
  `;
  const cents = (v: unknown) => (v == null ? null : Number(v));
  return rows.map((r) => ({
    ...toLinkedAccount(r),
    connectionId: String(r.connection_id),
    plaidAccountId: String(r.plaid_account_id),
    balanceCents: cents(r.balance_cents),
    availableCents: cents(r.available_cents),
    limitCents: cents(r.limit_cents),
    institutionName: String(r.institution_name),
  }));
}

/** Chooses where a bank account's transactions go. False when it isn't theirs. */
export async function setBankAccountTarget(
  userId: string,
  id: string,
  target: { accountId: string | null; ignored: boolean },
): Promise<boolean> {
  const rows = await db()`
    update bank_accounts
    set account_id = ${target.accountId}::uuid, ignored = ${target.ignored}
    where id = ${id} and user_id = ${userId}
      and (${target.accountId}::uuid is null
           or exists (select 1 from accounts a
                      where a.id = ${target.accountId}::uuid
                        and a.user_id = ${userId}))
    returning id
  `;
  return rows.length > 0;
}

/** Copies the bank's credit limit and available credit onto the account. */
export async function setCreditDetails(
  userId: string,
  accountId: string,
  limitCents: number | null,
  availableCents: number | null,
): Promise<void> {
  await db()`
    update accounts
    set credit_limit_cents = coalesce(${limitCents}::bigint, credit_limit_cents),
        available_credit_cents = coalesce(${availableCents}::bigint, available_credit_cents),
        updated_at = now()
    where id = ${accountId} and user_id = ${userId}
      and type in ('credit_card', 'line_of_credit')
  `;
}

/* ---------- Transactions ---------- */

export type BankTransactionValues = {
  plaidTransactionId: string;
  plaidAccountId: string;
  postedOn: string;
  name: string;
  merchant: string | null;
  amountCents: number;
  category: string | null;
  pending: boolean;
};

/**
 * Saves one read of /transactions/sync together with its cursor, in one
 * transaction: a crash can't skip or repeat anything. A transaction the bank
 * took back is removed, and whatever it became in Budget stays.
 */
export async function saveSync(
  connection: Pick<ConnectionRow, "id" | "userId">,
  values: {
    changed: BankTransactionValues[];
    removed: string[];
    cursor: string | null;
    historyComplete: boolean;
    bankUpdatedAt: string;
    notResponding: boolean;
  },
): Promise<void> {
  await db().transaction((sql) => [
    sql`
      delete from bank_transactions
      where user_id = ${connection.userId}
        and plaid_transaction_id in (
          select jsonb_array_elements_text(${JSON.stringify(values.removed)}::jsonb))
    `,
    sql`
      insert into bank_transactions (user_id, bank_account_id,
                                     plaid_transaction_id, posted_on, name,
                                     merchant, amount_cents, plaid_category,
                                     pending, as_of)
      select b.user_id, b.id, t."plaidTransactionId", t."postedOn", t.name,
             t.merchant, t."amountCents", t.category, t.pending,
             ${values.bankUpdatedAt}::timestamptz
      from jsonb_to_recordset(${JSON.stringify(values.changed)}::jsonb) as t(
        "plaidTransactionId" text, "plaidAccountId" text, "postedOn" date,
        name text, merchant text, "amountCents" bigint, category text,
        pending boolean)
      join bank_accounts b
        on b.plaid_account_id = t."plaidAccountId"
       and b.connection_id = ${connection.id}::uuid
      on conflict (plaid_transaction_id) do update
      set posted_on = excluded.posted_on, name = excluded.name,
          merchant = excluded.merchant, amount_cents = excluded.amount_cents,
          plaid_category = excluded.plaid_category, pending = excluded.pending
      where bank_transactions.user_id = excluded.user_id
    `,
    sql`
      update bank_connections
      set sync_cursor = ${values.cursor},
          history_complete = history_complete or ${values.historyComplete},
          bank_updated_at = ${values.bankUpdatedAt}::timestamptz,
          last_synced_at = now(), status = 'ok',
          error_code = ${values.notResponding ? NOT_RESPONDING : null}
      where id = ${connection.id} and status <> 'disconnected'
    `,
  ]);
}

/**
 * Marks new transactions that an earlier, since disconnected link to the same
 * account already brought in. Two identical charges on one day are counted:
 * only as many as came before are marked.
 */
export async function markSeenBefore(userId: string): Promise<void> {
  await db()`
    with mine as (
      select t.id, b.account_id, t.posted_on, t.amount_cents, t.name, t.outcome,
             c.status = 'disconnected' as old
      from bank_transactions t
      join bank_accounts b on b.id = t.bank_account_id
      join bank_connections c on c.id = b.connection_id
      where t.user_id = ${userId} and not t.pending and b.account_id is not null
    ),
    counts as (
      select account_id, posted_on, amount_cents, name,
             count(*) filter (where old and outcome not in ('new', 'waiting'))
               - count(*) filter (where not old and outcome = 'seen') as left_over
      from mine group by 1, 2, 3, 4
    ),
    fresh as (
      select id, account_id, posted_on, amount_cents, name,
             row_number() over (
               partition by account_id, posted_on, amount_cents, name order by id
             ) as n
      from mine where not old and outcome = 'new'
    )
    update bank_transactions t set outcome = 'seen'
    from fresh f
    join counts k using (account_id, posted_on, amount_cents, name)
    where t.id = f.id and f.n <= k.left_over
  `;
}

/** Posted transactions nothing has been done with yet, on matched accounts. */
export async function selectUnhandled(
  userId: string,
): Promise<FeedTransaction[]> {
  const rows = await db()`
    select t.id, b.account_id, b.type, to_char(t.posted_on, 'YYYY-MM-DD') as date,
           t.amount_cents, t.name, t.merchant, t.plaid_category
    from bank_transactions t
    join bank_accounts b on b.id = t.bank_account_id
    join bank_connections c on c.id = b.connection_id
    where t.user_id = ${userId} and t.outcome in ('new', 'waiting')
      and not t.pending and b.account_id is not null and not b.ignored
      and b.type <> 'unsupported' and c.status <> 'disconnected'
  `;
  return rows.map((r) => ({
    id: String(r.id),
    accountId: String(r.account_id),
    accountType: r.type as FeedTransaction["accountType"],
    date: String(r.date),
    amountCents: Number(r.amount_cents),
    name: String(r.name),
    merchant: r.merchant ?? null,
    plaidCategory: r.plaid_category ?? null,
  }));
}

/** Everything in Budget that isn't tied to a bank transaction yet. */
export async function selectUnlinked(userId: string, from: string) {
  const sql = db();
  const [expenses, pending, transfers, income, bills, paid] = await Promise.all(
    [
      sql`
        select array_agg(e.id::text order by e.id) as ids,
               min(e.account_id::text) as account_id,
               to_char(min(e.spent_on), 'YYYY-MM-DD') as date,
               sum(e.amount_cents)::bigint as amount_cents,
               min(e.description) as description, min(r.merchant) as merchant
        from expenses e
        left join receipts r on r.id = e.receipt_id and r.user_id = e.user_id
        where e.user_id = ${userId} and e.bank_transaction_id is null
          and not e.paid_cash and e.spent_on >= ${from}::date
        group by coalesce(e.receipt_id, e.id)
      `,
      sql`
        select id, account_id, to_char(spent_on, 'YYYY-MM-DD') as date,
               amount_cents, description, merchant
        from pending_expenses
        where user_id = ${userId} and bank_transaction_id is null
          and not paid_cash
      `,
      sql`
        select id, from_account_id, to_account_id,
               to_char(transferred_on, 'YYYY-MM-DD') as date, amount_cents,
               from_bank_transaction_id is not null as from_linked,
               to_bank_transaction_id is not null as to_linked
        from account_transfers
        where user_id = ${userId} and transferred_on >= ${from}::date
          and (from_bank_transaction_id is null or to_bank_transaction_id is null)
      `,
      sql`
        select id, 'income' as kind, account_id,
               to_char(received_on, 'YYYY-MM-DD') as date, amount_cents
        from income
        where user_id = ${userId} and bank_transaction_id is null
          and received_on >= ${from}::date
        union all
        select id, 'pending', account_id, to_char(received_on, 'YYYY-MM-DD'),
               amount_cents
        from pending_income
        where user_id = ${userId} and bank_transaction_id is null
      `,
      sql`
        select id, name, category, amount_cents, due_day, start_month, end_month,
               merchant, match_keywords, is_estimate,
               coalesce(series_id, id) as series_id
        from fixed_items where user_id = ${userId}
      `,
      sql`
        select coalesce(f.series_id, f.id) as series_id, p.month
        from fixed_item_payments p
        join fixed_items f on f.id = p.fixed_item_id
        where p.user_id = ${userId} and p.expense_id is not null
        union
        select coalesce(f.series_id, f.id), to_char(w.spent_on, 'YYYY-MM')
        from pending_expenses w
        join fixed_items f on f.id = w.fixed_item_id
        where w.user_id = ${userId}
      `,
    ],
  );

  const known = (r: Row): Omit<KnownExpense, "ids"> => ({
    accountId: r.account_id ?? null,
    date: String(r.date),
    amountCents: Number(r.amount_cents),
    description: String(r.description),
    merchant: r.merchant ?? null,
  });
  return {
    expenses: expenses.map(
      (r): KnownExpense => ({ ...known(r), ids: (r.ids as string[]) ?? [] }),
    ),
    pendingExpenses: pending.map(
      (r): KnownPending => ({ ...known(r), id: String(r.id) }),
    ),
    transfers: transfers.map(
      (r): KnownTransfer => ({
        id: String(r.id),
        fromAccountId: r.from_account_id ?? null,
        toAccountId: r.to_account_id ?? null,
        date: String(r.date),
        amountCents: Number(r.amount_cents),
        fromLinked: Boolean(r.from_linked),
        toLinked: Boolean(r.to_linked),
      }),
    ),
    income: income.map(
      (r): KnownIncome => ({
        id: String(r.id),
        kind: r.kind === "pending" ? "pending" : "income",
        accountId: r.account_id ?? null,
        date: String(r.date),
        amountCents: Number(r.amount_cents),
      }),
    ),
    bills: bills.map(
      (r): FeedBill => ({
        id: String(r.id),
        name: String(r.name),
        category: String(r.category),
        amountCents: Number(r.amount_cents),
        dueDay: r.due_day == null ? null : Number(r.due_day),
        startMonth: String(r.start_month),
        endMonth: r.end_month == null ? null : String(r.end_month),
        merchant: r.merchant ?? null,
        matchKeywords: Array.isArray(r.match_keywords)
          ? r.match_keywords.map(String)
          : [],
        isEstimate: Boolean(r.is_estimate),
        seriesId: String(r.series_id),
      }),
    ),
    paidBills: new Set(paid.map((r) => `${r.series_id}|${r.month}`)),
  };
}

export async function setOutcome(
  userId: string,
  id: string,
  outcome: BankOutcome,
): Promise<void> {
  await db()`
    update bank_transactions set outcome = ${outcome}
    where id = ${id} and user_id = ${userId}
  `;
}

/*
 * Each write below ties an entry to its transaction and records the outcome
 * in one statement. The times matter: the bank's balance (as of `as_of`)
 * already includes the transaction, so the entry is dated no later than that
 * and never comes off the balance a second time.
 */

/** Links expenses already in Budget. The bank settled them, so they're paid. */
export async function linkExpenses(
  userId: string,
  transactionId: string,
  expenseIds: string[],
): Promise<void> {
  await db()`
    with tx as (
      update bank_transactions set outcome = 'matched'
      where id = ${transactionId} and user_id = ${userId}
      returning id, as_of, posted_on
    ),
    linked as (
      update expenses e
      set bank_transaction_id = tx.id,
          paid_at = least(coalesce(e.paid_at, e.created_at), tx.as_of),
          paid_on = case when e.unpaid then tx.posted_on else e.paid_on end,
          unpaid = false
      from tx
      where e.user_id = ${userId}
        and e.id::text in (
          select jsonb_array_elements_text(${JSON.stringify(expenseIds)}::jsonb))
      returning e.id
    )
    update fixed_item_payments p
    set paid_on = coalesce(p.paid_on, tx.posted_on)
    from linked, tx
    where p.expense_id = linked.id and p.user_id = ${userId}
  `;
}

/** Links an item an AI app sent to Review, and fills in its account. */
export async function linkPendingExpense(
  userId: string,
  transactionId: string,
  pendingId: string,
  accountId: string,
): Promise<void> {
  await db()`
    with tx as (
      update bank_transactions set outcome = 'matched'
      where id = ${transactionId} and user_id = ${userId}
      returning id, as_of, posted_on
    )
    update pending_expenses p
    set bank_transaction_id = tx.id, unpaid = false, paid_at = tx.as_of,
        paid_on = tx.posted_on,
        account_id = coalesce(p.account_id, ${accountId}::uuid)
    from tx
    where p.id = ${pendingId} and p.user_id = ${userId}
  `;
}

export async function linkIncome(
  userId: string,
  transactionId: string,
  income: Pick<KnownIncome, "id" | "kind">,
  accountId: string,
): Promise<void> {
  if (income.kind === "pending") {
    await db()`
      with tx as (
        update bank_transactions set outcome = 'matched'
        where id = ${transactionId} and user_id = ${userId}
        returning id
      )
      update pending_income p
      set bank_transaction_id = tx.id,
          account_id = coalesce(p.account_id, ${accountId}::uuid)
      from tx where p.id = ${income.id} and p.user_id = ${userId}
    `;
    return;
  }
  await db()`
    with tx as (
      update bank_transactions set outcome = 'matched'
      where id = ${transactionId} and user_id = ${userId}
      returning id, as_of
    )
    update income i
    set bank_transaction_id = tx.id, created_at = least(i.created_at, tx.as_of)
    from tx where i.id = ${income.id} and i.user_id = ${userId}
  `;
}

/**
 * Puts a charge on Review, where it stays or is approved straight away.
 * Returns its id, the same one when an interrupted sync already added it.
 */
export async function insertBankPending(
  userId: string,
  transactionId: string,
  values: {
    accountId: string;
    category: string;
    description: string;
    fixedItemId: string | null;
    source: string;
  },
): Promise<string> {
  const [row] = await db()`
    with tx as (
      update bank_transactions set outcome = 'review'
      where id = ${transactionId} and user_id = ${userId}
      returning id, as_of, posted_on, amount_cents, merchant, name
    )
    insert into pending_expenses (user_id, spent_on, description, merchant,
                                  category, amount_cents, source, client,
                                  paid_at, paid_on, fixed_item_id, account_id,
                                  bank_transaction_id)
    select ${userId}, tx.posted_on, ${values.description},
           coalesce(tx.merchant, tx.name), ${values.category},
           tx.amount_cents::int, ${values.source}, 'Bank feed', tx.as_of,
           tx.posted_on, ${values.fixedItemId}::uuid, ${values.accountId}::uuid,
           tx.id
    from tx
    on conflict (bank_transaction_id) do update set source = excluded.source
    returning id
  `;
  return String(row?.id);
}

export async function insertBankPendingIncome(
  userId: string,
  transactionId: string,
  values: { accountId: string; label: string; source: string },
): Promise<void> {
  await db()`
    with tx as (
      update bank_transactions set outcome = 'review'
      where id = ${transactionId} and user_id = ${userId}
      returning id, posted_on, amount_cents
    )
    insert into pending_income (user_id, received_on, label, payer,
                                amount_cents, account_id, source, client,
                                bank_transaction_id)
    select ${userId}, tx.posted_on, ${values.label}, ${values.label},
           (-tx.amount_cents)::int, ${values.accountId}::uuid, ${values.source},
           'Bank feed', tx.id
    from tx
    on conflict (bank_transaction_id) do nothing
  `;
}

/**
 * Deposits a bank reported that still wait on Review, oldest first. `unclear`
 * when take-home that isn't tied to a bank yet has the same amount that month:
 * it may be the same money, so only the user can say.
 */
export async function selectWaitingDeposits(userId: string) {
  const rows = await db()`
    select p.id, p.bank_transaction_id, t.name, t.merchant,
           t.plaid_category,
           exists (
             select 1 from income i
             where i.user_id = p.user_id and i.bank_transaction_id is null
               and i.amount_cents = p.amount_cents
               and i.month = to_char(p.received_on, 'YYYY-MM')
               -- One added by hand for a repeating paycheque gets filled in.
               and not (i.recurring_id is not null and i.account_id is null
                        and i.payer is null)
           ) as unclear
    from pending_income p
    join bank_transactions t on t.id = p.bank_transaction_id
    where p.user_id = ${userId}
    order by p.received_on, p.id
  `;
  return rows.map((r) => ({
    id: String(r.id),
    transactionId: String(r.bank_transaction_id),
    name: String(r.name),
    merchant: r.merchant == null ? null : String(r.merchant),
    plaidCategory: r.plaid_category == null ? null : String(r.plaid_category),
    unclear: Boolean(r.unclear),
  }));
}

/**
 * Who paid the user lately, newest first, and whether it was take-home. A
 * deposit recorded as a transfer between their accounts wasn't.
 */
export async function selectPayerChoices(
  userId: string,
  limit: number,
): Promise<PayerChoice[]> {
  const rows = await db()`
    select * from (
      select i.payer, t.merchant, t.name, i.received_on, i.created_at, i.id,
             i.split_bill_id is null and i.split_expense_id is null as take_home
      from income i
      left join bank_transactions t on t.id = i.bank_transaction_id
      where i.user_id = ${userId} and (i.payer is not null or t.id is not null)
      union all
      select null, t.merchant, t.name, t.posted_on, a.created_at, a.id, false
      from account_transfers a
      join bank_transactions t on t.id = a.to_bank_transaction_id
      where a.user_id = ${userId}
    ) paid
    order by received_on desc nulls last, created_at desc, id
    limit ${limit}
  `;
  return rows.map((r) => ({
    names: [r.payer, r.merchant, r.name].map((n) =>
      n == null ? null : String(n),
    ),
    takeHome: Boolean(r.take_home),
  }));
}

/** A deposit that was approved by itself reads "Added", not "Sent to Review". */
export async function markDepositAdded(
  userId: string,
  transactionId: string,
): Promise<void> {
  await db()`
    update bank_transactions set outcome = 'added'
    where id = ${transactionId} and user_id = ${userId} and outcome = 'review'
  `;
}

/** Ties bank transactions to a transfer, adding it when it isn't recorded. */
export async function saveBankTransfer(
  userId: string,
  values: {
    transferId: string | null;
    out: FeedTransaction | null;
    in: FeedTransaction | null;
  },
): Promise<void> {
  const out = values.out?.id ?? null;
  const into = values.in?.id ?? null;
  if (values.transferId) {
    await db()`
      with tx as (
        update bank_transactions set outcome = 'transfer'
        where user_id = ${userId} and id in (${out}::uuid, ${into}::uuid)
        returning as_of
      )
      update account_transfers t
      set from_bank_transaction_id = coalesce(${out}::uuid, t.from_bank_transaction_id),
          to_bank_transaction_id = coalesce(${into}::uuid, t.to_bank_transaction_id),
          created_at = least(t.created_at, (select min(as_of) from tx))
      where t.id = ${values.transferId} and t.user_id = ${userId}
    `;
    return;
  }
  if (!values.out || !values.in) return;
  await db()`
    with tx as (
      update bank_transactions set outcome = 'transfer'
      where user_id = ${userId} and id in (${out}::uuid, ${into}::uuid)
      returning as_of
    )
    insert into account_transfers (user_id, from_account_id, to_account_id,
                                   amount_cents, transferred_on, description,
                                   source, client, from_bank_transaction_id,
                                   to_bank_transaction_id, created_at)
    select ${userId}, ${values.out.accountId}::uuid, ${values.in.accountId}::uuid,
           ${values.out.amountCents}, ${values.out.date}::date,
           ${values.out.name}, 'Bank feed', 'Bank feed', ${out}::uuid,
           ${into}::uuid, min(as_of)
    from tx
    having count(*) = 2
  `;
}

/** The newest transactions on the user's linked accounts. */
export async function selectActivity(
  userId: string,
  limit: number,
): Promise<BankActivity[]> {
  const rows = await db()`
    select t.id, to_char(t.posted_on, 'YYYY-MM-DD') as date,
           coalesce(t.merchant, t.name) as label, t.amount_cents, t.outcome,
           coalesce(a.name, b.name) as account_name
    from bank_transactions t
    join bank_accounts b on b.id = t.bank_account_id
    join bank_connections c on c.id = b.connection_id
    left join accounts a on a.id = b.account_id
    where t.user_id = ${userId} and not t.pending and not b.ignored
      and c.status <> 'disconnected'
    order by t.posted_on desc, t.id
    limit ${limit}
  `;
  return rows.map((r) => ({
    id: String(r.id),
    date: String(r.date),
    label: String(r.label),
    accountName: String(r.account_name),
    amountCents: Number(r.amount_cents),
    outcome: r.outcome as BankOutcome,
  }));
}

/** Records that a charge was added, and whether its category is a guess. */
export async function markAdded(
  userId: string,
  transactionId: string,
  guessed: boolean,
): Promise<void> {
  await db()`
    with tx as (
      update bank_transactions set outcome = 'added'
      where id = ${transactionId} and user_id = ${userId}
      returning id
    )
    update expenses e set category_guessed = ${guessed}
    from tx where e.bank_transaction_id = tx.id and e.user_id = ${userId}
  `;
}

/**
 * The bank's expenses of this amount within `days` of `date` that have no
 * receipt yet: what a receipt could belong to. On `accountId` when given.
 */
export async function selectExpensesAwaitingReceipt(
  userId: string,
  check: {
    amountCents: number;
    date: string;
    days: number;
    accountId: string | null;
  },
) {
  const rows = await db()`
    select e.id, e.description, t.merchant, t.name, e.amount_cents,
           to_char(e.spent_on, 'YYYY-MM-DD') as date, e.fixed_item_id,
           e.account_id, a.name as account_name
    from expenses e
    join bank_transactions t on t.id = e.bank_transaction_id
    left join accounts a on a.id = e.account_id
    where e.user_id = ${userId} and e.receipt_id is null
      and e.amount_cents = ${check.amountCents}
      and abs(e.spent_on - ${check.date}::date) <= ${check.days}
      and (${check.accountId}::uuid is null
           or e.account_id = ${check.accountId}::uuid)
    order by e.spent_on, e.id
  `;
  return rows.map((r) => ({
    id: String(r.id),
    description: String(r.description),
    merchant: String(r.merchant ?? r.name),
    amountCents: Number(r.amount_cents),
    date: String(r.date),
    fixedItemId: (r.fixed_item_id ?? null) as string | null,
    accountId: (r.account_id ?? null) as string | null,
    accountName: (r.account_name ?? null) as string | null,
  }));
}

/* ---------- Locks ---------- */

const LOCK_MINUTES = 6;

/** Takes the user's sync lock. Null when another sync is running. */
export async function takeSyncLock(userId: string): Promise<string | null> {
  const token = randomUUID();
  const rows = await db()`
    insert into bank_sync_locks (user_id, token) values (${userId}, ${token})
    on conflict (user_id) do update set token = excluded.token, locked_at = now()
    where bank_sync_locks.locked_at < now() - make_interval(mins => ${LOCK_MINUTES}::int)
    returning token
  `;
  return rows.length > 0 ? token : null;
}

export async function releaseSyncLock(userId: string, token: string) {
  await db()`
    delete from bank_sync_locks where user_id = ${userId} and token = ${token}
  `;
}

export async function isSyncing(userId: string): Promise<boolean> {
  const rows = await db()`
    select 1 from bank_sync_locks
    where user_id = ${userId}
      and locked_at > now() - make_interval(mins => ${LOCK_MINUTES}::int)
  `;
  return rows.length > 0;
}
