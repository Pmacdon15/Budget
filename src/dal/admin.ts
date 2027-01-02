import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { unstable_rethrow } from "next/navigation";

/*
 * Admins get every paid feature without a plan. They're the emails in
 * ADMIN_EMAILS (comma-separated). Unset, there are none.
 */

type ClerkUser = Awaited<
  ReturnType<Awaited<ReturnType<typeof clerkClient>>["users"]["getUser"]>
>;

const adminEmails = () =>
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

/** Only verified addresses count, so nobody can claim an admin's email. */
export function isAdminUser(user: Pick<ClerkUser, "emailAddresses">): boolean {
  const admins = adminEmails();
  return (
    admins.length > 0 &&
    user.emailAddresses.some(
      (address) =>
        address.verification?.status === "verified" &&
        admins.includes(address.emailAddress.toLowerCase()),
    )
  );
}

/** Whether `userId` is an admin. False when Clerk can't answer. */
export async function isAdmin(userId: string | null): Promise<boolean> {
  if (!userId || adminEmails().length === 0) return false;
  try {
    const clerk = await clerkClient();
    return isAdminUser(await clerk.users.getUser(userId));
  } catch (error) {
    // Next.js ending a prerender early isn't Clerk failing.
    unstable_rethrow(error);
    console.error("reading a user from Clerk failed", error);
    return false;
  }
}
