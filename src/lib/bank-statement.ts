import { isDebtType } from "@/lib/accounts";
import type { BankAccountType } from "@/lib/bank-feed";
import { addMonths, currentMonth, monthOfDate } from "@/lib/month";

/*
 * A month of a linked account, made from what the bank reported. Canadian
 * banks don't share their own statement PDFs through Plaid. The balances are
 * worked back from the bank's balance now.
 */

export type BankMonth = {
  institutionName: string;
  name: string;
  mask: string | null;
  type: BankAccountType;
  balanceCents: number | null;
  /** What left the account after the month. Money in counts against it. */
  laterCents: number;
  since: string | null;
  /** Oldest first. Positive is money out. */
  transactions: { date: string; name: string; amountCents: number }[];
};

export type BankStatement = Pick<
  BankMonth,
  "institutionName" | "name" | "mask" | "transactions"
> & {
  month: string;
  debt: boolean;
  /** What's in the account, or owed on it. Null when the bank gave none. */
  openingCents: number | null;
  closingCents: number | null;
  outCents: number;
  inCents: number;
  /** The first day covered, when the bank's history starts mid-month. */
  startsOn: string | null;
};

/** The finished months an account has a statement for, newest first. */
export function statementMonths(
  since: string | null,
  now = new Date(),
): string[] {
  if (!since) return [];
  const months: string[] = [];
  const first = monthOfDate(since);
  for (
    let m = addMonths(currentMonth(now), -1);
    m >= first;
    m = addMonths(m, -1)
  ) {
    months.push(m);
  }
  return months;
}

/** Null for a month the bank's history doesn't reach, or that isn't over. */
export function planBankStatement(
  data: BankMonth,
  month: string,
  now = new Date(),
): BankStatement | null {
  if (!statementMonths(data.since, now).includes(month)) return null;
  const debt = isDebtType(data.type);
  const sum = (sign: 1 | -1) =>
    data.transactions.reduce(
      (total, t) => total + Math.max(0, sign * t.amountCents),
      0,
    );
  const outCents = sum(1);
  const inCents = sum(-1);
  // Spending raises what's owed, and lowers what's in an account.
  const before = (balance: number, left: number) =>
    debt ? balance - left : balance + left;
  const closingCents =
    data.balanceCents === null
      ? null
      : before(data.balanceCents, data.laterCents);
  return {
    institutionName: data.institutionName,
    name: data.name,
    mask: data.mask,
    transactions: data.transactions,
    month,
    debt,
    openingCents:
      closingCents === null ? null : before(closingCents, outCents - inCents),
    closingCents,
    outCents,
    inCents,
    startsOn:
      data.since && monthOfDate(data.since) === month ? data.since : null,
  };
}
