import { ClerkProvider } from "@clerk/nextjs";

/**
 * Clerk for the pages that use it: the signed-in app and the sign-in and
 * sign-up pages. The public pages (the homepage, /privacy, /mcp) sit outside
 * it, so they don't download Clerk's browser SDK, which PageSpeed counted
 * against their load time. Sign-in itself is checked in src/proxy.ts and on
 * the server, neither of which needs this provider.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up">
      {children}
    </ClerkProvider>
  );
}
