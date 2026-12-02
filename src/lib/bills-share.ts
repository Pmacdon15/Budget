/**
 * What the Fixed bills card measures the month's bills against.
 *
 * - A month that's over, with take-home recorded: that take-home.
 * - Otherwise, with repeating paycheques set up for the month: what's
 *   recorded plus the paycheques still expected (not added or skipped yet).
 *   Once none is still expected, it's just what was recorded.
 * - With no repeating paycheques: the 3-month average, or what's already
 *   recorded when that's more (a raise, a bonus).
 *
 * With nothing to go on it's null.
 */
export function billsIncomeBase({
  month,
  thisMonth,
  incomeCents,
  rollingIncomeCents,
  recurringPendingCents,
}: {
  month: string;
  thisMonth: string;
  incomeCents: number;
  rollingIncomeCents: number;
  /**
   * The repeating paycheques still expected this month, added up; null when
   * none is set up for it.
   */
  recurringPendingCents: number | null;
}): { kind: "actual" | "expected"; cents: number } | null {
  if (month < thisMonth && incomeCents > 0) {
    return { kind: "actual", cents: incomeCents };
  }

  if (recurringPendingCents !== null) {
    if (recurringPendingCents === 0 && incomeCents > 0) {
      return { kind: "actual", cents: incomeCents };
    }
    if (recurringPendingCents > 0) {
      return { kind: "expected", cents: incomeCents + recurringPendingCents };
    }
    // Every paycheque skipped and nothing recorded: use the average below.
  }

  if (incomeCents > 0 && incomeCents >= rollingIncomeCents) {
    return { kind: "actual", cents: incomeCents };
  }
  return rollingIncomeCents > 0
    ? { kind: "expected", cents: rollingIncomeCents }
    : null;
}
