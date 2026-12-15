import { sentryIfLoaded, startSentryWhenIdle } from "./lib/sentry-client";

// Starts Sentry in the browser once the page has loaded and the browser is
// idle, so the SDK stays out of the first paint. Errors before then are
// queued and sent when it starts (src/lib/sentry-client.ts). Reporting is off
// unless NEXT_PUBLIC_SENTRY_DSN is set, so then the SDK isn't loaded at all.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  startSentryWhenIdle();
}

// Lets Sentry follow client-side navigations between pages, once it's loaded.
export function onRouterTransitionStart(
  ...args: Parameters<
    typeof import("./lib/sentry-browser").captureRouterTransitionStart
  >
) {
  sentryIfLoaded()?.captureRouterTransitionStart(...args);
}
