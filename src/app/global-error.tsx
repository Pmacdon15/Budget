"use client";

import { useEffect } from "react";
import { captureClientException } from "@/lib/sentry-client";

/**
 * Shown when the root layout itself fails to render. Reports the error to
 * Sentry, which React's error boundary would otherwise swallow.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureClientException(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main style={{ padding: "2rem", fontFamily: "system-ui" }}>
          <h1>Something went wrong</h1>
          <p>The error has been reported. Please try again.</p>
          <button onClick={() => reset()} type="button">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
