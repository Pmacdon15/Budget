import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { securityHeaderRules } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  /* config options here */
  async headers() {
    return securityHeaderRules();
  },
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    // Vercel restores Turbopack's disk cache between builds, and a reused
    // cache has made the build run src/instrumentation.ts through PostCSS
    // ("CssSyntaxError: Unknown word SENTRY_TUNNEL") in pats-pretrips.
    // Production builds start clean instead; `next dev` keeps its cache.
    turbopackFileSystemCacheForBuild: false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withSentryConfig(nextConfig, {
  org: "pat-mac",
  project: "budget",
  // Source maps upload only when SENTRY_AUTH_TOKEN is set (on Vercel), so
  // stack traces in Sentry, and the issues Claude fixes, show real code.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  silent: !process.env.CI,
  telemetry: false,
  // Smaller browser SDK: no debug logging, and none of Session Replay's
  // extras (Replay isn't used).
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
});
