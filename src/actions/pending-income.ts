"use server";

import { runAction } from "@/actions/run-action";
import * as dal from "@/dal/pending-income";
import { idSchema } from "@/lib/schemas";

/**
 * Saves the income as take-home for its month, with its receipt, or, with
 * `splitBillId`, as someone's share of that split bill (it lowers the bill).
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

/** Throws the income away without saving it. */
export async function rejectPendingIncome(id: string) {
  return runAction(async () => {
    await dal.rejectIncome(idSchema.parse(id));
  });
}
