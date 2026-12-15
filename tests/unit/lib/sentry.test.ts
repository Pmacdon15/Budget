// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureRequestError: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
  serveTunnelIntegration: vi.fn((options: unknown) => ({ tunnel: options })),
}));
vi.mock("@sentry/nextjs", () => sentry);

import { onRequestError, register } from "@/instrumentation";
import { SENTRY_TUNNEL, sentryOptions } from "@/lib/sentry";

describe("sentryOptions", () => {
  it("reports errors only, without personal data, when a DSN is set", () => {
    expect(
      sentryOptions({
        dsn: "https://key@o1.ingest.sentry.io/1",
        environment: "production",
      }),
    ).toEqual({
      dsn: "https://key@o1.ingest.sentry.io/1",
      enabled: true,
      environment: "production",
      tracesSampleRate: 0,
      sendDefaultPii: false,
    });
  });

  it("is off without a DSN and names the environment development", () => {
    expect(sentryOptions({ dsn: undefined, environment: undefined })).toEqual(
      expect.objectContaining({
        enabled: false,
        environment: "development",
      }),
    );
  });

  it("tunnels browser events through a same-origin route", () => {
    expect(SENTRY_TUNNEL).toEqual({ path: "/monitoring" });
  });
});

describe("instrumentation", () => {
  afterEach(() => vi.resetModules());

  it("starts Sentry on the Node.js server, serving the browser tunnel", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    register();
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        environment: "preview",
        integrations: [{ tunnel: { path: "/monitoring" } }],
      }),
    );
    expect(onRequestError).toBe(sentry.captureRequestError);
  });

  it("starts Sentry on the edge runtime without the tunnel", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
    vi.stubEnv("NEXT_RUNTIME", "edge");
    register();
    expect(sentry.init.mock.calls[0]?.[0]).not.toHaveProperty("integrations");
  });

  it("waits for the browser to be idle, then starts Sentry through the tunnel", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    const idle: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
    sentry.init.mockClear();
    const client = await import("@/instrumentation-client");

    // Nothing loads during the page's first paint.
    expect(sentry.init).not.toHaveBeenCalled();
    client.onRouterTransitionStart("/report", "push");
    expect(sentry.captureRouterTransitionStart).not.toHaveBeenCalled();

    for (const cb of idle) cb();
    await vi.waitFor(() =>
      expect(sentry.init).toHaveBeenCalledWith(
        expect.objectContaining({
          enabled: true,
          environment: "production",
          tunnel: { path: "/monitoring" },
        }),
      ),
    );
    client.onRouterTransitionStart("/report", "push");
    expect(sentry.captureRouterTransitionStart).toHaveBeenCalledWith(
      "/report",
      "push",
    );
    vi.unstubAllGlobals();
  });

  it("doesn't load the browser SDK at all without a DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const idle: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
    sentry.init.mockClear();
    await import("@/instrumentation-client");
    expect(idle).toHaveLength(0);
    expect(sentry.init).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("sentry-client", () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("reports errors thrown before Sentry started, once it starts", async () => {
    const capture = vi.fn();
    vi.doMock("@sentry/nextjs", () => ({
      ...sentry,
      captureException: capture,
    }));
    const idle: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
    const { startSentryWhenIdle } = await import("@/lib/sentry-client");
    startSentryWhenIdle();

    const early = new Error("before Sentry");
    window.dispatchEvent(new ErrorEvent("error", { error: early }));
    expect(capture).not.toHaveBeenCalled();

    for (const cb of idle) cb();
    await vi.waitFor(() => expect(capture).toHaveBeenCalledWith(early));
    vi.doUnmock("@sentry/nextjs");
  });

  it("starts Sentry when something reports an error before it loaded", async () => {
    const capture = vi.fn();
    vi.doMock("@sentry/nextjs", () => ({
      ...sentry,
      captureException: capture,
    }));
    sentry.init.mockClear();
    const { captureClientException } = await import("@/lib/sentry-client");
    const error = new Error("root layout failed");
    captureClientException(error);
    await vi.waitFor(() => expect(capture).toHaveBeenCalledWith(error));
    expect(sentry.init).toHaveBeenCalledOnce();
    vi.doUnmock("@sentry/nextjs");
  });
});
