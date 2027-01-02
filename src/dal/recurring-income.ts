import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { NotFoundError } from "@/dal/errors";
import {
  deleteRecurringRow,
  deleteSkip,
  followLatestDeposit,
  insertRecurring,
  insertRecurringDeposit,
  insertSkip,
  linkDeposit,
  selectRecurring,
  selectRecurringBetween,
  selectRecurringCandidates,
  selectRecurringForMonth,
  selectUnlinkedDeposits,
  setRecurringEndMonth,
  updateRecurringValues,
} from "@/db/recurring-income";
import { addMonths } from "@/lib/month";
import {
  isActiveIn,
  pairRecordedDeposits,
  type RecordRecurringIncomeInput,
  type RecurringIncome,
  type RecurringIncomeForMonth,
  type RecurringIncomeHistory,
  type RecurringIncomeInput,
  type RecurringMonthInput,
} from "@/lib/recurring-income";

/* ---------- Reads ---------- */

/** The signed-in user's repeating paycheques for `month`, and whether each was added or skipped. */
export const getRecurringIncomeForMonth = cache(
  async (month: string): Promise<RecurringIncomeForMonth[]> => {
    const userId = await requireUserId();
    const rows = await selectRecurringForMonth(userId, month);
    return rows.map(({ added, skipped, ...item }) => ({
      ...item,
      status: added
        ? { state: "added", ...added }
        : skipped
          ? { state: "skipped" }
          : { state: "expected" },
    }));
  },
);

/** The signed-in user's repeating paycheques active from `from` to `to`, with what happened each month. */
export const getRecurringIncomeBetween = cache(
  async (from: string, to: string): Promise<RecurringIncomeHistory[]> => {
    const userId = await requireUserId();
    return selectRecurringBetween(userId, from, to);
  },
);

/* ---------- Writes ---------- */

async function ownRecurring(
  userId: string,
  id: string,
): Promise<RecurringIncome> {
  const item = await selectRecurring(userId, id);
  if (!item) throw new NotFoundError();
  return item;
}

/**
 * Links take-home already recorded in `month` to the repeating paycheques it
 * is, whose usual amount follows it. Run after either side changes, so the
 * user never has to add pay that's already there.
 */
export async function linkRecordedDeposits(userId: string, month: string) {
  const candidates = await selectRecurringCandidates(userId, month);
  if (!candidates.some((c) => !c.added && !c.skipped)) return;
  const pairs = pairRecordedDeposits(
    candidates,
    await selectUnlinkedDeposits(userId, month),
  );
  for (const { recurringId, incomeId } of pairs) {
    await linkDeposit(userId, recurringId, incomeId);
    await followLatestDeposit(userId, recurringId);
  }
}

/** Starts a repeating paycheque from `input.month`. */
export async function createRecurringIncome(input: RecurringIncomeInput) {
  const userId = await currentUserIdOrThrow();
  await insertRecurring(userId, {
    label: input.label,
    amountCents: input.amount,
    startMonth: input.month,
  });
  await linkRecordedDeposits(userId, input.month);
}

/** Changes the usual name and amount. Deposits already added keep what they were. */
export async function updateRecurringIncome(
  id: string,
  input: RecurringIncomeInput,
) {
  const userId = await currentUserIdOrThrow();
  await ownRecurring(userId, id);
  await updateRecurringValues(userId, id, {
    label: input.label,
    amountCents: input.amount,
  });
}

/**
 * Stops expecting it from `fromMonth` on (or removes it, if it started then).
 * Deposits already added are real take-home and stay.
 */
export async function stopRecurringIncome(id: string, fromMonth: string) {
  const userId = await currentUserIdOrThrow();
  const item = await ownRecurring(userId, id);
  if (item.startMonth >= fromMonth) {
    await deleteRecurringRow(userId, id);
  } else {
    await setRecurringEndMonth(userId, id, addMonths(fromMonth, -1));
  }
}

/** Adds this month's deposit at the amount that actually landed. Returns the new entry's id. */
export async function recordRecurringIncome(
  input: RecordRecurringIncomeInput,
): Promise<string> {
  const userId = await currentUserIdOrThrow();
  const item = await ownRecurring(userId, input.recurringId);
  if (!isActiveIn(item, input.month)) throw new NotFoundError();
  const added = await insertRecurringDeposit(userId, item, {
    month: input.month,
    amountCents: input.amount,
    receivedOn: input.receivedOn,
  });
  if (!added) {
    throw new NotFoundError(
      "That paycheque was already added for this month. Edit it in the list instead.",
    );
  }
  return added;
}

export async function skipRecurringIncome(input: RecurringMonthInput) {
  const userId = await currentUserIdOrThrow();
  const item = await ownRecurring(userId, input.recurringId);
  if (!isActiveIn(item, input.month)) throw new NotFoundError();
  await insertSkip(userId, item.id, input.month);
}

export async function unskipRecurringIncome(input: RecurringMonthInput) {
  const userId = await currentUserIdOrThrow();
  const item = await ownRecurring(userId, input.recurringId);
  await deleteSkip(userId, item.id, input.month);
}
