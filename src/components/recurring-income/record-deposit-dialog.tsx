"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { refreshAfterReceiptUpload } from "@/actions/expenses";
import { Field, MoneyInput } from "@/components/forms/fields";
import { FieldError, FormDialog } from "@/components/forms/form-dialog";
import {
  prepareUpload,
  uploadPayStub,
} from "@/components/receipt-upload-dialog";
import { Input } from "@/components/ui/input";
import { centsToInput, formatMoney } from "@/lib/money";
import { firstDayOf, lastDayOf, monthLabel } from "@/lib/month";
import {
  type RecurringIncome,
  recordRecurringIncomeSchema,
} from "@/lib/recurring-income";
import { useRecordRecurringIncome } from "@/mutations/recurring-income";

/**
 * Adds this month's deposit for a repeating paycheque at a different amount,
 * with its pay stub or invoice when the user has one.
 */
export function RecordDepositDialog({
  month,
  item,
  trigger,
}: {
  month: string;
  item: RecurringIncome;
  trigger: React.ReactElement;
}) {
  const payStubId = useId();
  const [payStub, setPayStub] = useState<File | null>(null);
  // The pay is saved first; a pay stub that then fails to upload doesn't
  // undo it, and can be added again from the paycheque's row.
  const mutation = useRecordRecurringIncome(
    payStub
      ? async (incomeId) => {
          try {
            const { blob, name } = await prepareUpload(payStub);
            await uploadPayStub(incomeId, blob, name);
            await refreshAfterReceiptUpload();
          } catch (cause) {
            toast.error(
              `Take-home added, but the pay stub wasn't saved${cause instanceof Error ? `: ${cause.message}` : "."} Add it from the paycheque's row.`,
            );
          }
        }
      : undefined,
  );

  return (
    <FormDialog
      trigger={trigger}
      title={`Add ${item.label}`}
      description={`What actually landed for ${monthLabel(month)}. The usual amount stays ${formatMoney(item.amountCents)} for other months.`}
      submitLabel="Add take-home"
      successMessage="Take-home added"
      schema={recordRecurringIncomeSchema}
      mutation={mutation}
      onOpenChange={(open) => {
        if (!open) setPayStub(null);
      }}
    >
      <input type="hidden" name="recurringId" value={item.id} />
      <input type="hidden" name="month" value={month} />
      <FieldError name="month" />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (net)" htmlFor="deposit-amount">
          <MoneyInput
            id="deposit-amount"
            name="amount"
            autoFocus
            defaultValue={centsToInput(item.amountCents)}
          />
          <FieldError name="amount" />
        </Field>
        <Field label="Received" htmlFor="deposit-date" hint="Optional">
          <Input
            id="deposit-date"
            name="receivedOn"
            type="date"
            min={firstDayOf(month)}
            max={lastDayOf(month)}
          />
          <FieldError name="receivedOn" />
        </Field>
      </div>
      <Field
        label="Pay stub or invoice"
        htmlFor={payStubId}
        hint="Optional. A PDF, photo or the email, up to 3MB."
      >
        <Input
          id={payStubId}
          type="file"
          onChange={(event) => setPayStub(event.target.files?.[0] ?? null)}
        />
      </Field>
    </FormDialog>
  );
}
