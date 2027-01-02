"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/money";
import type { PendingIncome } from "@/lib/pending-income";
import type { SplitTarget } from "@/lib/split-bills";

/**
 * Picks the bill or expense a payment is someone's share of, showing what it
 * will cost the user afterwards.
 */
export function SplitPaymentDialog({
  payment,
  targets,
  disabled,
  onSplit,
  trigger,
}: {
  payment: Pick<PendingIncome, "id" | "label" | "amountCents">;
  targets: SplitTarget[];
  disabled: boolean;
  onSplit: (target: SplitTarget) => void;
  trigger: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);

  const query = text.trim().toLowerCase();
  const shown = targets.filter((t) => t.name.toLowerCase().includes(query));
  // Only what's on screen can be saved, so a search can't hide the choice.
  const picked = shown.find((t) => t.id === pickedId);
  const extra = picked ? payment.amountCents - picked.costCents : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setText("");
          setPickedId(null);
        }
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            What is this {formatMoney(payment.amountCents)} for?
          </DialogTitle>
          <DialogDescription>
            Pick what {payment.label} is paying you back for. It will cost you
            only your part, and the payment won't count as take-home.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Search bills and expenses"
          placeholder="Search bills and expenses"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <fieldset className="grid max-h-72 min-w-0 gap-1 overflow-y-auto">
          <legend className="sr-only">Bills and expenses</legend>
          {shown.map((target) => (
            <label
              key={target.id}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-transparent p-2 hover:bg-muted has-checked:border-primary has-checked:bg-muted"
            >
              <input
                type="radio"
                name={`split-${payment.id}`}
                className="accent-primary"
                checked={target.id === pickedId}
                onChange={() => setPickedId(target.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {target.name}
                </span>
                <span className="block text-muted-foreground text-xs">
                  {target.date ?? "Fixed bill"}
                </span>
              </span>
              <span className="tabular-nums">
                {formatMoney(target.costCents)}
              </span>
            </label>
          ))}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">
              Nothing matches your search.
            </p>
          ) : null}
        </fieldset>
        {picked ? (
          <p aria-live="polite" className="text-muted-foreground">
            Your part: {formatMoney(Math.max(0, -extra))} of{" "}
            {formatMoney(picked.costCents)}.
            {extra > 0
              ? ` The extra ${formatMoney(extra)} counts as take-home.`
              : ""}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            disabled={!picked || disabled}
            onClick={() => {
              if (!picked) return;
              setOpen(false);
              onSplit(picked);
            }}
          >
            Mark as split
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
