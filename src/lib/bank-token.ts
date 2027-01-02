import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
 * Plaid access tokens, encrypted before they reach the database: a copy of
 * the database alone can't read anyone's bank. AES-256-GCM with the key in
 * BANK_TOKEN_KEY (32 bytes, hex or base64). Losing or changing the key means
 * every bank has to be linked again.
 */

const VERSION = "v1";

function key(): Buffer {
  const raw = process.env.BANK_TOKEN_KEY?.trim() ?? "";
  const bytes = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, "hex")
    : Buffer.from(raw, "base64");
  if (bytes.length !== 32) {
    throw new Error("BANK_TOKEN_KEY must be 32 bytes, in hex or base64.");
  }
  return bytes;
}

/** `itemId` is bound to the result, so a token can't be moved to another row. */
export function encryptToken(token: string, itemId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(itemId));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), body]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function decryptToken(stored: string, itemId: string): string {
  const [version, iv, tag, body] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !body) {
    throw new Error("Unreadable bank token.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(iv, "base64url"),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(itemId));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
