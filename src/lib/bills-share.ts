/**
 * What the Fixed bills card measures the month's bills against.
 *
 * - A month that's over: the take-home actually recorded for it.
 * - This month or a later one: the expected take-home, the 3-month average,
 *   or what's already recorded when that's more (a raise, a bonus).
 *
 * With nothing recorded and no average to go on, there's nothing to compare
 * against, so it's null.
 */
export function billsIncomeBase({
  month,
  thisMonth,
  incomeCents,
  rollingIncomeCents,
}: {
  month: string;
  thisMonth: string;
  incomeCents: number;
  rollingIncomeCents: number;
}): { kind: "actual" | "expected"; cents: number } | null {
  if (month < thisMonth) {
    if (incomeCents > 0) return { kind: "actual", cents: incomeCents };
    return rollingIncomeCents > 0
      ? { kind: "expected", cents: rollingIncomeCents }
      : null;
  }
  if (incomeCents > 0 && incomeCents >= rollingIncomeCents) {
    return { kind: "actual", cents: incomeCents };
  }
  return rollingIncomeCents > 0
    ? { kind: "expected", cents: rollingIncomeCents }
    : null;
}
