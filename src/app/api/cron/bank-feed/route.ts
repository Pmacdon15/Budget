/**
 * Daily Vercel Cron job (see vercel.json): syncs every linked bank, in case a
 * webhook was missed, and disconnects banks whose owner deleted their account.
 *
 * Like the other cron routes, CRON_SECRET is the only thing that lets a
 * request in; without it set, every call is refused.
 */

import { syncEveryone } from "@/dal/bank-feed";
import { isPlaidConfigured } from "@/lib/plaid/client";
import { isAuthorizedCronRequest } from "@/lib/receipt-cleanup";

const noStore = { "Cache-Control": "private, no-store" };

/** Leaves the last user started time to finish inside the 300 second limit. */
const TIME_BUDGET_MS = 90_000;

export async function GET(request: Request) {
  if (
    !isAuthorizedCronRequest(
      request.headers.get("authorization"),
      process.env.CRON_SECRET,
    )
  ) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: noStore },
    );
  }
  if (!isPlaidConfigured()) {
    return Response.json({ skipped: true }, { headers: noStore });
  }
  try {
    const result = await syncEveryone(Date.now() + TIME_BUDGET_MS);
    return Response.json(result, { headers: noStore });
  } catch (cause) {
    console.error("the daily bank sync failed", cause);
    return Response.json(
      { error: "Sync failed" },
      { status: 500, headers: noStore },
    );
  }
}
