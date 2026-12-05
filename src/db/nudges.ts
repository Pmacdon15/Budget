import "server-only";
import { db } from "@/db/client";

/** Raw SQL for overview reminders the user closed. Callers (the DAL) handle auth. */

export type NudgeKind = "take-home";

/** Whether the user closed the `kind` reminder for `month`. */
export async function selectNudgeDismissed(
  userId: string,
  kind: NudgeKind,
  month: string,
): Promise<boolean> {
  const rows = await db()`
    select 1 from dismissed_nudges
    where user_id = ${userId} and kind = ${kind} and month = ${month}
  `;
  return rows.length > 0;
}

/** Records that the user closed the `kind` reminder for `month`. */
export async function insertNudgeDismissal(
  userId: string,
  kind: NudgeKind,
  month: string,
) {
  await db()`
    insert into dismissed_nudges (user_id, kind, month)
    values (${userId}, ${kind}, ${month})
    on conflict do nothing
  `;
}
