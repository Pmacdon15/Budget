import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";

export const metadata: Metadata = {
  title: "Sign up",
  description:
    "Create a Budget account: enter your fixed bills once, log take-home pay and spending, and see what's left each month.",
  alternates: { canonical: "/sign-up" },
};

/** Prerender `/sign-up` itself; Clerk's deeper steps (`/sign-up/...`) render on demand. */
export function generateStaticParams() {
  return [{ "sign-up": [] }];
}

export default function SignUpPage() {
  return (
    <AuthShell>
      <SignUp />
    </AuthShell>
  );
}
