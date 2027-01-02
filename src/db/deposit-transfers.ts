import "server-only";
import { db } from "@/db/client";
import type { TransferSource, Withdrawal } from "@/lib/transfer-matching";

/**
 * Raw SQL for deposits on Review that were moved from another of the user's
 * accounts. Callers handle auth.
 */

/**
 * Money that left the user's accounts from `from` to `to`, in one of these
 * amounts. Left out: cash, unpaid, a fixed bill's payment, an expense someone
 * paid a share of and part of a split receipt, as those were surely spent.
 * `saveDepositAsTransfer` applies the same rules again when saving.
 */
export async function selectWithdrawals(
  userId: string,
  from: string,
  to: string,
  amounts: number[],
): Promise<Withdrawal[]> {
  const rows = await db()`
    with wanted as (
      select distinct value::bigint as amount_cents
      from jsonb_array_elements_text(${JSON.stringify(amounts)}::jsonb)
    ),
    main as (
      select id from accounts where user_id = ${userId} and is_primary
    ),
    found as (
      select 'expense' as kind, e.id,
             coalesce(e.account_id, (select id from main)) as account_id,
             e.spent_on as day, e.amount_cents::bigint as amount_cents,
             e.description as label, r.merchant, t.name as bank_name,
             e.receipt_id is not null as has_receipt, null::uuid as to_id
      from expenses e
      left join receipts r on r.id = e.receipt_id and r.user_id = e.user_id
      left join bank_transactions t on t.id = e.bank_transaction_id
      where e.user_id = ${userId} and not e.paid_cash and not e.unpaid
        and not exists (select 1 from fixed_item_payments p
                        where p.expense_id = e.id)
        and not exists (select 1 from income i where i.split_expense_id = e.id)
        and not exists (select 1 from expenses o
                        where o.receipt_id = e.receipt_id and o.id <> e.id)
      union all
      select 'pending', p.id, coalesce(p.account_id, (select id from main)),
             p.spent_on, p.amount_cents, p.description, p.merchant, null,
             p.receipt is not null, null
      from pending_expenses p
      where p.user_id = ${userId} and not p.paid_cash and not p.unpaid
        and p.fixed_item_id is null
      union all
      select 'bank', t.id, b.account_id, t.posted_on, t.amount_cents,
             coalesce(t.merchant, t.name), t.merchant, t.name, false, null
      from bank_transactions t
      join bank_accounts b on b.id = t.bank_account_id
      where t.user_id = ${userId} and t.outcome = 'waiting' and not t.pending
      union all
      select 'transfer', t.id, t.from_account_id, t.transferred_on,
             t.amount_cents, coalesce(t.description, 'Recorded transfer'),
             null, null, false, t.to_account_id
      from account_transfers t
      where t.user_id = ${userId} and t.to_bank_transaction_id is null
        and t.to_account_id is not null
    )
    select f.kind, f.id, f.account_id, a.name as account_name,
           to_char(f.day, 'YYYY-MM-DD') as date, f.amount_cents, f.label,
           f.merchant, f.bank_name, f.has_receipt, f.to_id
    from found f
    join wanted using (amount_cents)
    join accounts a on a.id = f.account_id and a.user_id = ${userId}
    where f.day between ${from}::date and ${to}::date
    order by f.day, f.id
  `;
  return rows.map((r) => ({
    kind: r.kind as Withdrawal["kind"],
    id: String(r.id),
    accountId: String(r.account_id),
    accountName: String(r.account_name),
    toAccountId: r.to_id == null ? null : String(r.to_id),
    date: String(r.date),
    amountCents: Number(r.amount_cents),
    label: String(r.label),
    names: [r.label, r.merchant, r.bank_name].filter((n) => n != null),
    hasReceipt: Boolean(r.has_receipt),
  }));
}

/**
 * Takes the deposit off Review and records it as a transfer, in one
 * statement, so saving twice can never move the money twice. The withdrawal
 * it came from stops being spending: its expense is removed, and a transfer
 * already recorded is kept instead of adding another.
 *
 * Bank transactions stay tied to the transfer. Their bank's balance already
 * has them, so the transfer is dated no later than that.
 *
 * Returns the receipt copies nothing uses any more, for the caller to remove.
 * Null, changing nothing, when the deposit or the withdrawal is gone or
 * changed, or both sides are the same account.
 */
export async function saveDepositAsTransfer(
  userId: string,
  id: string,
  source: TransferSource,
): Promise<{ unusedFiles: string[] } | null> {
  const picked = "withdrawal" in source ? source.withdrawal : null;
  const kind = picked?.kind ?? "account";
  const sourceId =
    "withdrawal" in source ? source.withdrawal.id : source.fromAccountId;
  const rows = await db()`
    with main as (
      select id from accounts where user_id = ${userId} and is_primary
    ),
    item as (
      select p.id, p.amount_cents::bigint as amount_cents,
             coalesce(p.account_id, (select id from main)) as to_id
      from pending_income p
      where p.id = ${id} and p.user_id = ${userId}
    ),
    origin as (
      select a.id as account_id, null::uuid as bank_id, null::date as day,
             null::text as label, null::uuid as receipt_id,
             null::jsonb as receipt
      from accounts a
      where ${kind}::text = 'account' and a.id = ${sourceId}::uuid
        and a.user_id = ${userId}
      union all
      select coalesce(e.account_id, (select id from main)),
             e.bank_transaction_id, e.spent_on, e.description, e.receipt_id,
             null
      from expenses e
      join item on item.amount_cents = e.amount_cents
      where ${kind}::text = 'expense' and e.id = ${sourceId}::uuid
        and e.user_id = ${userId} and not e.paid_cash and not e.unpaid
        and not exists (select 1 from fixed_item_payments p
                        where p.expense_id = e.id)
        and not exists (select 1 from income i where i.split_expense_id = e.id)
        and not exists (select 1 from expenses o
                        where o.receipt_id = e.receipt_id and o.id <> e.id)
      union all
      select coalesce(p.account_id, (select id from main)),
             p.bank_transaction_id, p.spent_on, p.description, null, p.receipt
      from pending_expenses p
      join item on item.amount_cents = p.amount_cents
      where ${kind}::text = 'pending' and p.id = ${sourceId}::uuid
        and p.user_id = ${userId} and not p.paid_cash and not p.unpaid
        and p.fixed_item_id is null
      union all
      select b.account_id, t.id, t.posted_on, coalesce(t.merchant, t.name),
             null, null
      from bank_transactions t
      join bank_accounts b on b.id = t.bank_account_id
      join item on item.amount_cents = t.amount_cents
      where ${kind}::text = 'bank' and t.id = ${sourceId}::uuid
        and t.user_id = ${userId} and t.outcome = 'waiting' and not t.pending
      union all
      select t.from_account_id, t.from_bank_transaction_id, t.transferred_on,
             t.description, null, null
      from account_transfers t
      join item on item.amount_cents = t.amount_cents
               and item.to_id = t.to_account_id
      where ${kind}::text = 'transfer' and t.id = ${sourceId}::uuid
        and t.user_id = ${userId} and t.to_bank_transaction_id is null
    ),
    taken as (
      delete from pending_income p
      using item, origin o
      where p.id = item.id and p.user_id = ${userId}
        and o.account_id is not null and item.to_id is not null
        and o.account_id <> item.to_id
      returning p.received_on, p.label, p.amount_cents, p.source, p.client,
                p.receipt, p.bank_transaction_id as in_bank_id, item.to_id,
                o.account_id as from_id, o.bank_id as out_bank_id, o.day,
                o.label as out_label, o.receipt_id as out_receipt_id,
                o.receipt as out_receipt
    ),
    banked as (
      update bank_transactions b set outcome = 'transfer'
      from taken t
      where b.user_id = ${userId} and b.id in (t.in_bank_id, t.out_bank_id)
      returning b.as_of
    ),
    added as (
      insert into account_transfers (user_id, from_account_id, to_account_id,
                                     amount_cents, transferred_on, description,
                                     source, client, from_bank_transaction_id,
                                     to_bank_transaction_id, created_at)
      select ${userId}, t.from_id, t.to_id, t.amount_cents,
             coalesce(t.day, t.received_on), coalesce(t.out_label, t.label),
             t.source, t.client, t.out_bank_id, t.in_bank_id,
             coalesce((select min(as_of) from banked), now())
      from taken t
      where ${kind}::text <> 'transfer'
    ),
    linked as (
      update account_transfers a
      set to_bank_transaction_id = t.in_bank_id,
          created_at = least(a.created_at, (select min(as_of) from banked))
      from taken t
      where ${kind}::text = 'transfer' and a.id = ${sourceId}::uuid
        and a.user_id = ${userId}
    ),
    gone_expense as (
      delete from expenses e using taken t
      where ${kind}::text = 'expense' and e.id = ${sourceId}::uuid
        and e.user_id = ${userId}
    ),
    gone_pending as (
      delete from pending_expenses p using taken t
      where ${kind}::text = 'pending' and p.id = ${sourceId}::uuid
        and p.user_id = ${userId}
    ),
    gone_receipt as (
      delete from receipts r using taken t
      where r.id = t.out_receipt_id and r.user_id = ${userId}
      returning r.image_pathname, r.file_pathname
    )
    select t.receipt->>'image_pathname' as in_image,
           t.receipt->>'file_pathname' as in_file,
           t.out_receipt->>'image_pathname' as pending_image,
           t.out_receipt->>'file_pathname' as pending_file,
           (select image_pathname from gone_receipt) as out_image,
           (select file_pathname from gone_receipt) as out_file
    from taken t
  `;
  const [row] = rows;
  if (!row) return null;
  return {
    unusedFiles: [
      ...new Set(
        Object.values(row).filter(
          (p): p is string => typeof p === "string" && p !== "",
        ),
      ),
    ],
  };
}
