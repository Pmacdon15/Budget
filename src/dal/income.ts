import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { NotFoundError } from "@/dal/errors";
import { linkRecordedDeposits } from "@/dal/recurring-income";
import {
  deleteIncomeRow,
  insertIncome,
  selectIncomeBetween,
  selectLatestIncome,
  updateIncomeRow,
} from "@/db/income";
import type { IncomeInput } from "@/lib/schemas";
import type { IncomeEntry } from "@/lib/types";

/* ---------- Reads ---------- */

/** The most recent take-home entry, used to prefill the next one. Deduplicated per request. */
export const getLatestIncome = cache(async (): Promise<IncomeEntry | null> => {
  const userId = await requireUserId();
  return selectLatestIncome(userId);
});

/** Take-home entries from month `from` to month `to`, including shares of split bills. */
export const getIncomeBetween = cache(
  async (from: string, to: string): Promise<IncomeEntry[]> => {
    const userId = await requireUserId();
    return selectIncomeBetween(userId, from, to);
  },
);

/* ---------- Writes ---------- */

const values = (input: IncomeInput) => ({
  month: input.month,
  label: input.label,
  amountCents: input.amount,
  receivedOn: input.receivedOn,
});

export async function createIncome(input: IncomeInput) {
  const userId = await currentUserIdOrThrow();
  await insertIncome(userId, values(input));
  await linkRecordedDeposits(userId, input.month);
}

export async function updateIncome(id: string, input: IncomeInput) {
  const userId = await currentUserIdOrThrow();
  const updated = await updateIncomeRow(userId, id, values(input));
  if (!updated) throw new NotFoundError();
  await linkRecordedDeposits(userId, input.month);
}

export async function deleteIncome(id: string) {
  const userId = await currentUserIdOrThrow();
  const deleted = await deleteIncomeRow(userId, id);
  if (!deleted) throw new NotFoundError();
}
