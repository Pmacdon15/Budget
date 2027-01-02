import "server-only";
import { db, type Row } from "@/db/client";
import { receiptKindOf } from "@/lib/receipt-files";
import type {
  RecurringCandidate,
  RecurringIncome,
} from "@/lib/recurring-income";

function toDateString(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/** Raw SQL for repeating take-home. Callers (the DAL) handle auth and rules. */

const toRecurring = (r: Row): RecurringIncome => ({
  id: r.id,
  label: r.label,
  amountCents: Number(r.amount_cents),
  startMonth: String(r.start_month),
  endMonth: r.end_month == null ? null : String(r.end_month),
});

/** Repeating paycheques active in `month`, with what happened to each that month. */
export async function selectRecurringForMonth(userId: string, month: string) {
  const rows = await db()`
    select r.id, r.label, r.amount_cents, r.start_month, r.end_month,
           i.amount_cents as added_cents, i.id as income_id,
           i.received_on, rc.id as receipt_id, rc.file_kind, rc.image_pathname,
           (s.recurring_id is not null) as skipped
    from recurring_income r
    left join income i
      on i.recurring_id = r.id and i.month = ${month} and i.user_id = r.user_id
    left join receipts rc on rc.id = i.receipt_id and rc.user_id = i.user_id
    left join recurring_income_skips s
      on s.recurring_id = r.id and s.month = ${month} and s.user_id = r.user_id
    where r.user_id = ${userId}
      and r.start_month <= ${month}
      and (r.end_month is null or r.end_month >= ${month})
    order by r.created_at asc
  `;
  return rows.map((r) => ({
    ...toRecurring(r),
    added:
      r.income_id == null
        ? null
        : {
            incomeId: String(r.income_id),
            amountCents: Number(r.added_cents),
            receivedOn: toDateString(r.received_on),
            receiptId: r.receipt_id == null ? null : String(r.receipt_id),
            receiptKind:
              r.receipt_id == null
                ? null
                : receiptKindOf({
                    fileKind: r.file_kind,
                    imagePathname: r.image_pathname,
                  }),
          },
    skipped: Boolean(r.skipped),
  }));
}

/**
 * Repeating paycheques active at any point from `from` to `to`, with the
 * months in that range each was added or skipped.
 */
export async function selectRecurringBetween(
  userId: string,
  from: string,
  to: string,
) {
  const rows = await db()`
    select r.id, r.label, r.amount_cents, r.start_month, r.end_month,
           coalesce((
             select array_agg(i.month) from income i
             where i.recurring_id = r.id and i.user_id = r.user_id
               and i.month between ${from} and ${to}
           ), '{}') as added_months,
           coalesce((
             select array_agg(s.month) from recurring_income_skips s
             where s.recurring_id = r.id and s.user_id = r.user_id
               and s.month between ${from} and ${to}
           ), '{}') as skipped_months
    from recurring_income r
    where r.user_id = ${userId}
      and r.start_month <= ${to}
      and (r.end_month is null or r.end_month >= ${from})
  `;
  return rows.map((r) => ({
    ...toRecurring(r),
    addedMonths: (r.added_months as string[]).map(String),
    skippedMonths: (r.skipped_months as string[]).map(String),
  }));
}

export async function selectRecurring(
  userId: string,
  id: string,
): Promise<RecurringIncome | null> {
  const [row] = await db()`
    select id, label, amount_cents, start_month, end_month
    from recurring_income
    where id = ${id} and user_id = ${userId}
  `;
  return row ? toRecurring(row) : null;
}

export async function insertRecurring(
  userId: string,
  values: { label: string; amountCents: number; startMonth: string },
) {
  await db()`
    insert into recurring_income (user_id, label, amount_cents, start_month)
    values (${userId}, ${values.label}, ${values.amountCents}, ${values.startMonth})
  `;
}

/** Changes the usual label and amount. Deposits already added keep theirs. */
export async function updateRecurringValues(
  userId: string,
  id: string,
  values: { label: string; amountCents: number },
) {
  await db()`
    update recurring_income
    set label = ${values.label}, amount_cents = ${values.amountCents}
    where id = ${id} and user_id = ${userId}
  `;
}

export async function setRecurringEndMonth(
  userId: string,
  id: string,
  endMonth: string,
) {
  await db()`
    update recurring_income set end_month = ${endMonth}
    where id = ${id} and user_id = ${userId}
  `;
}

/** Deposits it already became stay, unlinked (`on delete set null`). */
export async function deleteRecurringRow(userId: string, id: string) {
  await db()`delete from recurring_income where id = ${id} and user_id = ${userId}`;
}

/**
 * Adds the month's deposit, linked to its repeating paycheque, and clears any
 * skip for that month. Returns the new entry's id, or null when it was
 * already added.
 */
export async function insertRecurringDeposit(
  userId: string,
  item: RecurringIncome,
  values: { month: string; amountCents: number; receivedOn: string | null },
): Promise<string | null> {
  const [, inserted] = await db().transaction((sql) => [
    sql`
      delete from recurring_income_skips
      where recurring_id = ${item.id} and month = ${values.month} and user_id = ${userId}
    `,
    sql`
      insert into income (user_id, month, label, amount_cents, received_on, recurring_id)
      select ${userId}, ${values.month}, ${item.label}, ${values.amountCents},
             ${values.receivedOn}, ${item.id}
      where exists (
        select 1 from recurring_income r
        where r.id = ${item.id} and r.user_id = ${userId}
      )
      and not exists (
        select 1 from income
        where user_id = ${userId} and recurring_id = ${item.id} and month = ${values.month}
      )
      returning id
    `,
  ]);
  const [row] = inserted ?? [];
  return row ? String(row.id) : null;
}

export async function insertSkip(userId: string, id: string, month: string) {
  await db()`
    insert into recurring_income_skips (user_id, recurring_id, month)
    values (${userId}, ${id}, ${month})
    on conflict (recurring_id, month) do nothing
  `;
}

export async function deleteSkip(userId: string, id: string, month: string) {
  await db()`
    delete from recurring_income_skips
    where recurring_id = ${id} and month = ${month} and user_id = ${userId}
  `;
}

/**
 * Repeating paycheques active in `month`, each with the take-home entry
 * already added for it that month: what a deposit in that month may match.
 */
export async function selectRecurringCandidates(
  userId: string,
  month: string,
): Promise<RecurringCandidate[]> {
  const rows = await db()`
    select r.id, r.label, r.amount_cents, i.id as income_id,
           i.amount_cents as added_cents, i.received_on,
           exists (
             select 1 from recurring_income_skips s
             where s.recurring_id = r.id and s.month = ${month}
               and s.user_id = r.user_id
           ) as skipped,
           (i.account_id is null and i.payer is null) as placeholder
    from recurring_income r
    left join income i
      on i.recurring_id = r.id and i.month = ${month} and i.user_id = r.user_id
    where r.user_id = ${userId}
      and r.start_month <= ${month}
      and (r.end_month is null or r.end_month >= ${month})
    order by r.created_at asc
  `;
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    amountCents: Number(r.amount_cents),
    added: r.income_id
      ? {
          incomeId: String(r.income_id),
          placeholder: Boolean(r.placeholder),
          amountCents: Number(r.added_cents),
          receivedOn: toDateString(r.received_on),
        }
      : null,
    skipped: Boolean(r.skipped),
  }));
}

/** Take-home in `month` that isn't a repeating paycheque or a share of a split yet, oldest first. */
export async function selectUnlinkedDeposits(userId: string, month: string) {
  const rows = await db()`
    select id, label, payer, amount_cents, received_on
    from income
    where user_id = ${userId} and month = ${month} and recurring_id is null
      and split_bill_id is null and split_expense_id is null
    order by received_on asc nulls last, created_at asc
  `;
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    payer: r.payer == null ? null : String(r.payer),
    amountCents: Number(r.amount_cents),
    receivedOn: toDateString(r.received_on),
  }));
}

/** Makes a recorded deposit the paycheque's for its month, unless it has one. */
export async function linkDeposit(
  userId: string,
  recurringId: string,
  incomeId: string,
) {
  await db()`
    update income i set recurring_id = r.id
    from recurring_income r
    where i.id = ${incomeId} and i.user_id = ${userId}
      and i.recurring_id is null
      and r.id = ${recurringId} and r.user_id = ${userId}
      and not exists (
        select 1 from income x
        where x.recurring_id = r.id and x.month = i.month
      )
  `;
}

/** The usual amount becomes what the paycheque's latest month actually paid. */
export async function followLatestDeposit(userId: string, recurringId: string) {
  await db()`
    update recurring_income r set amount_cents = latest.amount_cents
    from (
      select amount_cents from income
      where recurring_id = ${recurringId} and user_id = ${userId}
      order by month desc
      limit 1
    ) latest
    where r.id = ${recurringId} and r.user_id = ${userId}
  `;
}
