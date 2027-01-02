import "server-only";
import { selectExpensesAwaitingReceipt } from "@/db/bank-feed";
import { bestMatch, MATCH_WINDOW_DAYS } from "@/lib/bank-feed";
import { isCash } from "@/lib/expense-accounts";

/**
 * The expense a linked bank already added for the purchase on a receipt, when
 * it's clear which one it is and it has no receipt yet. Null otherwise. Used
 * for receipts scanned in Budget and ones AI apps send, so both land on the
 * bank's expense instead of adding a second one.
 */
export async function findBankExpenseFor(
  userId: string,
  purchase: {
    amountCents: number;
    date: string;
    description: string;
    merchant: string | null;
    /** The account it was paid from, when known. */
    accountId: string | null;
  },
) {
  if (isCash(purchase.accountId)) return null;
  const { amountCents, date, accountId } = purchase;
  const waiting = await selectExpensesAwaitingReceipt(userId, {
    amountCents,
    date,
    days: MATCH_WINDOW_DAYS,
    accountId,
  });
  return bestMatch(waiting, {
    amountCents,
    date,
    name: purchase.description,
    merchant: purchase.merchant,
  });
}
