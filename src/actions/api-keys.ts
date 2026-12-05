"use server";

import { runAction } from "@/actions/run-action";
import * as dal from "@/dal/api-keys";
import {
  type CreateApiKeyFormValues,
  createApiKeySchema,
} from "@/lib/api-keys";
import { idSchema } from "@/lib/schemas";
import type { ActionResult } from "@/lib/types";

/** On success, the new key: shown once, since only its hash is kept. */
export type CreatedKeyResult =
  | { ok: true; key: string }
  | Exclude<ActionResult, { ok: true }>;

export async function createApiKey(
  values: CreateApiKeyFormValues,
): Promise<CreatedKeyResult> {
  let key = "";
  const result = await runAction(async () => {
    const { name, expiresIn } = createApiKeySchema.parse(values);
    key = await dal.createApiKey(name, expiresIn);
  });
  return result.ok ? { ok: true, key } : result;
}

export async function revokeApiKey(id: string) {
  return runAction(async () => {
    await dal.revokeKey(idSchema.parse(id));
  });
}
