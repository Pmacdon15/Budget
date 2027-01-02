"use client";

import { FileUp, Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { refreshAfterReceiptUpload } from "@/actions/expenses";
import { ReadingNotInPlan } from "@/components/reading-not-in-plan";
import {
  prepareUpload,
  uploadPayStub,
} from "@/components/receipt-upload-dialog";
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
import { Label } from "@/components/ui/label";
import { centsToInput, formatMoney } from "@/lib/money";
import { receiptKindLabel } from "@/lib/receipt-files";
import type { IncomeUploadResponse } from "@/lib/receipt-upload";
import { useSaveIncome } from "@/mutations/income";

/** The take-home entry a pay stub is for. */
export type PayStubEntry = {
  id: string;
  month: string;
  label: string;
  amountCents: number;
  receivedOn: string | null;
};

/**
 * "Add pay stub" for one take-home entry (a repeating paycheque or any other
 * pay): uploads the pay stub, invoice or any other file as its receipt,
 * replacing the one it had, then shows the net pay read off it. The amount
 * only changes when the user confirms it.
 */
export function PayStubUploadDialog({
  entry,
  hasReceipt = false,
  trigger,
}: {
  entry: PayStubEntry;
  hasReceipt?: boolean;
  trigger: React.ReactElement;
}) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IncomeUploadResponse | null>(null);
  const save = useSaveIncome(entry.id);

  const reset = () => {
    setFile(null);
    setError(null);
    setResult(null);
    save.reset();
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) reset();
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { blob, name } = await prepareUpload(file);
      setResult(await uploadPayStub(entry.id, blob, name));
      // Shows the new receipt link: a server action revalidates the page.
      await refreshAfterReceiptUpload();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "That file couldn't be uploaded.",
      );
    } finally {
      setUploading(false);
    }
  };

  const applyAmount = (cents: number) =>
    save.mutate(
      {
        month: entry.month,
        label: entry.label,
        amount: centsToInput(cents),
        receivedOn: entry.receivedOn ?? "",
      },
      {
        onSuccess: () => {
          toast.success("Take-home updated");
          onOpenChange(false);
        },
      },
    );

  const total = result?.reading.fields.totalCents;
  const foreign =
    result?.reading.fields.currency !== undefined &&
    result.reading.fields.currency !== "CAD";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={trigger} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {hasReceipt ? "Replace pay stub" : "Add pay stub"}
          </DialogTitle>
          <DialogDescription>
            {`Upload the pay stub or invoice for “${entry.label}”: a PDF, a photo, the email, or any other file, up to 3MB.${hasReceipt ? " It replaces the one this take-home has." : ""}`}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="grid gap-3 text-sm" data-testid="pay-stub-result">
            <p>Saved as the {receiptKindLabel(result.kind)}.</p>
            {result.reading.limited ? (
              <p className="text-muted-foreground">
                {result.reading.limited} It was saved without being read.
              </p>
            ) : result.reading.unreadable ? (
              <p className="text-muted-foreground">
                This kind of file can't be read, so the amount wasn't checked.
              </p>
            ) : result.reading.notInPlan ? (
              <ReadingNotInPlan />
            ) : result.reading.unavailable ? (
              <p className="text-muted-foreground">
                Reading files is unavailable right now, so the amount wasn't
                checked.
              </p>
            ) : total === undefined || foreign ? (
              <p className="text-muted-foreground">
                No net pay could be read off it.
              </p>
            ) : total === result.income.amountCents ? (
              <p>{`It reads ${formatMoney(total)}, the same as this take-home.`}</p>
            ) : (
              <div className="grid gap-2">
                <p>
                  {`It reads ${formatMoney(total)}. This take-home is ${formatMoney(result.income.amountCents)}.`}
                </p>
                {save.error ? (
                  <p role="alert" className="text-destructive text-xs">
                    {save.error.message}
                  </p>
                ) : null}
                <Button
                  type="button"
                  disabled={save.isPending}
                  onClick={() => applyAmount(total)}
                >
                  {save.isPending ? <Loader2 className="animate-spin" /> : null}
                  {`Use ${formatMoney(total)} as the take-home`}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor={inputId}>File</Label>
            <Input
              id={inputId}
              type="file"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setError(null);
              }}
            />
            {error ? (
              <p role="alert" className="text-destructive text-xs">
                {error}
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!file || uploading}
              onClick={upload}
            >
              {uploading ? <Loader2 className="animate-spin" /> : <FileUp />}
              {uploading ? "Uploading…" : "Upload"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
