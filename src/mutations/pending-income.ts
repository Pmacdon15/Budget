"use client";

import { useMutation } from "@tanstack/react-query";
import {
  approvePendingIncome,
  rejectPendingIncome,
} from "@/actions/pending-income";
import { type ActionError, unwrap } from "@/mutations/action-error";

/** The item's id, or the id and the split bill it is a share of. */
export type ApproveIncomeVariables =
  | string
  | { id: string; splitBillId: string };

export function useApprovePendingIncome() {
  return useMutation<void, ActionError, ApproveIncomeVariables>({
    mutationKey: ["pending-income", "approve"],
    mutationFn: async (variables) =>
      unwrap(
        typeof variables === "string"
          ? await approvePendingIncome(variables)
          : await approvePendingIncome(variables.id, variables.splitBillId),
      ),
  });
}

export function useRejectPendingIncome() {
  return useMutation<void, ActionError, string>({
    mutationKey: ["pending-income", "reject"],
    mutationFn: async (id) => unwrap(await rejectPendingIncome(id)),
  });
}
