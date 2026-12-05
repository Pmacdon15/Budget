"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { monthLabel } from "@/lib/month";
import { useDismissTakeHomeNudge } from "@/mutations/nudges";

/**
 * The "no take-home recorded" reminder on the overview. Its X closes it for
 * this month for good: it hides at once, and comes back only if saving that
 * fails. Other months still show it.
 */
export function TakeHomeNudge({
  month,
  description,
  action,
}: {
  month: string;
  description: string;
  action: React.ReactNode;
}) {
  const dismiss = useDismissTakeHomeNudge();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  const close = () => {
    setHidden(true);
    dismiss.mutate(month, {
      onError: (error) => {
        setHidden(false);
        toast.error(error.message);
      },
    });
  };

  return (
    <Card className="mb-6 border-amber-500/40 bg-amber-500/5">
      <CardHeader>
        <CardTitle>No take-home recorded for {monthLabel(month)}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction className="flex items-center gap-1">
          {action}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Dismiss the take-home reminder for ${monthLabel(month)}`}
            onClick={close}
          >
            <X />
          </Button>
        </CardAction>
      </CardHeader>
    </Card>
  );
}
