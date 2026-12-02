import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { ConflictError, NotFoundError } from "@/dal/errors";
import { selectFixedItem } from "@/db/fixed-items";
import {
  approvePendingIncome,
  deletePendingIncome,
  selectPendingIncomeList,
} from "@/db/pending-income";
import { deleteReceiptImage } from "@/lib/receipt-store";

/*
 * The Review page's side of income an AI submitted (an e-Transfer someone
 * sent the user, a deposit), for the signed-in user. The MCP server adds it
 * (src/mcp/income-tools.ts). Approving makes it a take-home entry for its
 * month, with its receipt, deposited into its account.
 */

export const getPendingIncome = cache(async () => {
  const userId = await requireUserId();
  return selectPendingIncomeList(userId);
});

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
  if (!(await approvePendingIncome(userId, id, series))) {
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
