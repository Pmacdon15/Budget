import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/welcome",
  // The privacy policy and the AI connector guide, which directories link to.
  "/privacy",
  "/mcp",
  // Vercel Cron jobs. Each route checks CRON_SECRET itself.
  "/api/cron/(.*)",
  // Plaid's webhooks. The route checks their signature itself.
  "/api/plaid/webhook",
  // The MCP server checks its own OAuth token or API key, and answers 401
  // with a sign-in hint instead of a redirect, which MCP clients need.
  "/api/mcp",
  // OAuth discovery documents for MCP clients. Public by definition.
  "/.well-known/(.*)",
  // CSP violation reports: browsers send them without cookies.
  "/api/csp-report",
  // SEO: crawlers and link previews must reach these without signing in.
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image(.*)",
  // Sentry's browser events (the tunnel in src/lib/sentry.ts): errors from
  // signed-out pages must reach it too.
  "/monitoring(.*)",
]);
const isHome = createRouteMatcher(["/"]);

export default clerkMiddleware(async (auth, req) => {
  if (isHome(req)) {
    // Signed in: "/" is the overview, exactly as before.
    // Signed out: show the public homepage at "/" instead of bouncing to sign-in.
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.rewrite(new URL("/welcome", req.url));
    }
    return;
  }
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
