"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ComponentProps, useOptimistic, useTransition } from "react";
import { CategoryBars } from "@/components/charts/category-bars";
import { categoryFilterQuery } from "@/lib/schemas/category-filter";

/**
 * `CategoryBars` whose bars filter the page: clicking one puts its category in
 * the URL, and clicking the selected one again clears it.
 */
export function CategoryFilterBars({
  categories,
  stacked,
  compared,
  category,
}: Pick<
  ComponentProps<typeof CategoryBars>,
  "categories" | "stacked" | "compared"
> & {
  /** The category the page is filtered to, from the URL. */
  category: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [, startTransition] = useTransition();
  // Marks the bar at once; the list follows when the server answers.
  const [selected, setSelected] = useOptimistic(category);

  const onSelect = (clicked: string) => {
    const next = clicked === selected ? null : clicked;
    const qs = categoryFilterQuery(window.location.search, next);
    startTransition(() => {
      setSelected(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  };

  return (
    <CategoryBars
      categories={categories}
      stacked={stacked}
      compared={compared}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
