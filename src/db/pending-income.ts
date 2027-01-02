import "server-only";
import { db, type Row } from "@/db/client";
import { receiptJson } from "@/db/pending-expenses";
import type { ReceiptSource, ReplacedFiles } from "@/db/receipt-files";
import type { ReceiptDetails } from "@/lib/pending-expenses";
import type { IncomeDuplicateMatch, PendingIncome } from "@/lib/pending-income";
import { receiptKindOf } from "@/lib/receipt-files";

/** Raw SQL for income waiting for review. Callers handle auth and rules. */

export type PendingIncomeValues = {
  receivedOn: string;
  label: string;
  payer: string | null;
  amountCents: number;
  accountId: string | null;
  source: string | null;
  client: string | null;
  receipt: ReceiptDetails | null;
};

const toDateString = (value: unknown) =>
  value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value ?? "").slice(0, 10);

const toIso = (value: unknown) =>
  value instanceof Date
    ? value.toISOString()
    : new Date(String(value)).toISOString();

const toPendingIncome = (r: Row): PendingIncome => ({
  id: String(r.id),
  receivedOn: toDateString(r.received_on),
  label: r.label,
  payer: r.payer ?? null,
  amountCents: Number(r.amount_cents),
  accountId: r.account_id ?? null,
  accountName: r.account_name ?? null,
  source: r.source ?? null,
  client: r.client ?? null,
  createdAt: toIso(r.created_at),
  possibleDuplicate: Boolean(r.possible_duplicate),
  hasReceipt: r.receipt != null,
  receiptKind:
    r.receipt == null
      ? null
      : receiptKindOf({
          fileKind: r.receipt.file_kind,
          imagePathname: r.receipt.image_pathname,
        }),
});

/** Saves income for review and returns its id. */
export async function insertPendingIncome(
  userId: string,
  values: PendingIncomeValues,
): Promise<string> {
  const [row] = await db()`
    insert into pending_income (user_id, received_on, label, payer,
                                amount_cents, account_id, source, client,
                                receipt)
    values (${userId}, ${values.receivedOn}, ${values.label}, ${values.payer},
            ${values.amountCents}, ${values.accountId}::uuid, ${values.source},
            ${values.client},
            ${values.receipt ? receiptJson(values.receipt) : null}::jsonb)
    returning id
  `;
  return String(row?.id);
}

/** This user's income waiting for review, oldest first. */
export async function selectPendingIncomeList(
  userId: string,
): Promise<PendingIncome[]> {
  const rows = await db()`
    select p.id, p.received_on, p.label, p.payer, p.amount_cents,
           p.account_id, a.name as account_name, p.source, p.client,
           p.created_at, p.receipt,
           exists (
             select 1 from income i
             where i.user_id = p.user_id and i.received_on = p.received_on
               and i.amount_cents = p.amount_cents
           ) as possible_duplicate
    from pending_income p
    left join accounts a on a.id = p.account_id and a.user_id = p.user_id
    where p.user_id = ${userId}
    order by p.created_at asc, p.id asc
  `;
  return rows.map(toPendingIncome);
}

/** One income item waiting for review, or null. */
export async function selectPendingIncomeItem(
  userId: string,
  id: string,
): Promise<PendingIncome | null> {
  return (
    (await selectPendingIncomeList(userId)).find((p) => p.id === id) ?? null
  );
}

export async function countPendingIncome(userId: string): Promise<number> {
  const [row] = await db()`
    select count(*)::int as n from pending_income where user_id = ${userId}
  `;
  return Number(row?.n ?? 0);
}

const toMatch = (r: Row): IncomeDuplicateMatch => ({
  kind: r.kind === "pending" ? "pending" : "income",
  id: String(r.id),
  label: String(r.label),
  receivedOn: toDateString(r.received_on),
  amountCents: Number(r.amount_cents),
});

/**
 * A take-home entry, or income already waiting for review, on `receivedOn`
 * with the same amount. The payer isn't compared: a deposit and its e-Transfer
 * notice name it differently, so the same amount on the same day is enough
 * to ask.
 */
export async function selectIncomeDuplicateMatch(
  userId: string,
  receivedOn: string,
  amountCents: number,
): Promise<IncomeDuplicateMatch | null> {
  const rows = await db()`
    select * from (
      select 'income' as kind, i.id, i.label, i.received_on, i.amount_cents,
             i.created_at
      from income i
      where i.user_id = ${userId} and i.received_on = ${receivedOn}
        and i.amount_cents = ${amountCents}
      union all
      select 'pending', p.id, p.label, p.received_on, p.amount_cents,
             p.created_at
      from pending_income p
      where p.user_id = ${userId} and p.received_on = ${receivedOn}
        and p.amount_cents = ${amountCents}
    ) matches
    order by kind = 'income' desc, created_at desc
    limit 1
  `;
  return rows[0] ? toMatch(rows[0]) : null;
}

/**
 * Income (saved or waiting for review) already holding a receipt from this
 * email or file: re-sending the same e-Transfer email is a duplicate. A
 * content hash on both sides decides; otherwise the Message-ID does.
 */
export async function selectIncomeReceiptSourceMatch(
  userId: string,
  source: ReceiptSource,
): Promise<IncomeDuplicateMatch | null> {
  if (!source.messageId && !source.contentHash) return null;
  const rows = await db()`
    select * from (
      select 'income' as kind, i.id, i.label, i.received_on, i.amount_cents,
             i.created_at
      from income i
      join receipts r on r.id = i.receipt_id and r.user_id = i.user_id
      where i.user_id = ${userId}
        and case when ${source.contentHash}::text is not null
                      and r.content_hash is not null
                 then r.content_hash = ${source.contentHash}
                 else ${source.messageId}::text is not null
                      and r.email_message_id = ${source.messageId} end
      union all
      select 'pending', p.id, p.label, p.received_on, p.amount_cents,
             p.created_at
      from pending_income p
      where p.user_id = ${userId} and p.receipt is not null
        and case when ${source.contentHash}::text is not null
                      and p.receipt->>'content_hash' is not null
                 then p.receipt->>'content_hash' = ${source.contentHash}
                 else ${source.messageId}::text is not null
                      and p.receipt->>'email_message_id' = ${source.messageId} end
    ) found
    order by created_at desc
    limit 1
  `;
  return rows[0] ? toMatch(rows[0]) : null;
}

/** Whether `accountId` is one of this user's chequing or savings accounts. */
export async function isDepositAccount(
  userId: string,
  accountId: string,
): Promise<boolean> {
  const rows = await db()`
    select 1 from accounts
    where id = ${accountId} and user_id = ${userId}
      and type in ('chequing', 'savings')
  `;
  return rows.length > 0;
}

/**
 * Turns the item into a take-home entry for its month and removes it from
 * review, in one statement, so approving twice can never save it twice.
 * With `splitBillSeriesId` the entry is that split bill's share: it pays the
 * bill down instead of counting as take-home. With `splitExpenseId` it pays
 * the user back for that expense in the same way. An
 * attached receipt becomes a receipts row linked to the entry. The entry goes
 * into the item's account, or the primary chequing account when it names
 * none (or that account was deleted). Returns null when no row matched
 * (missing, already handled, or not this user's).
 */
export async function approvePendingIncome(
  userId: string,
  id: string,
  splitBillSeriesId: string | null = null,
  recurringId: string | null = null,
  splitExpenseId: string | null = null,
): Promise<{ incomeId: string } | null> {
  const rows = await db()`
    with taken as (
      delete from pending_income
      where id = ${id} and user_id = ${userId}
      returning user_id, received_on, to_char(received_on, 'YYYY-MM') as month,
                label, payer, amount_cents, account_id, source, receipt,
                bank_transaction_id,
                -- The bank's balance already has it from this moment on.
                (select b.as_of from bank_transactions b
                 where b.id = bank_transaction_id) as bank_as_of
    ),
    target_account as (
      select a.id
      from taken t
      join accounts a
        on a.user_id = t.user_id
       and (a.id = t.account_id or (t.account_id is null and a.is_primary))
      limit 1
    ),
    saved_receipt as (
      insert into receipts (user_id, merchant, purchased_on, subtotal_cents,
                            tax_cents, total_cents, raw_text, image_pathname,
                            file_pathname, file_kind, file_name, file_bytes,
                            email_subject, email_from, email_date,
                            email_message_id, content_hash, currency)
      select user_id, coalesce(receipt->>'merchant', payer),
             (receipt->>'purchased_on')::date,
             (receipt->>'subtotal_cents')::int, (receipt->>'tax_cents')::int,
             (receipt->>'total_cents')::int, receipt->>'raw_text',
             receipt->>'image_pathname', receipt->>'file_pathname',
             receipt->>'file_kind', receipt->>'file_name',
             (receipt->>'file_bytes')::int, receipt->>'email_subject',
             receipt->>'email_from', receipt->>'email_date',
             receipt->>'email_message_id', receipt->>'content_hash',
             receipt->>'currency'
      from taken
      where receipt is not null
      returning id
    ),
    unskipped as (
      delete from recurring_income_skips s
      using taken t
      where ${recurringId}::uuid is not null
        and s.recurring_id = ${recurringId}::uuid
        and s.month = t.month and s.user_id = ${userId}
    ),
    saved as (
      insert into income (user_id, month, label, amount_cents, received_on,
                          receipt_id, account_id, payer, source,
                          split_bill_id, split_expense_id, recurring_id,
                          bank_transaction_id, created_at)
      select t.user_id, t.month, t.label, t.amount_cents, t.received_on,
             (select id from saved_receipt limit 1),
             (select id from target_account),
             t.payer, t.source, ${splitBillSeriesId}::uuid,
             ${splitExpenseId}::uuid,
             -- Linked only while that paycheque has no entry this month.
             case when not exists (
               select 1 from income i
               where i.user_id = t.user_id and i.month = t.month
                 and i.recurring_id = ${recurringId}::uuid
             ) then ${recurringId}::uuid end,
             t.bank_transaction_id, coalesce(t.bank_as_of, now())
      from taken t
      returning id
    )
    select id from saved
  `;
  const [row] = rows;
  return row ? { incomeId: String(row.id) } : null;
}

/**
 * Approves the item by filling in the take-home entry `incomeId`, which the
 * user added by hand for a repeating paycheque (no account, no payer): it
 * takes the deposit's amount, day, account and payer, so the pay counts
 * once. A pay stub already on the entry stays its receipt; otherwise the
 * deposit's receipt becomes it, and `unusedFiles` lists the copies of the
 * deposit's receipt that weren't kept, for the caller to remove.
 * `created_at` moves to now, as a new entry's would, so the deposit reaches
 * its account's balance (or to when the bank reported it, as its balance
 * already has it). Null, changing nothing, when the item or that entry
 * no longer qualifies.
 */
export async function approvePendingIncomeInto(
  userId: string,
  id: string,
  incomeId: string,
): Promise<{ incomeId: string; unusedFiles: string[] } | null> {
  const rows = await db()`
    with target as (
      select id, receipt_id from income
      where id = ${incomeId} and user_id = ${userId}
        and recurring_id is not null
        and account_id is null and payer is null
    ),
    taken as (
      delete from pending_income
      where id = ${id} and user_id = ${userId}
        and exists (select 1 from target)
      returning user_id, received_on, to_char(received_on, 'YYYY-MM') as month,
                payer, amount_cents, account_id, source, receipt,
                bank_transaction_id,
                (select b.as_of from bank_transactions b
                 where b.id = bank_transaction_id) as bank_as_of
    ),
    target_account as (
      select a.id
      from taken t
      join accounts a
        on a.user_id = t.user_id
       and (a.id = t.account_id or (t.account_id is null and a.is_primary))
      limit 1
    ),
    saved_receipt as (
      insert into receipts (user_id, merchant, purchased_on, subtotal_cents,
                            tax_cents, total_cents, raw_text, image_pathname,
                            file_pathname, file_kind, file_name, file_bytes,
                            email_subject, email_from, email_date,
                            email_message_id, content_hash, currency)
      select user_id, coalesce(receipt->>'merchant', payer),
             (receipt->>'purchased_on')::date,
             (receipt->>'subtotal_cents')::int, (receipt->>'tax_cents')::int,
             (receipt->>'total_cents')::int, receipt->>'raw_text',
             receipt->>'image_pathname', receipt->>'file_pathname',
             receipt->>'file_kind', receipt->>'file_name',
             (receipt->>'file_bytes')::int, receipt->>'email_subject',
             receipt->>'email_from', receipt->>'email_date',
             receipt->>'email_message_id', receipt->>'content_hash',
             receipt->>'currency'
      from taken
      where receipt is not null
        and (select receipt_id from target) is null
      returning id
    ),
    unskipped as (
      delete from recurring_income_skips s
      using income i, taken t
      where i.id = ${incomeId} and s.recurring_id = i.recurring_id
        and s.month = t.month and s.user_id = ${userId}
    ),
    filled as (
      update income i
      set amount_cents = t.amount_cents, received_on = t.received_on,
          month = t.month, payer = t.payer, source = t.source,
          receipt_id = coalesce(i.receipt_id,
                                (select id from saved_receipt limit 1)),
          account_id = (select id from target_account),
          bank_transaction_id = t.bank_transaction_id,
          created_at = coalesce(t.bank_as_of, now())
      from taken t
      where i.id = ${incomeId} and i.user_id = ${userId}
      returning i.id
    )
    select f.id,
           case when (select receipt_id from target) is not null
                then t.receipt->>'image_pathname' end as unused_image,
           case when (select receipt_id from target) is not null
                then t.receipt->>'file_pathname' end as unused_file
    from filled f, taken t
  `;
  const [row] = rows;
  if (!row) return null;
  return {
    incomeId: String(row.id),
    unusedFiles: [row.unused_image, row.unused_file].filter(
      (p): p is string => typeof p === "string" && p !== "",
    ),
  };
}

/** Changes an item waiting for review. Returns false when no row matched. */
export async function updatePendingIncomeRow(
  userId: string,
  id: string,
  values: Pick<
    PendingIncomeValues,
    "receivedOn" | "label" | "payer" | "amountCents" | "accountId"
  >,
): Promise<boolean> {
  const rows = await db()`
    update pending_income
    set received_on = ${values.receivedOn}, label = ${values.label},
        payer = ${values.payer}, amount_cents = ${values.amountCents},
        account_id = ${values.accountId}
    where id = ${id} and user_id = ${userId}
    returning id
  `;
  return rows.length > 0;
}

/**
 * Removes the item without saving it and returns the copies its receipt had
 * (when any), so the caller can remove them from storage. Null when no row
 * matched (missing, or not this user's).
 */
export async function deletePendingIncome(
  userId: string,
  id: string,
): Promise<{
  imagePathname: string | null;
  filePathname: string | null;
} | null> {
  const [row] = await db()`
    delete from pending_income where id = ${id} and user_id = ${userId}
    returning receipt->>'image_pathname' as image_pathname,
              receipt->>'file_pathname' as file_pathname
  `;
  if (!row) return null;
  return {
    imagePathname: row.image_pathname ? String(row.image_pathname) : null,
    filePathname: row.file_pathname ? String(row.file_pathname) : null,
  };
}

/**
 * Saves `receipt` on income waiting for review (e.g. the pay stub for a
 * deposit a bank alert sent there), replacing the one it had. Returns the
 * copies it replaced, or false when no item matched.
 */
export async function setPendingIncomeReceipt(
  userId: string,
  id: string,
  receipt: ReceiptDetails,
): Promise<ReplacedFiles | false> {
  const rows = await db()`
    with old as (
      select receipt->>'image_pathname' as image,
             receipt->>'file_pathname' as file
      from pending_income
      where id = ${id} and user_id = ${userId}
    )
    update pending_income set receipt = ${receiptJson(receipt)}::jsonb
    where id = ${id} and user_id = ${userId}
    returning (select image from old) as old_image,
              (select file from old) as old_file
  `;
  const [row] = rows;
  if (!row) return false;
  return {
    replacedFiles: [row.old_image, row.old_file].filter(
      (p): p is string =>
        typeof p === "string" &&
        p !== "" &&
        p !== receipt.imagePathname &&
        p !== receipt.filePathname,
    ),
  };
}
