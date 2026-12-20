import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { PipelineTestButton } from "@/components/pipeline-test-button";

export const metadata: Metadata = {
  title: "Pipeline test",
  robots: { index: false, follow: false },
};

/**
 * Sends a fake production error to test the Sentry → GitHub →
 * Claude auto-fix pipeline (docs/auto-fix-pipeline.md). Only users whose
 * verified email is in PIPELINE_TEST_EMAILS can send one; the server action
 * checks.
 */
export default function PipelineTestPage() {
  return (
    <>
      <PageHeader
        title="Auto-fix pipeline test"
        description={
          <>
            Each click sends a new error to Sentry. On production it should
            become a GitHub issue with the <code>bug</code> label. Add the{" "}
            <code>claude</code> label to it for a draft PR that adds the
            error&apos;s ID to <code>docs/pipeline-test-log.md</code>. Close or
            merge that PR, then resolve the issue in Sentry.
          </>
        }
      />
      <PipelineTestButton />
    </>
  );
}
