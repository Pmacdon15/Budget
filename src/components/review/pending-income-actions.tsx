"use client";

import { ArrowRightLeft, Check, ChevronDown, Split } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/forms/confirm-action";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PendingIncome } from "@/lib/pending-income";
import type { SplitBillOption, SplitTarget } from "@/lib/split-bills";
import type { TransferSource, Withdrawal } from "@/lib/transfer-matching";
import {
  useApprovePendingIncome,
  useRejectPendingIncome,
  useTransferPendingIncome,
} from "@/mutations/pending-income";
import { DepositTransferDialog } from "./deposit-transfer-dialog";
import { SplitPaymentDialog } from "./split-payment-dialog";

/**
 * Approve adds it to take-home; Reject throws it away. With split bills (rent
 * shared with a roommate), it can instead be marked as that bill's split: the
 * other person's share, which lowers the bill rather than counting as income.
 * Any other bill or a recent expense can be picked for a one-off share. With
 * another account, it can be recorded as a transfer from that one instead.
 */
export function PendingIncomeActions({
  item,
  splitBills = [],
  suggestedBillId = null,
  splitTargets = [],
  transferAccounts = [],
  withdrawals = [],
  suggestedWithdrawalId = null,
}: {
  item: PendingIncome;
  /** The user's split bills active in the item's month. */
  splitBills?: SplitBillOption[];
  /** The split bill whose payer this looks like, to put first. */
  suggestedBillId?: string | null;
  /** Other bills and recent expenses it could be a one-off share of. */
  splitTargets?: SplitTarget[];
  /** The user's other accounts, which it could have been moved from. */
  transferAccounts?: { id: string; name: string }[];
  /** Withdrawals from those accounts that it could be, likeliest first. */
  withdrawals?: Withdrawal[];
  /** The withdrawal it looks like, picked already in the dialog. */
  suggestedWithdrawalId?: string | null;
}) {
  const approve = useApprovePendingIncome();
  const transfer = useTransferPendingIncome();
  const busy = approve.isPending || transfer.isPending;
  // Hides the row the moment it's approved (its card has
  // `has-data-removing:hidden`), so the list doesn't shift a second later.
  const [removing, setRemoving] = useState(false);
  const restore = (error: Error) => {
    setRemoving(false);
    toast.error(error.message);
  };
  const reject = useRejectPendingIncome();
  const markSplit = (bill: SplitBillOption) => {
    setRemoving(true);
    approve.mutate(
      { id: item.id, splitBillId: bill.id },
      {
        onSuccess: () => toast.success(`Marked as ${bill.name} split`),
        onError: restore,
      },
    );
  };
  const splitWith = (target: SplitTarget) => {
    setRemoving(true);
    approve.mutate(
      target.kind === "bill"
        ? { id: item.id, splitBillId: target.id }
        : { id: item.id, splitExpenseId: target.id },
      {
        onSuccess: () => toast.success(`Marked as ${target.name} split`),
        onError: restore,
      },
    );
  };
  const saveTransfer = (source: TransferSource, accountName: string) => {
    setRemoving(true);
    transfer.mutate(
      { id: item.id, source },
      {
        onSuccess: () =>
          toast.success(`Recorded as a transfer from ${accountName}`),
        onError: restore,
      },
    );
  };
  const suggested = splitBills.find((b) => b.id === suggestedBillId);

  return (
    <div
      className="flex flex-wrap items-center gap-1"
      data-removing={removing || undefined}
    >
      <ConfirmAction
        trigger={
          <Button size="sm" variant="ghost">
            Reject
          </Button>
        }
        title="Reject this income?"
        description={`“${item.label}” won't be added to your take-home.`}
        confirmLabel="Reject"
        successMessage="Income rejected"
        mutation={reject}
        variables={item.id}
      />
      {splitBills.length === 1 && splitBills[0] ? (
        <Button
          size="sm"
          variant={suggested ? "default" : "outline"}
          disabled={busy}
          onClick={() => splitBills[0] && markSplit(splitBills[0])}
        >
          <Split /> {splitBills[0].name} split
        </Button>
      ) : splitBills.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="sm"
                variant={suggested ? "default" : "outline"}
                disabled={busy}
              >
                <Split /> {suggested ? `${suggested.name} split` : "Bill split"}
                <ChevronDown />
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            {[...splitBills]
              .sort(
                (a, b) =>
                  Number(b.id === suggestedBillId) -
                  Number(a.id === suggestedBillId),
              )
              .map((bill) => (
                <DropdownMenuItem key={bill.id} onClick={() => markSplit(bill)}>
                  {bill.name} split
                  {bill.splitWith ? ` (${bill.splitWith})` : ""}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {splitTargets.length > 0 ? (
        <SplitPaymentDialog
          payment={item}
          targets={splitTargets}
          disabled={busy}
          onSplit={splitWith}
          trigger={
            <Button size="sm" variant="outline" disabled={busy}>
              {splitBills.length > 0 ? (
                "Other split…"
              ) : (
                <>
                  <Split /> Split…
                </>
              )}
            </Button>
          }
        />
      ) : null}
      {transferAccounts.length > 0 ? (
        <DepositTransferDialog
          deposit={item}
          accounts={transferAccounts}
          withdrawals={withdrawals}
          suggestedId={suggestedWithdrawalId}
          disabled={busy}
          onTransfer={saveTransfer}
          trigger={
            <Button
              size="sm"
              variant={suggestedWithdrawalId ? "default" : "outline"}
              disabled={busy}
            >
              <ArrowRightLeft /> Transfer…
            </Button>
          }
        />
      ) : null}
      <Button
        size="sm"
        variant={suggested || suggestedWithdrawalId ? "outline" : "default"}
        disabled={busy}
        onClick={() => {
          setRemoving(true);
          approve.mutate(item.id, {
            onSuccess: () => toast.success("Added to take-home"),
            onError: restore,
          });
        }}
      >
        <Check /> Add income
      </Button>
    </div>
  );
}
