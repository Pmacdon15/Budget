import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { ConflictError, NotFoundError } from "@/dal/errors";
import {
  saveDepositAsTransfer,
  selectWithdrawals,
} from "@/db/deposit-transfers";
import { selectExpenseById, selectExpensesBetween } from "@/db/expenses";
import { selectFixedItem } from "@/db/fixed-items";
import { selectIncomeBetween } from "@/db/income";
import {
  approvePendingIncome,
  approvePendingIncomeInto,
  deletePendingIncome,
  selectPendingIncomeItem,
  selectPendingIncomeList,
} from "@/db/pending-income";
import {
  followLatestDeposit,
  selectRecurringCandidates,
} from "@/db/recurring-income";
import { MATCH_WINDOW_DAYS } from "@/lib/bank-feed";
import type { PendingIncome } from "@/lib/pending-income";
import { deleteReceiptImage } from "@/lib/receipt-store";
import {
  matchRecurringIncome,
  type RecurringMatch,
} from "@/lib/recurring-income";
import type { TransferSource } from "@/lib/transfer-matching";

/*
 * The Review page's side of income an AI submitted (an e-Transfer someone
 * sent the user, a deposit), for the signed-in user. The MCP server adds it
 * (src/mcp/income-tools.ts). Approving makes it a take-home entry for its
 * month, with its receipt, deposited into its account.
 */

export const getPendingIncome = cache(async () => {
  const userId = await requireUserId();
  const items = await selectPendingIncomeList(userId);
  const byMonth = new Map<
    string,
    Awaited<ReturnType<typeof selectRecurringCandidates>>
  >();
  for (const month of new Set(items.map((i) => i.receivedOn.slice(0, 7)))) {
    byMonth.set(month, await selectRecurringCandidates(userId, month));
  }
  return items.map((item) => {
    const match = matchRecurringIncome(
      byMonth.get(item.receivedOn.slice(0, 7)) ?? [],
      item,
    );
    return {
      ...item,
      recurringMatch: match
        ? { label: match.label, fillsIn: match.mergeIntoIncomeId !== null }
        : null,
    };
  });
});

/** The repeating paycheque this deposit is, if any (see matchRecurringIncome). */
export async function recurringMatchFor(
  userId: string,
  item: Pick<PendingIncome, "receivedOn" | "payer" | "label" | "amountCents">,
): Promise<RecurringMatch | null> {
  return matchRecurringIncome(
    await selectRecurringCandidates(userId, item.receivedOn.slice(0, 7)),
    item,
  );
}

const GONE = "That item was already handled. Refresh to see what's left.";

/**
 * Saves the item as take-home, or, with `splitBillId`, as someone's share of
 * that bill, which lowers the bill instead. The bill needn't be set up as
 * split: someone can chip in once for any bill.
 */
export async function approveIncome(id: string, splitBillId?: string | null) {
  const userId = await currentUserIdOrThrow();
  let series: string | null = null;
  if (splitBillId) {
    const bill = await selectFixedItem(userId, splitBillId);
    if (!bill) throw new NotFoundError("That bill no longer exists.");
    series = bill.seriesId ?? bill.id;
  }
  if (series) {
    if (!(await approvePendingIncome(userId, id, series))) {
      throw new NotFoundError(GONE);
    }
    return;
  }
  const item = await selectPendingIncomeItem(userId, id);
  if (!item) throw new NotFoundError(GONE);
  await saveAsTakeHome(userId, id, await recurringMatchFor(userId, item));
}

/**
 * Saves `userId`'s item as take-home. Like a fixed bill's payment, a deposit
 * that is a repeating paycheque counts as that paycheque for its month,
 * filling in the one added by hand, and its usual amount follows the deposit.
 */
export async function saveAsTakeHome(
  userId: string,
  id: string,
  match: RecurringMatch | null,
): Promise<void> {
  if (match?.mergeIntoIncomeId) {
    const filled = await approvePendingIncomeInto(
      userId,
      id,
      match.mergeIntoIncomeId,
    );
    if (filled) {
      // The entry kept the pay stub the user attached: the deposit's copy goes.
      await Promise.all(filled.unusedFiles.map((p) => deleteReceiptImage(p)));
      await followLatestDeposit(userId, match.recurringId);
      return;
    }
  }
  if (!(await approvePendingIncome(userId, id, null, match?.recurringId))) {
    throw new NotFoundError(GONE);
  }
  if (match) await followLatestDeposit(userId, match.recurringId);
}

/**
 * Saves the item as money sent back for one of the user's expenses, which
 * then costs only the rest.
 */
export async function approveIncomeForExpense(id: string, expenseId: string) {
  const userId = await currentUserIdOrThrow();
  const expense = await selectExpenseById(userId, expenseId);
  if (!expense) throw new NotFoundError("That expense no longer exists.");
  if (expense.fixedItemId) {
    throw new ConflictError(
      `${expense.description} paid a fixed bill. Split the bill instead.`,
    );
  }
  if (!(await approvePendingIncome(userId, id, null, null, expense.id))) {
    throw new NotFoundError(GONE);
  }
}

/**
 * The expenses a payment could be someone's share of, and the money already
 * received, `from` to `to` (months).
 */
export async function getSplitHistory(from: string, to: string) {
  const userId = await requireUserId();
  const [expenses, income] = await Promise.all([
    selectExpensesBetween(userId, from, to),
    selectIncomeBetween(userId, from, to),
  ]);
  return { expenses, income };
}

const shiftDay = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The withdrawals any of these deposits could have come from. */
export async function getWithdrawalsFor(
  deposits: Pick<PendingIncome, "receivedOn" | "amountCents">[],
) {
  const userId = await requireUserId();
  const days = deposits.map((d) => d.receivedOn).sort();
  const [first, last] = [days[0], days.at(-1)];
  if (!first || !last) return [];
  return selectWithdrawals(
    userId,
    shiftDay(first, -MATCH_WINDOW_DAYS),
    shiftDay(last, MATCH_WINDOW_DAYS),
    deposits.map((d) => d.amountCents),
  );
}

/**
 * Saves the item as money moved from another of the user's accounts, so it's
 * neither take-home nor, on the other side, spending.
 */
export async function approveIncomeAsTransfer(
  id: string,
  source: TransferSource,
) {
  const userId = await currentUserIdOrThrow();
  const saved = await saveDepositAsTransfer(userId, id, source);
  if (!saved) {
    throw new ConflictError(
      "That deposit or withdrawal has changed. Refresh and pick again.",
    );
  }
  await Promise.all(saved.unusedFiles.map((p) => deleteReceiptImage(p)));
}

export async function rejectIncome(id: string) {
  const userId = await currentUserIdOrThrow();
  const deleted = await deletePendingIncome(userId, id);
  if (!deleted) {
    throw new NotFoundError(GONE);
  }
  if (deleted.imagePathname) await deleteReceiptImage(deleted.imagePathname);
  if (deleted.filePathname && deleted.filePathname !== deleted.imagePathname) {
    await deleteReceiptImage(deleted.filePathname);
  }
}
