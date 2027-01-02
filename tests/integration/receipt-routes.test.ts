import { get } from "@vercel/blob";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getImage } from "@/app/api/receipts/[id]/image/route";
import { POST as scan } from "@/app/api/receipts/route";
import { insertExpenseWithReceipt, selectExpensesBetween } from "@/db/expenses";
import type * as ReceiptStore from "@/lib/receipt-store";
import { putReceiptImage } from "@/lib/receipt-store";
import { billing, signInAs, signOut } from "./../helpers/auth";
import { rows } from "./../helpers/test-db";

vi.mock("@/lib/receipt-store", async (importOriginal) => ({
  // Reads go through the real code, over the mocked `get` below.
  readReceiptFile: (await importOriginal<typeof ReceiptStore>())
    .readReceiptFile,
  putReceiptImage: vi.fn(),
  readReceiptImage: vi.fn(),
  deleteReceiptImage: vi.fn(),
}));
vi.mock("@vercel/blob", () => ({ get: vi.fn() }));
vi.mock("@vercel/oidc", () => ({
  getVercelOidcToken: vi.fn(async () => {
    throw new Error("not on Vercel");
  }),
}));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

function upload(bytes: Uint8Array | null, type = "image/jpeg") {
  const body = new FormData();
  if (bytes)
    body.append("file", new Blob([new Uint8Array(bytes)], { type }), "r.jpg");
  return scan(
    new Request("https://budget.test/api/receipts", { method: "POST", body }),
  );
}

function claudeReplies(input: Record<string, unknown>) {
  const fetch = vi.fn(async () =>
    Response.json({
      content: [{ type: "tool_use", name: "record_receipt", input }],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(() => {
  billing.features.set("user_a", ["ai_receipts"]);
  billing.features.set("user_b", ["ai_receipts"]);
  vi.unstubAllGlobals();
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("AI_GATEWAY_API_KEY", "");
});

describe("POST /api/receipts", () => {
  it("stores the photo in the user's folder and returns what the AI read", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetch = claudeReplies({
      merchant: "Costco",
      total: 113,
      tax: 13,
      purchased_on: "2026-10-05",
      category: "Groceries",
    });

    const response = await upload(JPEG);
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.image).toMatch(/^receipts\/user_a\/[0-9a-f-]{36}\.jpg$/);
    expect(body).toMatchObject({
      recognised: true,
      fields: {
        merchant: "Costco",
        totalCents: 11_300,
        taxCents: 1_300,
        purchasedOn: "2026-10-05",
        category: "Groceries",
      },
    });
    expect(putReceiptImage).toHaveBeenCalledWith(body.image, expect.any(Blob));
    expect(fetch).toHaveBeenCalledWith(
      "https://api.anthropic.com/v1/messages",
      expect.anything(),
    );
  });

  it("reads only for a plan with ai_receipts", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    billing.features.clear();
    const fetch = claudeReplies({ merchant: "Costco", total: 113 });

    const without = await upload(JPEG);
    expect(without.status).toBe(200);
    expect(await without.json()).toEqual({
      image: expect.stringMatching(/^receipts\/user_a\//),
      recognised: false,
      fields: {},
      notInPlan: true,
    });
    expect(putReceiptImage).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(await rows("select * from receipt_scan_counts")).toHaveLength(0);

    billing.features.set("user_a", ["ai_receipts"]);
    expect(await (await upload(JPEG)).json()).toMatchObject({
      recognised: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("still saves the photo when no AI is available", async () => {
    const response = await upload(JPEG);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      recognised: false,
      fields: {},
      unavailable: true,
    });
  });

  it("still saves the photo when the AI call fails", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("overloaded", { status: 529 })),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await upload(JPEG);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      recognised: false,
      unavailable: true,
    });
  });

  it("rejects anything that isn't a JPEG", async () => {
    expect((await upload(new Uint8Array([1, 2, 3, 4]))).status).toBe(415);
    expect((await upload(JPEG, "image/png")).status).toBe(415);
    expect((await upload(null)).status).toBe(400);
    expect(putReceiptImage).not.toHaveBeenCalled();
  });

  it("rejects a photo over the size limit", async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    big.set(JPEG);
    expect((await upload(big)).status).toBe(413);
  });

  it("reports a storage failure", async () => {
    vi.mocked(putReceiptImage).mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await upload(JPEG);
    expect(response.status).toBe(502);
  });

  it("requires sign-in", async () => {
    signOut();
    expect((await upload(JPEG)).status).toBe(401);
  });
});

describe("POST /api/receipts rate limit", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-25T09:15:00Z"));
    vi.stubEnv("RECEIPT_SCANS_PER_HOUR", "2");
    vi.stubEnv("RECEIPT_SCANS_PER_DAY", "3");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function useUpHour() {
    expect((await upload(JPEG)).status).toBe(200);
    expect((await upload(JPEG)).status).toBe(200);
  }

  it("refuses with 429, a friendly message and Retry-After", async () => {
    claudeReplies({ merchant: "Costco" });
    await useUpHour();

    const response = await upload(JPEG);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe(String(45 * 60));
    expect(await response.json()).toEqual({
      error: expect.stringMatching(/this hour.*by hand/),
      limited: true,
    });
  });

  it("stores nothing and never calls the reader when refused", async () => {
    const fetch = claudeReplies({ merchant: "Costco" });
    await useUpHour();
    vi.mocked(putReceiptImage).mockClear();
    fetch.mockClear();

    expect((await upload(JPEG)).status).toBe(429);
    expect(putReceiptImage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is per user: another user can still scan", async () => {
    claudeReplies({ merchant: "Costco" });
    await useUpHour();
    expect((await upload(JPEG)).status).toBe(429);

    signInAs("user_b");
    expect((await upload(JPEG)).status).toBe(200);
  });

  it("resets after the window, and the daily cap holds across hours", async () => {
    claudeReplies({ merchant: "Costco" });
    await useUpHour();
    expect((await upload(JPEG)).status).toBe(429);

    vi.setSystemTime(new Date("2026-10-25T10:00:05Z"));
    expect((await upload(JPEG)).status).toBe(200);

    const capped = await upload(JPEG);
    expect(capped.status).toBe(429);
    expect((await capped.json()).error).toMatch(/today/);
    expect(capped.headers.get("Retry-After")).toBe(String(14 * 3600 - 5));

    vi.setSystemTime(new Date("2026-10-26T00:00:00Z"));
    expect((await upload(JPEG)).status).toBe(200);
  });

  it("doesn't count uploads it rejects before scanning", async () => {
    await upload(new Uint8Array([1, 2, 3, 4]));
    await upload(null);
    signOut();
    await upload(JPEG);
    expect(await rows("select * from receipt_scan_counts")).toEqual([]);
  });
});

describe("GET /api/receipts/[id]/image", () => {
  const photo = "receipts/user_a/2b7e1c2a-9f2d-4c1e-8a3b-1d2e3f4a5b6c.jpg";

  async function savedReceiptId() {
    await insertExpenseWithReceipt(
      "user_a",
      {
        month: "2026-10",
        spentOn: "2026-10-05",
        description: "Costco",
        category: "Groceries",
        amountCents: 100,
      },
      {
        imagePathname: photo,
        merchant: null,
        purchasedOn: null,
        subtotalCents: null,
        taxCents: null,
        totalCents: null,
        rawText: null,
      },
    );
    const [expense] = await selectExpensesBetween(
      "user_a",
      "2026-10",
      "2026-10",
    );
    return expense?.receiptId as string;
  }

  const fetchImage = (id: string) =>
    getImage(new Request(`https://budget.test/api/receipts/${id}/image`), {
      params: Promise.resolve({ id }),
    });

  it("streams the owner's photo", async () => {
    const id = await savedReceiptId();
    vi.mocked(get).mockResolvedValueOnce({
      statusCode: 200,
      stream: new Blob([JPEG]).stream(),
      blob: { contentType: "image/jpeg", size: JPEG.length },
    } as unknown as Awaited<ReturnType<typeof get>>);

    const response = await fetchImage(id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
    expect(get).toHaveBeenCalledWith(photo, { access: "private" });
  });

  it("is a 404 for someone else's receipt, a bad id or a missing photo", async () => {
    const id = await savedReceiptId();
    signInAs("user_b");
    expect((await fetchImage(id)).status).toBe(404);
    expect((await fetchImage("not-a-uuid")).status).toBe(404);
    expect(get).not.toHaveBeenCalled();

    signInAs("user_a");
    vi.mocked(get).mockResolvedValueOnce(null);
    expect((await fetchImage(id)).status).toBe(404);
  });

  it("requires sign-in", async () => {
    const id = await savedReceiptId();
    signOut();
    expect((await fetchImage(id)).status).toBe(401);
  });
});
