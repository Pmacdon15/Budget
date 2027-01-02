"use server";

import { after } from "next/server";
import { z } from "zod";
import { runAction } from "@/actions/run-action";
import * as dal from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { type BankTarget, bankTargetSchema } from "@/lib/bank-feed";
import { idSchema } from "@/lib/schemas";
import type { ActionResult } from "@/lib/types";

/*
 * Linking and syncing banks. A sync can take a minute or more the first time,
 * so it runs after the answer is sent and the card refreshes until it's done.
 */

const syncAfter = (userId: string) => after(() => syncBanks(userId));

/** A token that opens Plaid's window: for a new bank, or to sign in to `id` again. */
export async function startBankLink(
  id: string | null,
): Promise<ActionResult & { linkToken?: string }> {
  let linkToken: string | undefined;
  const result = await runAction(async () => {
    linkToken = await dal.startLink(id === null ? null : idSchema.parse(id));
  });
  return result.ok ? { ...result, linkToken } : result;
}

/** The user finished signing in to a new bank. */
export async function finishBankLink(publicToken: string) {
  return runAction(async () => {
    syncAfter(
      await dal.finishLink(z.string().min(1).max(200).parse(publicToken)),
    );
  });
}

/** The user signed in again to a bank that had stopped working. */
export async function finishBankReconnect(id: string) {
  return runAction(async () => {
    syncAfter(await dal.finishReconnect(idSchema.parse(id)));
  });
}

export async function syncBanksNow() {
  return runAction(async () => {
    syncAfter(await dal.startSync());
  });
}

export async function chooseBankAccount(id: string, target: BankTarget) {
  return runAction(async () => {
    syncAfter(
      await dal.chooseBankTarget(
        idSchema.parse(id),
        bankTargetSchema.parse(target),
      ),
    );
  });
}

export async function disconnectBank(id: string) {
  return runAction(async () => {
    await dal.disconnectBank(idSchema.parse(id));
  });
}
