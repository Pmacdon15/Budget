"use client";

import { useMutation } from "@tanstack/react-query";
import { dismissTakeHomeNudge } from "@/actions/nudges";
import { type ActionError, unwrap } from "@/mutations/action-error";

export function useDismissTakeHomeNudge() {
  return useMutation<void, ActionError, string>({
    mutationKey: ["nudges", "dismiss-take-home"],
    mutationFn: async (month) => unwrap(await dismissTakeHomeNudge(month)),
  });
}
