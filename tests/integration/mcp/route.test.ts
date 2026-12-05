import { describe, expect, it, vi } from "vitest";
import { createApiKey, revokeApiKey } from "@/actions/api-keys";
import { GET as authServerMetadata } from "@/app/.well-known/oauth-authorization-server/[[...path]]/route";
import { GET as resourceMetadata } from "@/app/.well-known/oauth-protected-resource/[[...resource]]/route";
import { GET as openIdConfiguration } from "@/app/.well-known/openid-configuration/[[...path]]/route";
import { DELETE, GET, OPTIONS, POST } from "@/app/api/mcp/route";
import { MCP_CORS_HEADERS, preflight } from "@/mcp/http";
import { clerkIssuer } from "@/mcp/oauth-config";
import { clerkOAuth, signInAs } from "../../helpers/auth";
import { rows } from "../../helpers/test-db";

/*
 * The MCP endpoint over HTTP, the way an AI app calls it: JSON-RPC posted to
 * /api/mcp with a bearer token, answered as a server-sent event (or as plain
 * JSON for a client that only accepts JSON).
 */

const URL_ = "https://budget.patmac.ca/api/mcp";
const METADATA_URL =
  "https://budget.patmac.ca/.well-known/oauth-protected-resource/api/mcp";
const SCOPES = "profile email offline_access";

function post(
  headers: Record<string, string>,
  body: unknown,
  accept = "application/json, text/event-stream",
) {
  return POST(
    new Request(URL_, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept,
        "mcp-protocol-version": "2025-06-18",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function rpc(
  token: string | null,
  method: string,
  params: unknown = {},
  scheme = "Bearer",
) {
  const res = await post(token ? { authorization: `${scheme} ${token}` } : {}, {
    jsonrpc: "2.0",
    id: 1,
    method,
    params,
  });
  const text = await res.text();
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice("data: ".length);
  return {
    status: res.status,
    headers: res.headers,
    challenge: res.headers.get("www-authenticate"),
    text,
    body: data ? JSON.parse(data) : null,
  };
}

async function newKey(name = "Muse") {
  const created = await createApiKey({ name });
  if (!created.ok) throw new Error(created.error);
  return created.key;
}

const initialize = (token: string | null, scheme?: string) =>
  rpc(
    token,
    "initialize",
    {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    },
    scheme,
  );

const callTool = (token: string, name: string, args: unknown) =>
  rpc(token, "tools/call", { name, arguments: args });

describe("MCP endpoint auth", () => {
  it("answers 401 with a bare challenge pointing to the endpoint's metadata when there's no token", async () => {
    const res = await initialize(null);
    expect(res.status).toBe(401);
    expect(res.challenge).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="${SCOPES}"`,
    );
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-expose-headers")).toContain(
      "WWW-Authenticate",
    );
  });

  it("challenges GET and DELETE the same way", async () => {
    for (const handler of [GET, DELETE]) {
      const res = await handler(new Request(URL_));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain(METADATA_URL);
    }
  });

  it("marks a rejected token invalid_token, so the client refreshes or signs in again", async () => {
    const res = await initialize("oat_expired");
    expect(res.status).toBe(401);
    expect(res.challenge).toContain('error="invalid_token"');
    expect(res.challenge).toContain(`resource_metadata="${METADATA_URL}"`);
    expect(res.challenge).toContain(`scope="${SCOPES}"`);
  });

  it("names the canonical domain in production, even on a deployment's own host", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "budget.patmac.ca");
    const res = await POST(
      new Request("https://budget-abc123-team.vercel.app/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="${SCOPES}"`,
    );
  });

  it("logs which app was asked to sign in, but never a token", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await POST(
      new Request(URL_, {
        method: "POST",
        headers: { "user-agent": "Google-Gemini/1.0" },
        body: "{}",
      }),
    );
    expect(info.mock.calls.flat().join(" ")).toContain("Google-Gemini/1.0");
    await post(
      { authorization: "Bearer oat_secret_value", "user-agent": "Gemini" },
      { jsonrpc: "2.0", id: 1, method: "ping" },
    );
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("Gemini");
    expect(logged).not.toContain("oat_secret_value");
  });

  it("rejects a key that doesn't exist", async () => {
    const res = await initialize("bgt_not-a-real-key");
    expect(res.status).toBe(401);
  });

  it("rejects a revoked key", async () => {
    const key = await newKey();
    const [row] = await rows("select id from api_keys");
    await revokeApiKey(String(row?.id));
    expect((await initialize(key)).status).toBe(401);
  });

  it("rejects an expired key, but accepts it before it expires", async () => {
    const key = await newKey();
    expect((await initialize(key)).status).toBe(200);
    await rows("update api_keys set expires_at = now() - interval '1 minute'");
    expect((await initialize(key)).status).toBe(401);
  });

  it("accepts a key that never expires", async () => {
    const created = await createApiKey({ name: "Old", expiresIn: "never" });
    if (!created.ok) throw new Error(created.error);
    expect((await initialize(created.key)).status).toBe(200);
  });

  it("accepts a Clerk OAuth token for the user who signed in", async () => {
    clerkOAuth.tokens.set("oat_from_clerk", {
      userId: "user_oauth",
      clientId: "oauth_client_claude",
    });
    const res = await callTool("oat_from_clerk", "add_expense", {
      amount: 12,
      date: "2026-10-20",
      merchant: "Tim Hortons",
      category: "Food",
    });
    expect(res.status).toBe(200);
    expect(res.body.result.structuredContent.status).toBe("pending_review");
    expect(await rows("select user_id from pending_expenses")).toEqual([
      { user_id: "user_oauth" },
    ]);
  });

  it("accepts any spelling of the Bearer scheme and hands Clerk the bare token", async () => {
    clerkOAuth.tokens.set("eyJhbGciOi.jwt.token", {
      userId: "user_oauth",
      clientId: "gemini",
    });
    for (const scheme of ["bearer", "BEARER", "Bearer "]) {
      const res = await initialize("eyJhbGciOi.jwt.token", scheme);
      expect(res.status, scheme).toBe(200);
    }
    expect(
      clerkOAuth.requests.map((r) => r.headers.get("authorization")),
    ).toEqual(Array(3).fill("Bearer eyJhbGciOi.jwt.token"));
  });

  it.each([
    [
      "created in the Clerk dashboard (Gemini's Client ID and secret)",
      "oat_static",
      "client_gemini_static",
    ],
    ["registered dynamically", "oat_dcr", "client_dcr_123"],
    [
      "identified by a metadata document",
      "oat_cimd",
      "https://claude.ai/oauth/client.json",
    ],
  ])("accepts a token from a client %s, scoped to the user who signed in", async (_kind, token, clientId) => {
    clerkOAuth.tokens.set(token, { userId: "user_gemini", clientId });
    const res = await callTool(token, "add_expense", {
      amount: 9.99,
      date: "2026-10-21",
      merchant: "Tim Hortons",
      category: "Food",
    });
    expect(res.status).toBe(200);
    expect(await rows("select user_id from pending_expenses")).toEqual([
      { user_id: "user_gemini" },
    ]);
    expect(clerkOAuth.seen.at(-1)).toBe(token);
  });

  it.each([
    ["the MCP server's resource URL", [URL_]],
    ["the resource URL with a trailing slash", [`${URL_}/`]],
    ["Budget's origin", ["https://budget.patmac.ca"]],
    ["only its own client id", ["client_dcr_123"]],
    ["another audience next to this one", ["https://other.example", URL_]],
  ])("accepts an opaque token whose audience is %s", async (_kind, aud) => {
    clerkOAuth.tokens.set("oat_aud", {
      userId: "user_oauth",
      clientId: "client_dcr_123",
      aud,
    });
    expect((await initialize("oat_aud")).status).toBe(200);
  });

  it("refuses an opaque token issued for another resource of the same Clerk instance", async () => {
    clerkOAuth.tokens.set("oat_other_app", {
      userId: "user_oauth",
      clientId: "client_other_app",
      aud: ["https://other-app.example/api"],
    });
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await initialize("oat_other_app");
    expect(res.status).toBe(401);
    expect(res.challenge).toContain('error="invalid_token"');
    const logged = spy.mock.calls.flat().join("\n");
    expect(logged).toContain("https://other-app.example/api");
    expect(logged).not.toContain("oat_other_app");
  });

  it("checks a JWT access token's aud claim after Clerk verifies it", async () => {
    const jwt = (aud: unknown) =>
      [
        Buffer.from('{"alg":"RS256","typ":"at+jwt"}').toString("base64url"),
        Buffer.from(JSON.stringify({ sub: "user_oauth", aud })).toString(
          "base64url",
        ),
        "signature",
      ].join(".");
    const mine = jwt(URL_);
    const theirs = jwt(["https://other-app.example"]);
    clerkOAuth.tokens.set(mine, { userId: "user_oauth", clientId: "c1" });
    clerkOAuth.tokens.set(theirs, { userId: "user_oauth", clientId: "c1" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await initialize(mine)).status).toBe(200);
    expect((await initialize(theirs)).status).toBe(401);
  });

  it("refuses a token Clerk reports as revoked", async () => {
    clerkOAuth.tokens.set("oat_revoked", {
      userId: "user_oauth",
      clientId: "client_dcr_123",
      revoked: true,
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await initialize("oat_revoked")).status).toBe(401);
  });

  it("only accepts the clients in MCP_OAUTH_CLIENT_IDS when it's set", async () => {
    vi.stubEnv("MCP_OAUTH_CLIENT_IDS", "client_claude, client_chatgpt");
    clerkOAuth.tokens.set("oat_listed", {
      userId: "user_oauth",
      clientId: "client_chatgpt",
    });
    clerkOAuth.tokens.set("oat_unlisted", {
      userId: "user_oauth",
      clientId: "client_other_app",
    });
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await initialize("oat_listed")).status).toBe(200);
    expect((await initialize("oat_unlisted")).status).toBe(401);
    expect(spy.mock.calls.flat().join("\n")).toContain("client_other_app");
  });

  it("rejects an OAuth token Clerk doesn't accept", async () => {
    expect((await initialize("oat_bad")).status).toBe(401);
  });

  it("answers 401, not a crash, when Clerk can't be reached", async () => {
    const { clerkClient } = await import("@clerk/nextjs/server");
    vi.mocked(clerkClient).mockRejectedValueOnce(new Error("network down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await initialize("oat_any");
    expect(res.status).toBe(401);
    expect(res.challenge).toContain('error="invalid_token"');
    expect(spy).toHaveBeenCalled();
  });
});

describe("MCP endpoint transport", () => {
  it("answers a CORS preflight for browser-based clients", async () => {
    const res = await OPTIONS(
      new Request(URL_, {
        method: "OPTIONS",
        headers: {
          origin: "https://gemini.google.com",
          "access-control-request-method": "POST",
          "access-control-request-headers":
            "authorization, content-type, mcp-protocol-version",
        },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toBe(
      "authorization, content-type, mcp-protocol-version",
    );
    expect(res.headers.get("access-control-expose-headers")).toContain(
      "Mcp-Session-Id",
    );
  });

  it("puts CORS headers on MCP answers too", async () => {
    const res = await initialize(await newKey());
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers a client that only accepts JSON with plain JSON", async () => {
    const key = await newKey();
    for (const accept of ["application/json", "*/*", ""]) {
      const res = await post(
        { authorization: `Bearer ${key}` },
        { jsonrpc: "2.0", id: 7, method: "tools/list", params: {} },
        accept,
      );
      expect(res.status, accept).toBe(200);
      expect(res.headers.get("content-type"), accept).toBe("application/json");
      const body = await res.json();
      expect(body.id).toBe(7);
      expect(body.result.tools.length).toBeGreaterThan(10);
    }
  });

  it("accepts a notification with 202 and no body for a JSON-only client", async () => {
    const res = await post(
      { authorization: `Bearer ${await newKey()}` },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      "application/json",
    );
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("says GET streams aren't offered (stateless), so clients don't wait on one", async () => {
    const res = await GET(
      new Request(URL_, {
        headers: {
          authorization: `Bearer ${await newKey()}`,
          accept: "text/event-stream",
        },
      }),
    );
    expect(res.status).toBe(405);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("doesn't advertise tool list changes, which nothing here sends", async () => {
    const res = await initialize(await newKey());
    expect(res.body.result.capabilities.tools).toEqual({ listChanged: false });
  });

  it("ends a 2026-era subscriptions/listen right away instead of holding it open", async () => {
    const meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "probe", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const res = await post(
      {
        authorization: `Bearer ${await newKey()}`,
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "subscriptions/listen",
      },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "subscriptions/listen",
        params: { notifications: { toolsListChanged: true }, _meta: meta },
      },
    );
    // Reading the whole body only finishes if the server closes the stream.
    const text = await Promise.race([
      res.text(),
      new Promise<string>((resolve) =>
        setTimeout(() => resolve("still open"), 2_000),
      ),
    ]);
    expect(text).not.toBe("still open");
    expect(text).toContain('"resultType":"complete"');
  });
});

describe("MCP endpoint with an API key", () => {
  it("introduces itself with the usage instructions", async () => {
    const res = await initialize(await newKey());
    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe("budget");
    expect(res.body.result.instructions).toContain("Pending Review");
  });

  it("lists every tool", async () => {
    const res = await rpc(await newKey(), "tools/list");
    const names = res.body.result.tools.map((t: { name: string }) => t.name);
    expect(names.sort()).toEqual([
      "add_expense",
      "add_fixed_bill",
      "add_income",
      "attach_receipt",
      "convert_expense_to_fixed_bill",
      "delete_expense",
      "delete_income",
      "edit_expense",
      "edit_fixed_bill",
      "edit_income",
      "find_matching_fixed_bill",
      "list_accounts",
      "list_categories",
      "list_expenses",
      "list_fixed_bills",
      "list_income",
      "mark_bill_paid",
      "mark_expense_paid",
      "propose_account",
      "read_receipt",
      "record_statement",
      "record_transfer",
      "sync_bank_balance",
      "unlink_fixed_bill",
      "update_account_balance",
    ]);
  });

  it("files what it adds under the key's owner, named after the key", async () => {
    const key = await newKey("Muse");
    signInAs("someone_else");
    await callTool(key, "add_expense", {
      amount: 45.67,
      date: "2026-10-20",
      merchant: "Shell",
      category: "Transportation",
    });
    expect(await rows("select user_id, client from pending_expenses")).toEqual([
      { user_id: "user_a", client: "Muse" },
    ]);
    expect(
      (await rows("select last_used_at from api_keys"))[0]?.last_used_at,
    ).not.toBeNull();
  });

  it("returns invalid input as a tool error the AI can read", async () => {
    const res = await callTool(await newKey(), "add_expense", {
      amount: -3,
      date: "2026-10-20",
      merchant: "Shell",
      category: "Transportation",
    });
    expect(res.status).toBe(200);
    const result = res.body.result ?? res.body.error;
    expect(JSON.stringify(result)).toMatch(/more than zero|Invalid/);
    expect(await rows("select * from pending_expenses")).toHaveLength(0);
  });
});

describe("OAuth discovery", () => {
  const PK = `pk_test_${btoa("clerk.budget.example$")}`;

  it.each([
    "https://budget.patmac.ca/.well-known/oauth-protected-resource",
    "https://budget.patmac.ca/.well-known/oauth-protected-resource/api/mcp",
  ])("names this app's Clerk instance as the sign-in server for /api/mcp at %s", async (url) => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PK);
    const res = resourceMetadata(new Request(url));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toEqual({
      resource: "https://budget.patmac.ca/api/mcp",
      authorization_servers: ["https://clerk.budget.example"],
      scopes_supported: ["profile", "email", "offline_access"],
      bearer_methods_supported: ["header"],
      resource_name: "Budget",
      resource_documentation: "https://budget.patmac.ca/review",
    });
  });

  it("names the resource after the host the client used, e.g. a preview deployment", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PK);
    const res = resourceMetadata(
      new Request(
        "https://budget-git-fix.vercel.app/.well-known/oauth-protected-resource/api/mcp",
      ),
    );
    expect((await res.json()).resource).toBe(
      "https://budget-git-fix.vercel.app/api/mcp",
    );
  });

  it("names the canonical resource in production, whichever host was used", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PK);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "budget.patmac.ca");
    const res = resourceMetadata(
      new Request(
        "https://budget-abc123-team.vercel.app/.well-known/oauth-protected-resource/api/mcp",
      ),
    );
    expect((await res.json()).resource).toBe(
      "https://budget.patmac.ca/api/mcp",
    );
  });

  it("says so plainly when Clerk isn't configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "");
    const res = resourceMetadata(
      new Request(
        "https://budget.patmac.ca/.well-known/oauth-protected-resource",
      ),
    );
    expect(res.status).toBe(503);
  });

  it.each([
    ["oauth-authorization-server", authServerMetadata],
    ["openid-configuration", openIdConfiguration],
  ] as const)("copies Clerk's %s document", async (document, handler) => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PK);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        issuer: "https://clerk.budget.example",
        registration_endpoint: "https://clerk.budget.example/oauth/register",
        client_id_metadata_document_supported: true,
      }),
    );
    const res = await handler();
    expect(fetchMock).toHaveBeenCalledWith(
      `https://clerk.budget.example/.well-known/${document}`,
      expect.anything(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toMatchObject({
      issuer: "https://clerk.budget.example",
      registration_endpoint: "https://clerk.budget.example/oauth/register",
    });
  });

  it("answers 502 when Clerk's metadata can't be fetched", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PK);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("timeout"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await authServerMetadata()).status).toBe(502);
  });

  it("validates Clerk publishable key decoded host against SSRF and hardens MCP CORS headers", () => {
    expect(MCP_CORS_HEADERS["Cache-Control"]).toBe("private, no-store");
    expect(MCP_CORS_HEADERS["X-Content-Type-Options"]).toBe("nosniff");

    const invalid = preflight(
      new Request(URL_, {
        method: "OPTIONS",
        headers: {
          "access-control-request-headers": "authorization; evil=1",
        },
      }),
    );
    expect(invalid.headers.get("Access-Control-Allow-Headers")).toBe(
      MCP_CORS_HEADERS["Access-Control-Allow-Headers"],
    );

    expect(clerkIssuer(`pk_test_${btoa("clerk.budget.example$")}`)).toBe(
      "https://clerk.budget.example",
    );
    expect(clerkIssuer("not_a_clerk_key")).toBeNull();
    expect(
      clerkIssuer(`pk_test_${btoa("169.254.169.254/latest/meta-data$")}`),
    ).toBeNull();
    expect(clerkIssuer(`pk_test_${btoa("127.0.0.1$")}`)).toBeNull();
    expect(clerkIssuer(`pk_test_${btoa("localhost:8080$")}`)).toBeNull();
    expect(clerkIssuer(`pk_test_${btoa("evil.example/path?x=1#")}`)).toBeNull();
  });
});
