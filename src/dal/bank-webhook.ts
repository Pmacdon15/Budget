import "server-only";
import { revalidateTag } from "next/cache";
import { endConnection } from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { selectLiveConnections, setConnectionStatus } from "@/db/bank-feed";
import { userDataTag } from "@/db/cache-tags";
import { plaidEnvironment } from "@/lib/plaid/client";

/** What to do about a webhook the route has verified. */

const BUSY_RETRIES = 6;
const BUSY_WAIT_MS = 15_000;

export async function handleWebhook(
  event: {
    itemId: string;
    type: string;
    code: string;
    errorCode: string | null;
  },
  wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const [connection] = await selectLiveConnections(plaidEnvironment(), {
    itemId: event.itemId,
  });
  if (!connection) return;

  if (event.type === "TRANSACTIONS") {
    if (event.code !== "SYNC_UPDATES_AVAILABLE") return;
  } else if (event.type === "LIABILITIES") {
    if (event.code !== "DEFAULT_UPDATE") return;
  } else if (event.type === "ITEM") {
    switch (event.code) {
      case "USER_PERMISSION_REVOKED":
      case "USER_ACCOUNT_REVOKED":
        await endConnection(connection);
        revalidateTag(userDataTag(connection.userId), { expire: 0 });
        return;
      case "ERROR":
      case "PENDING_DISCONNECT":
      case "PENDING_EXPIRATION":
        await setConnectionStatus(
          connection.id,
          event.code === "ERROR" && event.errorCode !== "ITEM_LOGIN_REQUIRED"
            ? "error"
            : "login_required",
          event.errorCode ?? event.code,
        );
        return;
      case "LOGIN_REPAIRED":
        break;
      default:
        return;
    }
  } else {
    return;
  }

  // A sync already running may have read the bank before this news.
  for (let i = 0; i <= BUSY_RETRIES; i++) {
    if ((await syncBanks(connection.userId)) !== "busy") return;
    await wait(BUSY_WAIT_MS);
  }
}
