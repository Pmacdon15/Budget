/*
 * Loads Sentry in the browser only after the page has finished loading, so
 * its ~170 KB SDK never competes with the first paint (PageSpeed counted it
 * as unused, render-delaying JavaScript on every page). Errors thrown before
 * it loads are queued and reported once it starts, and anything that wants to
 * report an error (global-error.tsx) waits for it here.
 *
 * Imported by src/instrumentation-client.ts, so relative imports only.
 */
import { SENTRY_TUNNEL, sentryOptions } from "./sentry";

type SentryModule = typeof import("./sentry-browser");

let loading: Promise<SentryModule> | undefined;
let loaded: SentryModule | undefined;

/** Imports and starts the Sentry SDK once; later calls get the same promise. */
export function loadSentry(): Promise<SentryModule> {
  loading ??= import("./sentry-browser").then((Sentry) => {
    // Written out in full so Next inlines the NEXT_PUBLIC_ values.
    Sentry.init({
      ...sentryOptions({
        dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
        environment: process.env.NEXT_PUBLIC_VERCEL_ENV,
      }),
      tunnel: SENTRY_TUNNEL,
    });
    loaded = Sentry;
    return Sentry;
  });
  return loading;
}

/** Reports an error, starting Sentry first if it hasn't loaded yet. */
export function captureClientException(error: unknown): void {
  void loadSentry().then((Sentry) => Sentry.captureException(error));
}

/** The loaded SDK, or undefined while it is still deferred. */
export function sentryIfLoaded(): SentryModule | undefined {
  return loaded;
}

/**
 * Queues uncaught errors until Sentry starts, then loads it once the browser
 * is idle after the `load` event (or after a few seconds at most).
 */
export function startSentryWhenIdle(): void {
  const queued: unknown[] = [];
  const onError = (event: ErrorEvent) =>
    queued.push(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) =>
    queued.push(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  const start = () => {
    void loadSentry().then((Sentry) => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      for (const error of queued.splice(0)) Sentry.captureException(error);
    });
  };
  const whenIdle = () => {
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(start, { timeout: 4000 });
    } else {
      setTimeout(start, 2000);
    }
  };
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
}
