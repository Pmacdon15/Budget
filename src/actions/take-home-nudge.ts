"use server";

import { cookies } from "next/headers";
import { isMonth } from "@/lib/month";
import { takeHomeNudgeCookie } from "@/lib/take-home-nudge";

/**
 * Hides the overview's "No take-home recorded" card for one month, on this
 * device. A new month shows it again.
 */
export async function dismissTakeHomeNudge(month: string) {
  if (!isMonth(month)) return;
  (await cookies()).set(takeHomeNudgeCookie(month), "1", {
    path: "/",
    maxAge: 60 * 60 * 24 * 62,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}
