import "server-only";
import { db } from "@/db/client";
import { MATCH_WINDOW_DAYS } from "@/lib/bank-feed";
import type {
  DuplicateCheck,
  DuplicateExpense,
} from "@/lib/duplicate-expenses";

/** Raw SQL for the duplicate check. The DAL supplies the signed-in user. */

/**
 * The newest of this user's expenses on `spentOn` whose total is `amountCents`
 * and whose description or receipt merchant matches (ignoring case and
 * surrounding spaces). The parts of a split receipt are added together, so a
 * receipt scanned twice is caught even when it was split. A charge the bank
 * brought in matches on its amount within a few days.
 */
export async function selectDuplicateExpense(
  userId: string,
  check: DuplicateCheck,
): Promise<DuplicateExpense | null> {
  const description = check.description.trim().toLowerCase();
  const merchant = check.merchant?.trim().toLowerCase() || null;
  const rows = await db()`
    select min(e.description) as description,
           sum(e.amount_cents)::int as amount_cents,
           bool_or(e.receipt_id is not null) as scanned,
           bool_or(e.bank_transaction_id is not null) as from_bank,
           to_char(min(e.spent_on), 'YYYY-MM-DD') as spent_on
    from expenses e
    left join receipts r on r.id = e.receipt_id and r.user_id = e.user_id
    where e.user_id = ${userId}
      and (e.spent_on = ${check.spentOn}
           or (e.bank_transaction_id is not null
               and abs(e.spent_on - ${check.spentOn}::date) <= ${MATCH_WINDOW_DAYS}))
    group by coalesce(e.receipt_id, e.id)
    having sum(e.amount_cents) = ${check.amountCents}
       -- Banks name shops their own way, so for theirs the amount is enough.
       and (bool_or(e.bank_transaction_id is not null)
            or bool_or(lower(btrim(e.description)) = ${description})
            or bool_or(lower(btrim(r.merchant)) = ${merchant}))
    order by max(e.created_at) desc
    limit 1
  `;
  const [row] = rows;
  if (!row) return null;
  return {
    description: row.description,
    spentOn: String(row.spent_on),
    amountCents: Number(row.amount_cents),
    scanned: Boolean(row.scanned),
    ...(row.from_bank ? { fromBank: true } : {}),
  };
}
