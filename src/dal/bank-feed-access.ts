import "server-only";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { isAdmin, isAdminUser } from "@/dal/admin";
import { bankLimit, MAX_BANKS } from "@/lib/bank-feed";

/*
 * How many banks someone may link: their Clerk plan has the feature banks_1,
 * banks_3 or banks_5, or none. Which plan has which, and its price, is
 * decided in the Clerk dashboard, not here. Admins (src/dal/admin.ts) get the
 * most any plan allows.
 */

/** How many banks the signed-in user's plan allows. 0 without one. */
export async function currentBankLimit(): Promise<number> {
  const { has, userId } = await auth();
  const limit = bankLimit((feature) => has?.({ feature }) ?? false);
  return limit < MAX_BANKS && (await isAdmin(userId)) ? MAX_BANKS : limit;
}

const status = (error: unknown) =>
  typeof error === "object" && error !== null && "status" in error
    ? error.status
    : undefined;

/**
 * Every feature on `userId`'s paid plans, for callers with no session. A plan
 * that was cancelled still counts until the period that was paid for ends.
 * Throws when Clerk can't answer.
 */
export async function paidFeaturesOf(
  userId: string,
  now = Date.now(),
): Promise<Set<string>> {
  const clerk = await clerkClient();
  const { subscriptionItems } =
    await clerk.billing.getUserBillingSubscription(userId);
  return new Set(
    subscriptionItems
      .filter(
        (item) =>
          item.status === "active" ||
          item.status === "past_due" ||
          (item.status === "canceled" && (item.periodEnd ?? 0) > now),
      )
      .flatMap((item) => item.plan?.features?.map((f) => f.slug) ?? []),
  );
}

/**
 * The same question for the daily job, which has no session. "unknown" when
 * Clerk couldn't answer: nobody is disconnected over an outage.
 */
export async function bankLimitOf(
  userId: string,
  now = Date.now(),
): Promise<number | "deleted" | "unknown"> {
  const clerk = await clerkClient();
  try {
    if (isAdminUser(await clerk.users.getUser(userId))) return MAX_BANKS;
  } catch (error) {
    return status(error) === 404 ? "deleted" : "unknown";
  }
  try {
    const features = await paidFeaturesOf(userId, now);
    return bankLimit((feature) => features.has(feature));
  } catch (error) {
    console.error("reading a subscription from Clerk failed", status(error));
    return "unknown";
  }
}
