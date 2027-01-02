/*
 * Opens Plaid Link, Plaid's own window where the user picks their bank and
 * signs in. Their bank password goes to Plaid, never to Budget. The script
 * must come from Plaid's CDN and is only loaded when it's needed.
 */

const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

type Handler = { open: () => void; destroy: () => void };
type PlaidGlobal = {
  create: (options: {
    token: string;
    onSuccess: (publicToken: string) => void;
    onExit: (error: { display_message?: string | null } | null) => void;
  }) => Handler;
};

declare global {
  interface Window {
    Plaid?: PlaidGlobal;
  }
}

let loading: Promise<PlaidGlobal> | undefined;

function loadPlaid(): Promise<PlaidGlobal> {
  loading ??= new Promise<PlaidGlobal>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () =>
      window.Plaid ? resolve(window.Plaid) : reject(new Error("No Plaid"));
    script.onerror = () => reject(new Error("Plaid didn't load"));
    document.head.append(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** The public token once the user is done, or null when they closed the window. */
export async function openPlaidLink(token: string): Promise<string | null> {
  const plaid = await loadPlaid();
  return new Promise((resolve, reject) => {
    const handler = plaid.create({
      token,
      onSuccess: (publicToken) => {
        handler.destroy();
        resolve(publicToken);
      },
      onExit: (error) => {
        handler.destroy();
        if (error?.display_message) reject(new Error(error.display_message));
        else resolve(null);
      },
    });
    handler.open();
  });
}
