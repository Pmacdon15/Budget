import type { ReactNode } from "react";
import { SiteFooter } from "@/components/home/site-footer";
import { SiteHeader } from "@/components/home/site-header";

/**
 * A signed-out page meant for reading, such as the privacy policy or the AI
 * connector guide: the homepage's header and footer around one column.
 */
export function DocPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader />
      <main className="flex-1">
        <article className="mx-auto flex max-w-3xl flex-col gap-10 px-4 py-14 md:py-20">
          <header className="flex flex-col gap-4">
            <h1 className="text-balance font-semibold text-4xl tracking-tight sm:text-6xl">
              {title}
            </h1>
            <div className="grid gap-3 text-lg text-muted-foreground">
              {intro}
            </div>
          </header>
          {children}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}

/** One titled part of a DocPage. */
export function DocSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3 border-t pt-6 leading-relaxed">
      <h2 className="font-semibold text-2xl tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

/** Classes for a link inside a DocPage's text. */
export const DOC_LINK =
  "font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground";

/** Classes for a bulleted list inside a DocPage. */
export const DOC_LIST = "grid list-disc gap-2 pl-5";
