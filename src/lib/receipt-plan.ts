/** The Clerk Billing feature a plan needs for AI receipt reading. */
export const AI_RECEIPTS_FEATURE = "ai_receipts";

/**
 * Whether reading receipts with AI needs a paid plan. Off unless
 * RECEIPT_READING_PAID is "1" or "true", so nobody loses it before there is a
 * plan to buy.
 */
export function receiptReadingIsPaid(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env.RECEIPT_READING_PAID?.trim().toLowerCase();
  return value === "1" || value === "true";
}
