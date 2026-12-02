import { isActive } from "@/lib/budget";
import type { FixedItem } from "@/lib/types";

/*
 * Bills the user shares with someone (rent with a roommate). Money the other
 * person sends can be marked as the bill's split on the Review page, so it
 * pays the bill down instead of counting as take-home. Shared by browser and
 * server.
 */

/** A split bill the Review page offers for a payment. */
export type SplitBillOption = {
  id: string;
  name: string;
  splitWith: string | null;
  /** What they pay each month, when the bill says. */
  splitAmountCents: number | null;
};

/** The split bills active in `month`, one per bill. */
export function splitBillsIn(
  fixed: FixedItem[],
  month: string,
): SplitBillOption[] {
  return fixed
    .filter((f) => f.isSplit && isActive(f, month))
    .map((f) => ({
      id: f.id,
      name: f.name,
      splitWith: f.splitWith ?? null,
      splitAmountCents: f.splitAmountCents ?? null,
    }));
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);

/**
 * The split bill this payment looks like a share of. "Split with" must name
 * the payer: every word of it must be a word of the payer or label, so "Robb"
 * or "Becca Robb" matches an e-Transfer from "Becca Robb" / "REBECCA T ROBB"
 * ("Becca" alone matches the label, not "REBECCA"). When names don't settle
 * it, an amount equal to one bill's expected share does. Null when nothing,
 * or more than one bill, matches.
 */
export function suggestSplitBill(
  bills: SplitBillOption[],
  payer: string | null,
  label: string,
  amountCents?: number,
): string | null {
  const said = new Set([...words(payer ?? ""), ...words(label)]);
  const byName = bills.filter((b) => {
    const want = words(b.splitWith ?? "");
    return want.length > 0 && want.every((w) => said.has(w));
  });
  const byAmount = (list: SplitBillOption[]) =>
    amountCents === undefined
      ? []
      : list.filter((b) => b.splitAmountCents === amountCents);
  for (const candidates of [
    byName,
    byAmount(byName),
    byName.length === 0 ? byAmount(bills) : [],
  ]) {
    if (candidates.length === 1 && candidates[0]) return candidates[0].id;
  }
  return null;
}
