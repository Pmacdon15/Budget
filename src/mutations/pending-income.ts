"use client";

import { useMutation } from "@tanstack/react-query";
import {
  approvePendingIncome,
  approvePendingIncomeAsTransfer,
  approvePendingIncomeForExpense,
  rejectPendingIncome,
} from "@/actions/pending-income";
import type { TransferSource } from "@/lib/transfer-matching";
import { type ActionError, unwrap } from "@/mutations/action-error";

/** The item's id, or the id and the bill or expense it is a share of. */
export type ApproveIncomeVariables =
  | string
  | { id: string; splitBillId: string }
  | { id: string; splitExpenseId: string };

export function useApprovePendingIncome() {
  return useMutation<void, ActionError, ApproveIncomeVariables>({
    mutationKey: ["pending-income", "approve"],
    mutationFn: async (variables) =>
      unwrap(
        typeof variables === "string"
          ? await approvePendingIncome(variables)
          : "splitExpenseId" in variables
            ? await approvePendingIncomeForExpense(
                variables.id,
                variables.splitExpenseId,
              )
            : await approvePendingIncome(variables.id, variables.splitBillId),
      ),
  });
}

/** Saves a deposit as money moved from another of the user's accounts. */
export function useTransferPendingIncome() {
  return useMutation<void, ActionError, { id: string; source: TransferSource }>(
    {
      mutationKey: ["pending-income", "transfer"],
      mutationFn: async ({ id, source }) =>
        unwrap(await approvePendingIncomeAsTransfer(id, source)),
    },
  );
}

export function useRejectPendingIncome() {
  return useMutation<void, ActionError, string>({
    mutationKey: ["pending-income", "reject"],
    mutationFn: async (id) => unwrap(await rejectPendingIncome(id)),
  });
}
