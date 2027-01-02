import { clerkClient } from "@clerk/nextjs/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isAdmin } from "@/dal/admin";
import { bankLimitOf, currentBankLimit } from "@/dal/bank-feed-access";
import {
  canReadReceipts,
  canReadReceiptsOf,
} from "@/dal/receipt-reading-access";
import { billing, signInAs, signOut } from "../helpers/auth";

const access = async (userId: string) => {
  signInAs(userId);
  return {
    banks: await currentBankLimit(),
    banksInJobs: await bankLimitOf(userId),
    reads: await canReadReceipts(),
    readsForAiApps: await canReadReceiptsOf(userId),
  };
};
const EVERYTHING = {
  banks: 5,
  banksInJobs: 5,
  reads: true,
  readsForAiApps: true,
};
const NOTHING = {
  banks: 0,
  banksInJobs: 0,
  reads: false,
  readsForAiApps: false,
};

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "other@example.com, Boss@Example.com");
  billing.emails.set("user_a", { email: "boss@example.com", verified: true });
  billing.emails.set("user_b", { email: "guest@example.com", verified: true });
});

describe("ADMIN_EMAILS", () => {
  it("gives an admin everything without a plan, and nobody else", async () => {
    expect(await access("user_a")).toEqual(EVERYTHING);
    expect(await access("user_b")).toEqual(NOTHING);
    signOut();
    expect(await currentBankLimit()).toBe(0);
  });

  it("lets Next.js end a prerender instead of calling it a Clerk failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const stop = Object.assign(new Error("prerender ended"), {
      digest: "HANGING_PROMISE_REJECTION",
    });
    const clerk = await clerkClient();
    vi.mocked(clerkClient).mockResolvedValueOnce({
      ...clerk,
      users: { ...clerk.users, getUser: () => Promise.reject(stop) },
    } as never);
    await expect(isAdmin("user_a")).rejects.toBe(stop);
    expect(logged).not.toHaveBeenCalled();
  });

  it("works while billing is off or down", async () => {
    billing.down = true;
    expect(await access("user_a")).toEqual(EVERYTHING);
  });

  it("raises an admin on a smaller plan to five banks", async () => {
    billing.features.set("user_a", ["banks_1"]);
    expect(await access("user_a")).toEqual(EVERYTHING);
  });

  it("ignores an email that isn't verified", async () => {
    billing.emails.set("user_b", {
      email: "boss@example.com",
      verified: false,
    });
    expect(await access("user_b")).toEqual(NOTHING);
  });

  it("makes nobody an admin when unset or blank", async () => {
    for (const value of ["", " , "]) {
      vi.stubEnv("ADMIN_EMAILS", value);
      billing.emails.set("user_b", { email: "", verified: true });
      expect(await access("user_a")).toEqual(NOTHING);
      expect(await access("user_b")).toEqual(NOTHING);
    }
  });
});
