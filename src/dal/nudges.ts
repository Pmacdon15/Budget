import "server-only";
import { cache } from "react";
import { currentUserIdOrThrow, requireUserId } from "@/dal/auth";
import { insertNudgeDismissal, selectNudgeDismissed } from "@/db/nudges";

/* ---------- Reads ---------- */

/** Whether the "no take-home recorded" reminder was closed for `month`. */
export const isTakeHomeNudgeDismissed = cache(
  async (month: string): Promise<boolean> => {
    const userId = await requireUserId();
    return selectNudgeDismissed(userId, "take-home", month);
  },
);

/* ---------- Writes ---------- */

/** Hides the "no take-home recorded" reminder for `month`. */
export async function dismissTakeHomeNudge(month: string) {
  const userId = await currentUserIdOrThrow();
  await insertNudgeDismissal(userId, "take-home", month);
}
