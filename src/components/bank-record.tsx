"use client";

import { Landmark } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatMoney } from "@/lib/money";
import type { BankRecord } from "@/lib/types";

/**
 * The bank's own record of a charge, where its receipt link would be. Shown
 * until the expense has a receipt.
 */
export function BankRecordButton({
  record,
  label,
}: {
  record: BankRecord;
  /** The expense's description. */
  label: string;
}) {
  const lines = [
    ["Bank", record.bank],
    [
      "Account",
      record.mask ? `${record.account} ••${record.mask}` : record.account,
    ],
    ["Date", record.date],
    ["Amount", formatMoney(record.amountCents)],
    ["As the bank lists it", record.name],
    ...(record.merchant && record.merchant !== record.name
      ? [["Merchant", record.merchant]]
      : []),
  ];
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            aria-label={`View bank record for ${label}`}
            title="View bank record"
          >
            <Landmark className="size-3.5" />
          </button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bank record</DialogTitle>
          <DialogDescription>
            What your bank reported. A receipt you scan, upload or send from an
            AI app takes its place.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {lines.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="break-words text-right">{value}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
