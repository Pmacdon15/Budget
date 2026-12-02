import { beforeAll, beforeEach, vi } from "vitest";
import { clerkOAuth, signInAs } from "../helpers/auth";
import { resetTestDb, startTestDb } from "../helpers/test-db";

// The app's Neon client is swapped for an in-memory Postgres running the real schema.
vi.mock("@/db/client", async () => {
  const { neonLikeSql } = await import("../helpers/test-db");
  const sql = neonLikeSql();
  return { db: () => sql };
});

vi.mock("@clerk/nextjs/server", async () => {
  const { authState, clerkOAuth } = await import("../helpers/auth");
  return {
    auth: vi.fn(async () => ({ userId: authState.userId })),
    // The MCP endpoint asks Clerk about OAuth access tokens directly.
    clerkClient: vi.fn(async () => ({
      authenticateRequest: vi.fn(async (request: Request) =>
        clerkOAuth.authenticate(request),
      ),
      idPOAuthAccessToken: {
        verify: vi.fn(async (token: string) => clerkOAuth.verify(token)),
      },
    })),
  };
});

vi.mock("next/navigation", async () => {
  const { RedirectError } = await import("../helpers/auth");
  return {
    redirect: vi.fn((url: string) => {
      throw new RedirectError(url);
    }),
    // For client components rendered inside pages (the Spending search form).
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/",
  };
});

// `cacheTag` and `cacheLife` only work inside a `"use cache"` scope, which
// Next sets up and vitest doesn't; the `"use cache"` directives themselves are
// inert string literals here, so the db reads run their real SQL. These spies
// are what tests/integration/db/cache-tags.test.ts asserts on.
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
}));
// `connection()` throws outside a request; in tests every call is "the request".
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}));
vi.mock("next/link", async () => import("../stubs/next-link"));
// `cookies()` throws outside a request; tests share one jar, cleared per test.
vi.mock("next/headers", async (importOriginal) => {
  const { cookieJar } = await import("../helpers/cookies");
  return {
    ...(await importOriginal<typeof import("next/headers")>()),
    cookies: vi.fn(async () => cookieJar),
  };
});

beforeAll(async () => {
  await startTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  (await import("../helpers/cookies")).cookieJar.clear();
  signInAs("user_a");
  clerkOAuth.reset();
});
