import { describe, expect, it, vi } from "vitest";
import {
  insertApiKey,
  MAX_API_KEYS,
  revokeApiKey,
  selectApiKeys,
  touchApiKey,
} from "@/db/api-keys";
import { db } from "@/db/client";
import { rows } from "../../helpers/test-db";

let n = 0;
const key = () => {
  n += 1;
  return {
    name: `Key ${n}`,
    keyHash: `hash_${n}`,
    keyPrefix: `bgt_${n}`,
    expiresInDays: null as number | null,
  };
};

/** Moves a key's expiry into the past, as if its time had run out. */
const expire = (keyHash: string) =>
  rows(
    "update api_keys set expires_at = now() - interval '1 minute' where key_hash = $1",
    [keyHash],
  );

const activeKeys = async (userId: string) =>
  Number(
    (
      await rows(
        "select count(*) as n from api_keys where user_id = $1 and revoked_at is null and (expires_at is null or expires_at > now())",
        [userId],
      )
    )[0]?.n,
  );

describe("insertApiKey", () => {
  it("never goes past the cap when many requests arrive at once", async () => {
    // PGlite is a single connection, so these transactions run one after
    // another rather than truly in parallel. The last test checks the lock
    // that keeps a real, multi-connection database safe when they overlap.
    const results = await Promise.all(
      Array.from({ length: MAX_API_KEYS * 2 }, () =>
        insertApiKey("user_a", key()),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(MAX_API_KEYS);
    expect(await activeKeys("user_a")).toBe(MAX_API_KEYS);
  });

  it("fills only the last free slot when it is contended", async () => {
    for (let i = 0; i < MAX_API_KEYS - 1; i++) {
      expect(await insertApiKey("user_a", key())).toBe(true);
    }
    const results = await Promise.all(
      Array.from({ length: 10 }, () => insertApiKey("user_a", key())),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await activeKeys("user_a")).toBe(MAX_API_KEYS);
  });

  it("frees a slot when a key is revoked, and counts each user separately", async () => {
    for (let i = 0; i < MAX_API_KEYS; i++) await insertApiKey("user_a", key());
    expect(await insertApiKey("user_a", key())).toBe(false);
    expect(await insertApiKey("user_b", key())).toBe(true);

    const [first] = await rows(
      "select id from api_keys where user_id = 'user_a' limit 1",
    );
    expect(await revokeApiKey("user_a", String(first?.id))).toBe(true);
    expect(await insertApiKey("user_a", key())).toBe(true);
    expect(await insertApiKey("user_a", key())).toBe(false);
    expect(await activeKeys("user_a")).toBe(MAX_API_KEYS);
  });

  it("takes a per-user lock, in the same READ COMMITTED transaction, before counting", async () => {
    const sql = db();
    const spy = vi.spyOn(sql, "transaction");
    try {
      await insertApiKey("user_a", key());
      expect(spy).toHaveBeenCalledTimes(1);
      const [build, options] = spy.mock.calls[0] ?? [];
      expect(options).toEqual({ isolationLevel: "ReadCommitted" });
      const queries = (
        build as unknown as (tag: unknown) => { text: string }[]
      )((strings: TemplateStringsArray) => ({ text: strings.join("$") }));
      expect(queries).toHaveLength(2);
      expect(queries[0]?.text).toMatch(/pg_advisory_xact_lock/);
      expect(queries[1]?.text).toMatch(/insert into api_keys/);
      expect(queries[1]?.text).toMatch(/count\(\*\)/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("API key expiry", () => {
  it("sets expires_at the chosen number of days from now, or leaves it empty", async () => {
    await insertApiKey("user_a", {
      ...key(),
      keyHash: "h30",
      expiresInDays: 30,
    });
    await insertApiKey("user_a", { ...key(), keyHash: "hnever" });
    const [row] = await rows(
      "select extract(epoch from (expires_at - created_at)) / 86400 as days from api_keys where key_hash = 'h30'",
    );
    expect(Number(row?.days)).toBeCloseTo(30, 3);
    const [never] = await rows(
      "select expires_at from api_keys where key_hash = 'hnever'",
    );
    expect(never?.expires_at).toBeNull();
  });

  it("lets a key in until it expires, then refuses it", async () => {
    await insertApiKey("user_a", {
      ...key(),
      keyHash: "h1",
      expiresInDays: 90,
    });
    expect(await touchApiKey("h1")).toMatchObject({ userId: "user_a" });
    await expire("h1");
    expect(await touchApiKey("h1")).toBeNull();
  });

  it("keeps accepting keys made before expiry existed (no expires_at)", async () => {
    await insertApiKey("user_a", { ...key(), keyHash: "old" });
    expect(await touchApiKey("old")).toMatchObject({ userId: "user_a" });
  });

  it("doesn't record use of an expired key", async () => {
    await insertApiKey("user_a", {
      ...key(),
      keyHash: "h1",
      expiresInDays: 30,
    });
    await expire("h1");
    await touchApiKey("h1");
    const [row] = await rows(
      "select last_used_at from api_keys where key_hash = 'h1'",
    );
    expect(row?.last_used_at).toBeNull();
  });

  it("doesn't count expired keys toward the cap", async () => {
    for (let i = 0; i < MAX_API_KEYS; i++) {
      await insertApiKey("user_a", { ...key(), expiresInDays: 30 });
    }
    expect(await insertApiKey("user_a", key())).toBe(false);
    const [first] = await rows(
      "select key_hash from api_keys where user_id = 'user_a' limit 1",
    );
    await expire(String(first?.key_hash));
    expect(await insertApiKey("user_a", key())).toBe(true);
    expect(await insertApiKey("user_a", key())).toBe(false);
  });

  it("lists expired keys, marked expired, so they can be revoked", async () => {
    await insertApiKey("user_a", {
      ...key(),
      keyHash: "live",
      expiresInDays: 30,
    });
    await insertApiKey("user_a", {
      ...key(),
      keyHash: "gone",
      expiresInDays: 30,
    });
    await insertApiKey("user_a", { ...key(), keyHash: "forever" });
    await expire("gone");
    const listed = await selectApiKeys("user_a");
    const byHash = async (hash: string) => {
      const [row] = await rows("select id from api_keys where key_hash = $1", [
        hash,
      ]);
      return listed.find((k) => k.id === String(row?.id));
    };
    expect(await byHash("live")).toMatchObject({
      expired: false,
      expiresAt: expect.any(String),
    });
    expect(await byHash("forever")).toMatchObject({
      expired: false,
      expiresAt: null,
    });
    const gone = await byHash("gone");
    expect(gone).toMatchObject({
      expired: true,
      expiresAt: expect.any(String),
    });
    expect(await revokeApiKey("user_a", String(gone?.id))).toBe(true);
    expect(await selectApiKeys("user_a")).toHaveLength(2);
  });
});
