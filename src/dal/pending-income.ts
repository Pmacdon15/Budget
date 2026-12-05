import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { ConflictError, NotFoundError } from "@/dal/errors";
import { selectFixedItem } from "@/db/fixed-items";
import {
  approvePendingIncome,
  approvePendingIncomeInto,
  deletePendingIncome,
  selectPendingIncomeItem,
  selectPendingIncomeList,
} from "@/db/pending-income";
import { selectRecurringCandidates } from "@/db/recurring-income";
import type { PendingIncome } from "@/lib/pending-income";
import { deleteReceiptImage } from "@/lib/receipt-store";
import {
  matchRecurringIncome,
  type RecurringMatch,
} from "@/lib/recurring-income";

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
 * that split bill, which lowers the bill instead.
 */
export async function approveIncome(id: string, splitBillId?: string | null) {
  const userId = await currentUserIdOrThrow();
  let series: string | null = null;
  if (splitBillId) {
    const bill = await selectFixedItem(userId, splitBillId);
    if (!bill) throw new NotFoundError("That bill no longer exists.");
    if (!bill.isSplit) {
      throw new ConflictError(
        `${bill.name} isn't split. Turn on splitting for it on the Fixed bills page first.`,
      );
    }
    series = bill.seriesId ?? bill.id;
  }
  if (series) {
    if (!(await approvePendingIncome(userId, id, series))) {
      throw new NotFoundError(GONE);
    }
    return;
  }
  // Like a fixed bill's payment: a deposit that is a repeating paycheque
  // counts as that paycheque for its month, filling in the one added by hand.
  const item = await selectPendingIncomeItem(userId, id);
  if (!item) throw new NotFoundError(GONE);
  const match = await recurringMatchFor(userId, item);
  if (match?.mergeIntoIncomeId) {
    const filled = await approvePendingIncomeInto(
      userId,
      id,
      match.mergeIntoIncomeId,
    );
    if (filled) {
      // The entry kept the pay stub the user attached: the deposit's copy goes.
      await Promise.all(filled.unusedFiles.map((p) => deleteReceiptImage(p)));
      return;
    }
  }
  if (!(await approvePendingIncome(userId, id, null, match?.recurringId))) {
    throw new NotFoundError(GONE);
  }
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
