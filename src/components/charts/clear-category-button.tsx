"use client";

import { X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { categoryFilterQuery } from "@/lib/schemas/category-filter";

/** Drops the category a clicked bar filtered the page to. */
export function ClearCategoryButton() {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() => {
        const qs = categoryFilterQuery(window.location.search, null);
        startTransition(() => {
          router.replace(qs ? `${pathname}?${qs}` : pathname, {
            scroll: false,
          });
        });
      }}
    >
      <X /> Show all
    </Button>
  );
}
