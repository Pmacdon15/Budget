import "server-only";
import {
  createHash,
  createPublicKey,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { z } from "zod";
import { getWebhookKey } from "@/lib/plaid/client";

/*
 * Checks that a webhook really came from Plaid, following
 * https://plaid.com/docs/api/webhooks/webhook-verification/: an ES256 JWT in
 * the Plaid-Verification header signs the time and a hash of the body.
 */

const MAX_AGE_SECONDS = 5 * 60;

const headerSchema = z.object({
  alg: z.literal("ES256"),
  // Plaid's key ids are UUIDs. Checked, since it's sent on before anything
  // about the request is trusted.
  kid: z.uuid(),
});
const claimsSchema = z.object({
  iat: z.number(),
  request_body_sha256: z.string().regex(/^[0-9a-f]{64}$/i),
});

const decode = (part: string): unknown =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

type WebhookKey = Awaited<ReturnType<typeof getWebhookKey>>;
const keys = new Map<string, WebhookKey>();

async function keyFor(kid: string): Promise<WebhookKey> {
  const cached = keys.get(kid);
  if (cached) return cached;
  const key = await getWebhookKey(kid);
  if (keys.size >= 20) keys.clear();
  keys.set(kid, key);
  return key;
}

/** False for anything that isn't a fresh, untouched webhook from Plaid. */
export async function isPlaidWebhook(
  body: string,
  jwt: string | null,
  now = Date.now(),
): Promise<boolean> {
  const [head, payload, signature, extra] = jwt?.split(".") ?? [];
  if (!head || !payload || !signature || extra !== undefined) return false;
  try {
    const { kid } = headerSchema.parse(decode(head));
    const claims = claimsSchema.parse(decode(payload));
    // Cheap checks first, so junk never costs a call to Plaid.
    const age = now / 1000 - claims.iat;
    if (age > MAX_AGE_SECONDS || age < -60) return false;
    const expected = Buffer.from(claims.request_body_sha256, "hex");
    const actual = createHash("sha256").update(body).digest();
    if (!timingSafeEqual(expected, actual)) return false;

    const jwk = await keyFor(kid);
    if (jwk.expired_at && jwk.expired_at * 1000 < now) return false;
    return verify(
      "sha256",
      Buffer.from(`${head}.${payload}`),
      {
        key: createPublicKey({
          key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
          format: "jwk",
        }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}
