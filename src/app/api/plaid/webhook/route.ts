/**
 * Plaid calls this when a bank has something new, or needs the user to sign in
 * again. There is no session: the request is only trusted once its signature
 * checks out (src/lib/plaid/webhook.ts), and it only ever names a connection
 * Budget already has.
 */

import { after } from "next/server";
import { z } from "zod";
import { handleWebhook } from "@/dal/bank-webhook";
import { isPlaidConfigured } from "@/lib/plaid/client";
import { isPlaidWebhook } from "@/lib/plaid/webhook";

/** Plaid's own are well under this. */
const MAX_BODY_BYTES = 64 * 1024;

const webhookSchema = z.object({
  webhook_type: z.string(),
  webhook_code: z.string(),
  item_id: z.string().optional(),
  error: z.object({ error_code: z.string() }).nullish(),
});

const answer = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!isPlaidConfigured()) return answer(404);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return answer(413);
  }
  const body = await request.text();
  if (
    !(await isPlaidWebhook(body, request.headers.get("plaid-verification")))
  ) {
    return answer(401);
  }
  const parsed = webhookSchema.safeParse(JSON.parse(body));
  // Something else Plaid sends: fine, and not worth a retry.
  if (!parsed.success || !parsed.data.item_id) return answer(200);
  const { item_id, webhook_type, webhook_code, error } = parsed.data;

  // Plaid waits 10 seconds for an answer, and a sync can take longer.
  after(() =>
    handleWebhook({
      itemId: item_id,
      type: webhook_type,
      code: webhook_code,
      errorCode: error?.error_code ?? null,
    }),
  );
  return answer(200);
}
