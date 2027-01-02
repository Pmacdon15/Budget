import "server-only";
import { currentUserIdOrThrow } from "@/dal/auth";
import { findBankExpenseFor } from "@/dal/bank-receipts";
import { selectDuplicateExpense } from "@/db/duplicate-expenses";
import type { DuplicateCheck } from "@/lib/duplicate-expenses";

/** One of the signed-in user's saved expenses that looks like `check`, or null. */
export async function findDuplicateExpense(check: DuplicateCheck) {
  const userId = await currentUserIdOrThrow();
  // createExpense puts the receipt on that one, so there's nothing to warn of.
  if (
    check.receipt &&
    (await findBankExpenseFor(userId, {
      amountCents: check.amountCents,
      date: check.spentOn,
      description: check.description,
      merchant: check.merchant,
      accountId: check.receipt.accountId,
    }))
  ) {
    return null;
  }
  return selectDuplicateExpense(userId, check);
}
