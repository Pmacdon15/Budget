import "server-only";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { BANK_FEED_FEATURE } from "@/lib/bank-feed";

/*
 * Who may link a bank: anyone whose Clerk plan includes the `bank_feed`
 * feature. Which plan that is gets decided in the Clerk dashboard, not here.
 */

/** Whether the signed-in user's plan includes linked banks. */
export async function hasBankFeed(): Promise<boolean> {
  const { has } = await auth();
  return has?.({ feature: BANK_FEED_FEATURE }) ?? false;
}

const status = (error: unknown) =>
  typeof error === "object" && error !== null && "status" in error
    ? error.status
    : undefined;

/**
 * The same question for the daily job, which has no session. "unknown" when
 * Clerk couldn't answer: nobody is disconnected over an outage. A plan that
 * was cancelled still counts until the period that was paid for ends.
 */
export async function bankFeedAccess(
  userId: string,
  now = Date.now(),
): Promise<"yes" | "no" | "deleted" | "unknown"> {
  const clerk = await clerkClient();
  try {
    await clerk.users.getUser(userId);
  } catch (error) {
    return status(error) === 404 ? "deleted" : "unknown";
  }
  try {
    const { subscriptionItems } =
      await clerk.billing.getUserBillingSubscription(userId);
    const paid = subscriptionItems.some(
      (item) =>
        item.plan?.features?.some((f) => f.slug === BANK_FEED_FEATURE) &&
        (item.status === "active" ||
          item.status === "past_due" ||
          (item.status === "canceled" && (item.periodEnd ?? 0) > now)),
    );
    return paid ? "yes" : "no";
  } catch (error) {
    console.error("reading a subscription from Clerk failed", status(error));
    return "unknown";
  }
}
