import Link from "next/link";

/** Shown where a file was saved without being read, as the plan doesn't include it. */
export function ReadingNotInPlan() {
  return (
    <p className="text-muted-foreground">
      Your plan doesn't include reading receipts with AI, so the amount wasn't
      checked.{" "}
      <Link href="/plans" className="underline underline-offset-4">
        See plans
      </Link>
    </p>
  );
}
