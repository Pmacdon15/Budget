"use client";

import { useState, useTransition } from "react";
import { sendPipelineTestError } from "@/actions/pipeline-test";
import { Button } from "@/components/ui/button";

type Outcome = Awaited<ReturnType<typeof sendPipelineTestError>>;

/** Sends one test error to Sentry per click. See /pipeline-test. */
export function PipelineTestButton() {
  const [isPending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Button
        className="w-fit"
        variant="destructive"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            setOutcome(await sendPipelineTestError());
          })
        }
      >
        {isPending ? "Sending…" : "Send test error"}
      </Button>
      {outcome?.success && (
        <output className="block text-sm">
          Sent test error <strong>{outcome.data.id}</strong>. Watch Sentry, then
          Linear, then GitHub issues and Actions for it.
        </output>
      )}
      {outcome && !outcome.success && (
        <p className="text-destructive text-sm" role="alert">
          {outcome.error}
        </p>
      )}
    </div>
  );
}
