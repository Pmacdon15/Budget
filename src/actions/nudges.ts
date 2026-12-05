"use server";

import { runAction } from "@/actions/run-action";
import * as dal from "@/dal/nudges";
import { monthSchema } from "@/lib/schemas";

export async function dismissTakeHomeNudge(month: string) {
  return runAction(async () => {
    await dal.dismissTakeHomeNudge(monthSchema.parse(month));
  });
}
