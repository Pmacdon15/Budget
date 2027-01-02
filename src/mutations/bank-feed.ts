"use client";

import { useMutation } from "@tanstack/react-query";
import {
  chooseBankAccount,
  disconnectBank,
  finishBankLink,
  finishBankReconnect,
  startBankLink,
  syncBanksNow,
} from "@/actions/bank-feed";
import type { BankTarget } from "@/lib/bank-feed";
import { openPlaidLink } from "@/lib/plaid/link";
import { ActionError, unwrap } from "@/mutations/action-error";

/**
 * Links a bank, or signs in again to connection `id`, through Plaid's window.
 * Resolves to false when the user closed it without finishing.
 */
export function useLinkBank(id: string | null = null) {
  return useMutation<boolean, ActionError, void>({
    mutationKey: ["bank-feed", "link", id],
    mutationFn: async () => {
      const started = await startBankLink(id);
      unwrap(started);
      let publicToken: string | null;
      try {
        publicToken = await openPlaidLink(started.linkToken ?? "");
      } catch (error) {
        throw new ActionError(
          error instanceof Error && error.message !== "No Plaid"
            ? error.message
            : "The bank sign-in window didn't open. Try again.",
        );
      }
      if (publicToken === null) return false;
      unwrap(
        await (id ? finishBankReconnect(id) : finishBankLink(publicToken)),
      );
      return true;
    },
  });
}

export function useSyncBanks() {
  return useMutation<void, ActionError, void>({
    mutationKey: ["bank-feed", "sync"],
    mutationFn: async () => unwrap(await syncBanksNow()),
  });
}

export function useChooseBankAccount() {
  return useMutation<void, ActionError, { id: string; target: BankTarget }>({
    mutationKey: ["bank-feed", "choose-account"],
    mutationFn: async ({ id, target }) =>
      unwrap(await chooseBankAccount(id, target)),
  });
}

export function useDisconnectBank() {
  return useMutation<void, ActionError, string>({
    mutationKey: ["bank-feed", "disconnect"],
    mutationFn: async (id) => unwrap(await disconnectBank(id)),
  });
}
