"use client";

import { KeyRound } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  API_KEY_EXPIRIES,
  apiKeyExpirySchema,
  apiKeyNameSchema,
  DEFAULT_API_KEY_EXPIRY,
} from "@/lib/api-keys";
import { useCreateApiKey } from "@/mutations/api-keys";
import { CopyButton } from "./copy-button";

const expiryLabel = (value: string | null) =>
  API_KEY_EXPIRIES.find((option) => option.value === value)?.label ?? null;

/**
 * Names and creates a personal API key that expires when the user chooses (90
 * days unless they pick otherwise), then shows it once: only its hash is kept,
 * so it can't be shown again.
 */
export function CreateKeyDialog() {
  const mutation = useCreateApiKey();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setKey(null);
    setError(null);
    mutation.reset();
  };

  // Every way of closing forgets the key, so reopening never shows it again.
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) reset();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "");
    const parsed = apiKeyNameSchema.safeParse({ name });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Name the key");
      return;
    }
    const expiry = apiKeyExpirySchema.safeParse(
      form.get("expiresIn") ?? DEFAULT_API_KEY_EXPIRY,
    );
    if (!expiry.success) {
      setError(expiry.error.issues[0]?.message ?? "Pick when the key expires");
      return;
    }
    setError(null);
    mutation.mutate(
      { name, expiresIn: expiry.data },
      {
        onSuccess: (created) => setKey(created),
        onError: (failure) => setError(failure.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            <KeyRound /> Create API key
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {key ? "Copy your key now" : "Create an API key"}
          </DialogTitle>
          <DialogDescription>
            {key
              ? "This is the only time it's shown. Paste it into your AI app with the connector URL. Anyone with it can add expenses for review and change your spending, so keep it private."
              : "For AI apps that can't sign in with your Budget account. You can revoke it any time."}
          </DialogDescription>
        </DialogHeader>
        {key ? (
          <div className="grid gap-4">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-2 py-1.5 text-xs">
                {key}
              </code>
              <CopyButton value={key} label="Copy key" />
            </div>
            <DialogFooter>
              <Button onClick={() => changeOpen(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="grid gap-4">
            <Field label="Name" htmlFor="api-key-name" hint="e.g. Muse">
              <Input id="api-key-name" name="name" autoFocus required />
            </Field>
            <Field
              label="Expires after"
              htmlFor="api-key-expiry"
              hint="Apps using it stop working then. Make a new key when it does."
            >
              <Select name="expiresIn" defaultValue={DEFAULT_API_KEY_EXPIRY}>
                <SelectTrigger id="api-key-expiry" className="w-full">
                  <SelectValue>{expiryLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {API_KEY_EXPIRIES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {error ? (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending}>
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
