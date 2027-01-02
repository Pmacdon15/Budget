import "server-only";
import { auth } from "@clerk/nextjs/server";
import { isAdmin } from "@/dal/admin";
import { paidFeaturesOf } from "@/dal/bank-feed-access";

/** The Clerk Billing feature a plan needs for AI receipt reading. */
const AI_RECEIPTS_FEATURE = "ai_receipts";

/*
 * Whether someone's receipts are read with AI: their Clerk plan has the
 * feature ai_receipts, or they're an admin (src/dal/admin.ts). Without it a receipt is still saved, just not read.
 */

/** Whether the signed-in user's plan includes AI receipt reading. */
export async function canReadReceipts(): Promise<boolean> {
  const { has, userId } = await auth();
  return has?.({ feature: AI_RECEIPTS_FEATURE }) || (await isAdmin(userId));
}

/**
 * The same question for an AI app's call, which has no session. When Clerk
 * can't answer, the receipt is read: an outage shouldn't take away something
 * that was paid for, and the scan limit still applies.
 */
export async function canReadReceiptsOf(userId: string): Promise<boolean> {
  if (await isAdmin(userId)) return true;
  try {
    return (await paidFeaturesOf(userId)).has(AI_RECEIPTS_FEATURE);
  } catch {
    console.error("reading a subscription from Clerk failed");
    return true;
  }
}
