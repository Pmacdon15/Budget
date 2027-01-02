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
import { formatMoney } from "@/lib/money";
import type { PendingIncome } from "@/lib/pending-income";
import type { TransferSource, Withdrawal } from "@/lib/transfer-matching";

/** What a withdrawal is in Budget now, shown under its name. */
const KIND_LABELS: Record<Withdrawal["kind"], string> = {
  expense: "Expense",
  pending: "On Review",
  bank: "Bank transaction",
  transfer: "Recorded transfer",
};

type Option = {
  key: string;
  title: string;
  detail: string | null;
  source: TransferSource;
  accountName: string;
  withdrawal: Withdrawal | null;
};

const toOption = (w: Withdrawal): Option => ({
  key: w.id,
  title: w.label,
  detail: `${w.accountName} · ${w.date} · ${KIND_LABELS[w.kind]}`,
  source: { withdrawal: { kind: w.kind, id: w.id } },
  accountName: w.accountName,
  withdrawal: w,
});

/** What saving does to the withdrawal, so nothing disappears unannounced. */
function effect({ withdrawal: w, accountName }: Option): string {
  if (!w) return `Moves the money out of ${accountName}.`;
  if (w.kind === "transfer") return "Uses the transfer you already recorded.";
  if (w.kind === "bank") return `Pairs it with that ${accountName} withdrawal.`;
  return `“${w.label}” stops counting as spending and becomes this transfer.${
    w.hasReceipt ? " Its receipt is deleted." : ""
  }`;
}

/**
 * Picks where a deposit came from: the withdrawal on another account that it
 * matches, or just the account when Budget doesn't have the withdrawal.
 */
export function DepositTransferDialog({
  deposit,
  accounts,
  withdrawals,
  suggestedId,
  disabled,
  onTransfer,
  trigger,
}: {
  deposit: Pick<PendingIncome, "id" | "label" | "amountCents" | "hasReceipt">;
  /** The user's other accounts. */
  accounts: { id: string; name: string }[];
  withdrawals: Withdrawal[];
  suggestedId: string | null;
  disabled: boolean;
  onTransfer: (source: TransferSource, accountName: string) => void;
  trigger: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [pickedKey, setPickedKey] = useState<string | null>(null);

  const matches = withdrawals.map(toOption);
  const others = accounts.map(
    (a): Option => ({
      key: a.id,
      title: a.name,
      detail: null,
      source: { fromAccountId: a.id },
      accountName: a.name,
      withdrawal: null,
    }),
  );
  const key = pickedKey ?? suggestedId;
  const picked = [...matches, ...others].find((o) => o.key === key);

  const group = (legend: string, options: Option[]) => (
    <fieldset className="grid min-w-0 gap-1">
      <legend className="mb-1 font-medium text-sm">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.key}
          className="flex cursor-pointer items-center gap-3 rounded-lg border border-transparent p-2 hover:bg-muted has-checked:border-primary has-checked:bg-muted"
        >
          <input
            type="radio"
            name={`transfer-${deposit.id}`}
            className="accent-primary"
            checked={option.key === key}
            onChange={() => setPickedKey(option.key)}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{option.title}</span>
            {option.detail ? (
              <span className="block text-muted-foreground text-xs">
                {option.detail}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </fieldset>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPickedKey(null);
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Where did this {formatMoney(deposit.amountCents)} come from?
          </DialogTitle>
          <DialogDescription>
            Money moved between your own accounts is a transfer. It counts as
            neither take-home nor spending.
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-80 gap-4 overflow-y-auto">
          {matches.length > 0 ? group("Matching withdrawals", matches) : null}
          {group(
            matches.length > 0 ? "None of these, only the account" : "Account",
            others,
          )}
        </div>
        {picked ? (
          <p aria-live="polite" className="text-muted-foreground text-sm">
            {effect(picked)}
            {deposit.hasReceipt ? " The deposit's receipt is deleted." : ""}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            disabled={!picked || disabled}
            onClick={() => {
              if (!picked) return;
              setOpen(false);
              onTransfer(picked.source, picked.accountName);
            }}
          >
            Record transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
