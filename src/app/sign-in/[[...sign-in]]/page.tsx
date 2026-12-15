import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to Budget to see your fixed bills, take-home pay, spending and what's left this month.",
  alternates: { canonical: "/sign-in" },
  // Same Clerk form as /sign-up; keep it out of search results, follow links.
  robots: { index: false, follow: true },
};

/** Prerender `/sign-in` itself; Clerk's deeper steps (`/sign-in/...`) render on demand. */
export function generateStaticParams() {
  return [{ "sign-in": [] }];
}

export default function SignInPage() {
  return (
    <AuthShell>
      <SignIn />
    </AuthShell>
  );
}
