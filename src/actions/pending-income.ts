"use server";

import { runAction } from "@/actions/run-action";
import * as dal from "@/dal/pending-income";
import { idSchema } from "@/lib/schemas";
import {
  type TransferSource,
  transferSourceSchema,
} from "@/lib/transfer-matching";

/**
 * Saves the income as take-home for its month, with its receipt, or, with
 * `splitBillId`, as someone's share of that bill (it lowers the bill).
 */
export async function approvePendingIncome(
  id: string,
  splitBillId?: string | null,
) {
  return runAction(async () => {
    await dal.approveIncome(
      idSchema.parse(id),
      splitBillId ? idSchema.parse(splitBillId) : null,
    );
  });
}

/** Saves the income as money sent back for an expense (it lowers the expense). */
export async function approvePendingIncomeForExpense(
  id: string,
  expenseId: string,
) {
  return runAction(async () => {
    await dal.approveIncomeForExpense(
      idSchema.parse(id),
      idSchema.parse(expenseId),
    );
  });
}

/** Saves the income as a transfer from another of the user's accounts. */
export async function approvePendingIncomeAsTransfer(
  id: string,
  source: TransferSource,
) {
  return runAction(async () => {
    await dal.approveIncomeAsTransfer(
      idSchema.parse(id),
      transferSourceSchema.parse(source),
    );
  });
}

/** Throws the income away without saving it. */
export async function rejectPendingIncome(id: string) {
  return runAction(async () => {
    await dal.rejectIncome(idSchema.parse(id));
  });
}
