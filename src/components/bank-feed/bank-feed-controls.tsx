"use client";

import { Landmark, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/forms/confirm-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LinkedBankAccount } from "@/lib/bank-feed";
import {
  useChooseBankAccount,
  useDisconnectBank,
  useLinkBank,
  useSyncBanks,
} from "@/mutations/bank-feed";

const PLAID_PRIVACY = "https://plaid.com/legal/#end-user-privacy-policy";

/** Says who handles the sign-in, asks for consent, then opens Plaid. */
export function LinkBankButton({ label = "Link a bank" }: { label?: string }) {
  const link = useLinkBank();
  const start = () =>
    link.mutate(undefined, {
      onSuccess: (linked) => {
        if (linked) toast.success("Bank linked. Importing your transactions.");
      },
      onError: (error) => toast.error(error.message),
    });
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button disabled={link.isPending}>
            <Landmark /> {link.isPending ? "Linking…" : label}
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link a bank</DialogTitle>
          <DialogDescription>
            You sign in to your bank in a window from Plaid, the service that
            connects Budget to it. Budget never sees your bank password and can
            only read: it can’t move money.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid list-disc gap-1.5 pl-5 text-muted-foreground text-sm">
          <li>
            Charges go straight into your expenses, and pay into your take-home,
            as far back as your bank shares, up to two years. Deposits wait on
            Review.
          </li>
          <li>
            Pick every account you use there, cards included, so card payments
            count as transfers and not as spending.
          </li>
          <li>
            By continuing you agree that Plaid handles your bank data under its{" "}
            <a
              href={PLAID_PRIVACY}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4"
            >
              privacy policy
            </a>
            . You can disconnect at any time.
          </li>
        </ul>
        <DialogFooter>
          {/* Closes first: this dialog would trap the focus Plaid's window needs. */}
          <DialogClose
            render={<Button onClick={start}>Agree and continue</Button>}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens Plaid's window for a bank that's already linked. */
export function ReconnectButton({
  id,
  forStatements = false,
}: {
  id: string;
  /** To allow its card statements, rather than to sign in again. */
  forStatements?: boolean;
}) {
  const link = useLinkBank(id);
  return (
    <Button
      size="sm"
      variant={forStatements ? "outline" : "default"}
      disabled={link.isPending}
      onClick={() =>
        link.mutate(undefined, {
          onSuccess: (done) => {
            if (!done) return;
            toast.success(
              forStatements
                ? "Done. Getting your card statements."
                : "Signed in again. Catching up.",
            );
          },
          onError: (error) => toast.error(error.message),
        })
      }
    >
      {link.isPending
        ? "Opening…"
        : forStatements
          ? "Get card statements"
          : "Sign in again"}
    </Button>
  );
}

export function SyncNowButton({ syncing }: { syncing: boolean }) {
  const sync = useSyncBanks();
  const busy = syncing || sync.isPending;
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={() =>
        sync.mutate(undefined, {
          onSuccess: () => toast.success("Catching up with your banks"),
          onError: (error) => toast.error(error.message),
        })
      }
    >
      <RefreshCw className={busy ? "animate-spin" : undefined} />
      {busy ? "Catching up…" : "Catch up"}
    </Button>
  );
}

export function DisconnectButton({ id, name }: { id: string; name: string }) {
  const disconnect = useDisconnectBank();
  return (
    <ConfirmAction
      trigger={
        <Button variant="ghost" size="sm">
          Disconnect
        </Button>
      }
      title={`Disconnect ${name}?`}
      description="Budget stops reading this bank. Everything already imported stays."
      confirmLabel="Disconnect"
      successMessage={`${name} disconnected`}
      mutation={disconnect}
      variables={id}
    />
  );
}

/** Picks the Budget account a bank account's transactions go to. */
export function BankAccountPicker({
  bank,
  accounts,
}: {
  bank: LinkedBankAccount;
  accounts: { id: string; name: string }[];
}) {
  const choose = useChooseBankAccount();
  const label = (value: string | null) =>
    value === "ignore"
      ? "Don’t import"
      : value === "new"
        ? "Add as a new account"
        : (accounts.find((a) => a.id === value)?.name ?? null);
  return (
    <Select
      value={bank.ignored ? "ignore" : bank.accountId}
      disabled={choose.isPending}
      onValueChange={(target) => {
        if (!target) return;
        choose.mutate(
          { id: bank.id, target },
          {
            onSuccess: () =>
              toast.success(
                target === "ignore"
                  ? `${bank.name} won’t be imported`
                  : `Importing ${bank.name}`,
              ),
            onError: (error) => toast.error(error.message),
          },
        );
      }}
    >
      <SelectTrigger
        className="w-full sm:w-56"
        aria-label={`Budget account for ${bank.name}`}
      >
        <SelectValue placeholder="Choose an account">{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {accounts.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
        {bank.accountId ? null : (
          <SelectItem value="new">Add as a new account</SelectItem>
        )}
        <SelectItem value="ignore">Don’t import</SelectItem>
      </SelectContent>
    </Select>
  );
}

const REFRESH_MS = 4000;
const SLOW_REFRESH_MS = 30_000;

/**
 * Refreshes the page's data while a sync runs, so entries appear as they land.
 * `slowly` while only waiting for the bank's older history.
 */
export function RefreshData({ slowly }: { slowly: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(
      () => router.refresh(),
      slowly ? SLOW_REFRESH_MS : REFRESH_MS,
    );
    return () => clearInterval(timer);
  }, [router, slowly]);
  return null;
}
