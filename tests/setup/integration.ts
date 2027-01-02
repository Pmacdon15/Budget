import { beforeAll, beforeEach, vi } from "vitest";
import { billing, clerkOAuth, signInAs } from "../helpers/auth";
import { resetTestDb, startTestDb } from "../helpers/test-db";

// The app's Neon client is swapped for an in-memory Postgres running the real schema.
vi.mock("@/db/client", async () => {
  const { neonLikeSql } = await import("../helpers/test-db");
  const sql = neonLikeSql();
  return { db: () => sql };
});

vi.mock("@clerk/nextjs/server", async () => {
  const { authState, billing, clerkOAuth } = await import("../helpers/auth");
  return {
    auth: vi.fn(async () => ({
      userId: authState.userId,
      has: ({ feature }: { feature: string }) =>
        (billing.features.get(authState.userId ?? "") ?? []).includes(feature),
    })),
    // The MCP endpoint asks Clerk about OAuth access tokens directly.
    clerkClient: vi.fn(async () => ({
      authenticateRequest: vi.fn(async (request: Request) =>
        clerkOAuth.authenticate(request),
      ),
      idPOAuthAccessToken: {
        verify: vi.fn(async (token: string) => clerkOAuth.verify(token)),
      },
      users: {
        getUser: async (id: string) => {
          if (billing.deleted.has(id)) {
            throw Object.assign(new Error("Not found"), { status: 404 });
          }
          const address = billing.emails.get(id);
          return {
            id,
            emailAddresses: address
              ? [
                  {
                    emailAddress: address.email,
                    verification: {
                      status: address.verified ? "verified" : "unverified",
                    },
                  },
                ]
              : [],
          };
        },
      },
      billing: {
        getUserBillingSubscription: async (id: string) => {
          if (billing.down) {
            throw Object.assign(new Error("Down"), { status: 503 });
          }
          const features = billing.features.get(id) ?? [];
          return {
            subscriptionItems: [
              {
                status: "active",
                periodEnd: null,
                plan: { features: features.map((slug) => ({ slug })) },
              },
            ],
          };
        },
      },
    })),
  };
});

// Clerk's pricing table needs its provider and network; pages only place it.
vi.mock("@clerk/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/nextjs")>()),
  PricingTable: () => null,
}));

vi.mock("next/navigation", async () => {
  const { RedirectError } = await import("../helpers/auth");
  const { unstable_rethrow } = await import(
    "next/dist/client/components/unstable-rethrow"
  );
  return {
    unstable_rethrow,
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

beforeAll(async () => {
  await startTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  signInAs("user_a");
  clerkOAuth.reset();
  billing.reset();
});
