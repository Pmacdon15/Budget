import { z } from "zod";

/*
 * Personal API keys, for AI apps that can't sign in to the MCP server with
 * OAuth. Shared by browser and server; generating and hashing a key is
 * server-only (`src/lib/api-key-token.ts`).
 */

/** Every key starts with this, so it's recognisable and never mistaken for an OAuth token. */
export const API_KEY_PREFIX = "bgt_";

export type ApiKey = {
  id: string;
  name: string;
  /** The key's first characters, e.g. "bgt_a1B2c3", to tell keys apart. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** When it stops working, or null if it never expires. */
  expiresAt: string | null;
  /** True once `expiresAt` has passed: the key no longer works. */
  expired: boolean;
};

/** How long a new key works for. `never` keeps it until it's revoked. */
export const API_KEY_EXPIRIES = [
  { value: "30d", label: "30 days", days: 30 },
  { value: "90d", label: "90 days", days: 90 },
  { value: "1y", label: "1 year", days: 365 },
  { value: "never", label: "Never", days: null },
] as const;

export type ApiKeyExpiry = (typeof API_KEY_EXPIRIES)[number]["value"];

export const DEFAULT_API_KEY_EXPIRY: ApiKeyExpiry = "90d";

export const apiKeyExpirySchema = z.enum(["30d", "90d", "1y", "never"], {
  error: "Pick when the key expires",
});

/** Days until a key with this expiry stops working, or null for never. */
export const apiKeyExpiryDays = (expiry: ApiKeyExpiry): number | null =>
  API_KEY_EXPIRIES.find((option) => option.value === expiry)?.days ?? null;

export const apiKeyNameSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the key, like the app it's for")
    .max(60, "That name is too long"),
});

export type ApiKeyNameFormValues = z.input<typeof apiKeyNameSchema>;

/** A new key: its name and how long it works for (90 days unless chosen). */
export const createApiKeySchema = apiKeyNameSchema.extend({
  expiresIn: apiKeyExpirySchema.default(DEFAULT_API_KEY_EXPIRY),
});

export type CreateApiKeyFormValues = z.input<typeof createApiKeySchema>;
