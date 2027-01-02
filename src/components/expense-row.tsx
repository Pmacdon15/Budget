import type { ComponentProps } from "react";
import { BankRecordButton } from "@/components/bank-record";
import { ExpenseActions } from "@/components/expense-actions";
import { ReceiptLinks, receiptFileHref } from "@/components/receipt-links";
import { Badge } from "@/components/ui/badge";
import { TableCell, TableRow } from "@/components/ui/table";
import { expenseCost } from "@/lib/budget";
import { categoryColor, categoryLabel } from "@/lib/categories";
import { CASH_LABEL, isCash } from "@/lib/expense-accounts";
import { formatMoney } from "@/lib/money";
import type { ReceiptKind } from "@/lib/receipt-files";
import type { Expense } from "@/lib/types";

/**
 * One expense in the list on Spending, or among the bills on Fixed bills,
 * where `billColumns` leaves that table's Due and Paid columns empty.
 */
export function ExpenseRow({
  expense,
  billMatch,
  billColumns = false,
}: {
  expense: Expense;
  billMatch: ComponentProps<typeof ExpenseActions>["billMatch"];
  billColumns?: boolean;
}) {
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{
              backgroundColor: categoryColor(expense.category),
            }}
          />
          <span className="font-medium">{expense.description}</span>
          {expense.unpaid ? (
            <Badge variant="outline">Not paid yet</Badge>
          ) : null}
          {isCash(expense.accountId) ? (
            <Badge variant="outline">{CASH_LABEL}</Badge>
          ) : null}
          {expense.fromBank ? <Badge variant="outline">Bank</Badge> : null}
          {expense.receiptId ? (
            <ReceiptLinks
              href={receiptFileHref(expense.receiptId, receiptKindOf(expense))}
              photoHref={`/api/receipts/${expense.receiptId}/image`}
              kind={receiptKindOf(expense)}
              label={expense.description}
            />
          ) : expense.bankRecord ? (
            <BankRecordButton
              record={expense.bankRecord}
              label={expense.description}
            />
          ) : null}
        </div>
        <div className="mt-0.5 text-muted-foreground text-xs tabular-nums">
          {expense.spentOn}
          <span className="sm:hidden">
            {" "}
            · {categoryLabel(expense.category)}
          </span>
        </div>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <Badge variant="outline">{categoryLabel(expense.category)}</Badge>
      </TableCell>
      {billColumns ? <TableCell className="hidden sm:table-cell" /> : null}
      <TableCell className="text-right font-medium tabular-nums">
        {formatMoney(expenseCost(expense))}
        {expense.sharedCents ? (
          <div className="font-normal text-muted-foreground text-xs">
            of {formatMoney(expense.amountCents)} · split −
            {formatMoney(expense.sharedCents)}
          </div>
        ) : null}
      </TableCell>
      {billColumns ? <TableCell /> : null}
      <TableCell>
        <ExpenseActions expense={expense} billMatch={billMatch} />
      </TableCell>
    </TableRow>
  );
}

/** What an expense's receipt shows, for its links. */
function receiptKindOf(expense: {
  receiptKind?: ReceiptKind | null;
  receiptHasPhoto?: boolean;
}): ReceiptKind {
  return (
    expense.receiptKind ??
    (expense.receiptHasPhoto === false ? "details" : "photo")
  );
}
