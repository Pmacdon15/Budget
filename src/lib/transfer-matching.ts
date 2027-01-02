import { z } from "zod";
import { daysBetween, MATCH_WINDOW_DAYS } from "@/lib/bank-feed";

/*
 * Deposits on Review that are really money moved from another of the user's
 * own accounts. Each is matched to the withdrawal it came from: an expense
 * (from a bank, an email or an uploaded receipt), an expense still on Review,
 * a bank transaction waiting for its other half, or a transfer already
 * recorded. Shared by browser and server.
 */

const WITHDRAWAL_KINDS = ["expense", "pending", "bank", "transfer"] as const;

/** Money that left one of the user's accounts, which a deposit may be. */
export type Withdrawal = {
  kind: (typeof WITHDRAWAL_KINDS)[number];
  id: string;
  accountId: string;
  accountName: string;
  /** Where a transfer already recorded went. Null: not known. */
  toAccountId: string | null;
  /** YYYY-MM-DD. */
  date: string;
  amountCents: number;
  label: string;
  /** Everything it's called: the description, the shop, the bank's text. */
  names: string[];
  /** Saving the transfer removes its receipt with it. */
  hasReceipt: boolean;
};

type Deposit = {
  id: string;
  receivedOn: string;
  amountCents: number;
  /** Null: the primary chequing account. */
  accountId: string | null;
};

/**
 * How a withdrawal that could be a move between accounts reads. A plain
 * "Interac" isn't one: banks write it on debit purchases too.
 */
const MOVED =
  /\b(e-?\s?(transfer|tfr|trf)|virement|transfer|tfr|trsf|withdrawal|withdraw|retrait|atm|abm|cheque|chq)\b|\bw\/d\b/i;

const isLikely = (w: Withdrawal) =>
  w.kind === "bank" ||
  w.kind === "transfer" ||
  w.names.some((name) => MOVED.test(name));

const daysApart = (deposit: Deposit, w: Withdrawal) =>
  Math.abs(daysBetween(w.date, deposit.receivedOn));

/** The withdrawals `deposit` could be, the likeliest first. */
export function withdrawalsFor(
  deposit: Deposit,
  withdrawals: Withdrawal[],
  primaryAccountId: string | null,
): Withdrawal[] {
  const into = deposit.accountId ?? primaryAccountId;
  return withdrawals
    .filter(
      (w) =>
        w.amountCents === deposit.amountCents &&
        w.accountId !== into &&
        (w.toAccountId === null || w.toAccountId === into) &&
        daysApart(deposit, w) <= MATCH_WINDOW_DAYS,
    )
    .sort(
      (a, b) =>
        Number(isLikely(b)) - Number(isLikely(a)) ||
        daysApart(deposit, a) - daysApart(deposit, b) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * Deposit id → the withdrawal it looks like. An equal amount alone could be a
 * coincidence (a $50 shop and a $50 deposit), so the withdrawal must also read
 * like moved money. The closest days pair first, and none is used twice.
 */
export function suggestTransfers(
  deposits: Deposit[],
  withdrawals: Withdrawal[],
  primaryAccountId: string | null,
): Map<string, Withdrawal> {
  const pairs = deposits
    .flatMap((deposit) =>
      withdrawalsFor(deposit, withdrawals, primaryAccountId)
        .filter(isLikely)
        .map((w) => ({ deposit, w, days: daysApart(deposit, w) })),
    )
    .sort((a, b) => a.days - b.days);
  const suggested = new Map<string, Withdrawal>();
  const used = new Set<string>();
  for (const { deposit, w } of pairs) {
    if (suggested.has(deposit.id) || used.has(w.id)) continue;
    suggested.set(deposit.id, w);
    used.add(w.id);
  }
  return suggested;
}

/** Where the money came from: a withdrawal in Budget, or only the account. */
export const transferSourceSchema = z.union([
  z.object({
    withdrawal: z.object({ kind: z.enum(WITHDRAWAL_KINDS), id: z.uuid() }),
  }),
  z.object({ fromAccountId: z.uuid("Pick an account.") }),
]);
export type TransferSource = z.infer<typeof transferSourceSchema>;
