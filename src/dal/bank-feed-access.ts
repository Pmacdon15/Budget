import "server-only";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { bankLimit } from "@/lib/bank-feed";

/*
 * How many banks someone may link: their Clerk plan has the feature banks_1,
 * banks_3 or banks_5, or none. Which plan has which, and its price, is
 * decided in the Clerk dashboard, not here.
 */

/** How many banks the signed-in user's plan allows. 0 without one. */
export async function currentBankLimit(): Promise<number> {
  const { has } = await auth();
  return bankLimit((feature) => has?.({ feature }) ?? false);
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
export async function bankLimitOf(
  userId: string,
  now = Date.now(),
): Promise<number | "deleted" | "unknown"> {
  const clerk = await clerkClient();
  try {
    await clerk.users.getUser(userId);
  } catch (error) {
    return status(error) === 404 ? "deleted" : "unknown";
  }
  try {
    const { subscriptionItems } =
      await clerk.billing.getUserBillingSubscription(userId);
    const paid = subscriptionItems.filter(
      (item) =>
        item.status === "active" ||
        item.status === "past_due" ||
        (item.status === "canceled" && (item.periodEnd ?? 0) > now),
    );
    return bankLimit((feature) =>
      paid.some((item) => item.plan?.features?.some((f) => f.slug === feature)),
    );
  } catch (error) {
    console.error("reading a subscription from Clerk failed", status(error));
    return "unknown";
  }
}
