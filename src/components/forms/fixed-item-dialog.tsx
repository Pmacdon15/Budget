"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { centsToInput } from "@/lib/money";
import { monthLabel } from "@/lib/month";
import { fixedItemSchema } from "@/lib/schemas";
import type { FixedItem } from "@/lib/types";
import { useSaveFixedItem } from "@/mutations/fixed-items";
import { CategorySelect, Field, MoneyInput } from "./fields";
import { FieldError, FormDialog } from "./form-dialog";

export function FixedItemDialog({
  month,
  item,
  trigger,
}: {
  month: string;
  item?: FixedItem;
  trigger: React.ReactElement;
}) {
  const editing = Boolean(item);
  const mutation = useSaveFixedItem(item?.id);
  const [isSplit, setIsSplit] = useState(item?.isSplit ?? false);

  return (
    <FormDialog
      trigger={trigger}
      title={editing ? "Edit fixed bill" : "Add a fixed bill"}
      description={
        editing
          ? `Changes apply from ${monthLabel(month)} onward. Earlier months keep their old amount.`
          : `Repeats every month starting ${monthLabel(month)}.`
      }
      submitLabel={editing ? "Save changes" : "Add bill"}
      successMessage={editing ? "Bill updated" : "Bill added"}
      schema={fixedItemSchema}
      mutation={mutation}
    >
      <input type="hidden" name="month" value={month} />
      <FieldError name="month" />
      <Field label="Name" htmlFor="fixed-name">
        <Input
          id="fixed-name"
          name="name"
          placeholder="Rent, phone, car insurance…"
          defaultValue={item?.name}
          required
          autoFocus
        />
        <FieldError name="name" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount / month" htmlFor="fixed-amount">
          <MoneyInput
            id="fixed-amount"
            name="amount"
            defaultValue={item ? centsToInput(item.amountCents) : undefined}
          />
          <FieldError name="amount" />
        </Field>
        <Field label="Due day" htmlFor="fixed-due" hint="Optional">
          <Input
            id="fixed-due"
            name="dueDay"
            type="number"
            min={1}
            max={31}
            placeholder="1–31"
            defaultValue={item?.dueDay ?? undefined}
          />
          <FieldError name="dueDay" />
        </Field>
      </div>
      <Field label="Category" htmlFor="fixed-category">
        <CategorySelect
          id="fixed-category"
          defaultValue={item?.category ?? "Housing"}
        />
        <FieldError name="category" />
      </Field>
      {/* Unchecked boxes aren't submitted, so "off" goes first and a tick wins. */}
      <input type="hidden" name="isEstimate" value="off" />
      <label className="flex cursor-pointer items-center gap-2 font-medium text-sm">
        <input
          type="checkbox"
          name="isEstimate"
          className="size-4 accent-primary"
          defaultChecked={item?.isEstimate ?? false}
        />
        The amount is an estimate
      </label>
      <input type="hidden" name="isSplit" value="off" />
      <label className="flex cursor-pointer items-center gap-2 font-medium text-sm">
        <input
          type="checkbox"
          name="isSplit"
          className="size-4 accent-primary"
          checked={isSplit}
          onChange={(e) => setIsSplit(e.target.checked)}
        />
        I split this bill with someone
      </label>
      {isSplit ? (
        <Field
          label="Split with"
          htmlFor="fixed-split-with"
          hint="Optional. Who sends you their share, as their e-Transfers name them. Their payments can then be marked as this bill's split on the Review page, so they lower the bill instead of counting as take-home."
        >
          <Input
            id="fixed-split-with"
            name="splitWith"
            placeholder="Roommate's name"
            defaultValue={item?.splitWith ?? ""}
          />
          <FieldError name="splitWith" />
        </Field>
      ) : null}
      {isSplit ? (
        <Field
          label="Their share / month"
          htmlFor="fixed-split-amount"
          hint="Optional. What they pay you each month. The bill then counts only your part, even before their e-Transfer arrives."
        >
          <MoneyInput
            id="fixed-split-amount"
            name="splitAmount"
            optional
            defaultValue={
              item?.splitAmountCents != null
                ? centsToInput(item.splitAmountCents)
                : undefined
            }
          />
          <FieldError name="splitAmount" />
        </Field>
      ) : null}
      <Field
        label="Shows up as"
        htmlFor="fixed-keywords"
        hint="Optional. Names this bill's charges use, separated by commas, so your AI assistant can match them, e.g. Google Play, Google One."
      >
        <Input
          id="fixed-keywords"
          name="matchKeywords"
          placeholder="Merchant names"
          defaultValue={item?.matchKeywords?.join(", ") ?? ""}
        />
        <FieldError name="matchKeywords" />
      </Field>
    </FormDialog>
  );
}
