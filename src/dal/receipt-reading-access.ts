import "server-only";
import { auth } from "@clerk/nextjs/server";
import { paidFeaturesOf } from "@/dal/bank-feed-access";
import { AI_RECEIPTS_FEATURE, receiptReadingIsPaid } from "@/lib/receipt-plan";

/*
 * Whether someone's receipts are read with AI: their Clerk plan has the
 * feature ai_receipts. Without it a receipt is still saved, just not read.
 * Everyone has it until RECEIPT_READING_PAID is on.
 */

/** Whether the signed-in user's plan includes AI receipt reading. */
export async function canReadReceipts(): Promise<boolean> {
  if (!receiptReadingIsPaid()) return true;
  const { has } = await auth();
  return has?.({ feature: AI_RECEIPTS_FEATURE }) ?? false;
}

/**
 * The same question for an AI app's call, which has no session. When Clerk
 * can't answer, the receipt is read: an outage shouldn't take away something
 * that was paid for, and the scan limit still applies.
 */
export async function canReadReceiptsOf(userId: string): Promise<boolean> {
  if (!receiptReadingIsPaid()) return true;
  try {
    return (await paidFeaturesOf(userId)).has(AI_RECEIPTS_FEATURE);
  } catch {
    console.error("reading a subscription from Clerk failed");
    return true;
  }
}
