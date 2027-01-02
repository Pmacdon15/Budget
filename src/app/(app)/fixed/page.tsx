import { CalendarRange, Plus } from "lucide-react";
import { Suspense } from "react";
import { BillPaidToggle } from "@/components/bills/bill-paid-toggle";
import { BillsPaidSummary } from "@/components/bills/bills-paid-summary";
import { CategoryBreakdownCard } from "@/components/charts/category-breakdown-card";
import { ClearCategoryButton } from "@/components/charts/clear-category-button";
import { EmptyState } from "@/components/empty-state";
import { ExpenseRow } from "@/components/expense-row";
import { FixedItemActions } from "@/components/fixed-item-actions";
import { FixedItemDialog } from "@/components/forms/fixed-item-dialog";
import { PageHeader } from "@/components/page-header";
import { ReceiptLinks, receiptFileHref } from "@/components/receipt-links";
import {
  ActionsSkeleton,
  SplitCardsSkeleton,
  TextSkeleton,
} from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getPaidBillIds } from "@/dal/bill-payments";
import { getMonthOverview } from "@/dal/overview";
import {
  type BillReceipt as BillReceiptRow,
  getBillReceipts,
} from "@/dal/receipt-files";
import { summarizeBillsPaid } from "@/lib/bill-payments";
import { type BillShare, billShares, expenseCost } from "@/lib/budget";
import { categoryColor, categoryLabel } from "@/lib/categories";
import { MAX_PAST_MONTHS } from "@/lib/category-comparison";
import { formatMoney } from "@/lib/money";
import { monthLabel } from "@/lib/month";
import {
  type BreakdownView,
  breakdownViewFrom,
  categoryFrom,
  compareFrom,
} from "@/lib/schemas/category-filter";
import { monthFrom, type SearchParams } from "@/lib/search-params";
import { existingBill } from "@/lib/subscription-candidates";
import type { FixedItem } from "@/lib/types";

export const metadata = { title: "Fixed bills" };

/*
 * Not async: the heading is in the static shell. The month name, the add
 * button and the list each wait in their own `<Suspense>` hole.
 */
export default function FixedPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const month = monthFrom(searchParams);
  const category = categoryFrom(searchParams);
  const view = breakdownViewFrom(searchParams, "fixed");
  const compare = compareFrom(searchParams);

  return (
    <>
      <PageHeader
        title="Fixed bills"
        description={
          <>
            Bills that repeat every month. Showing what's active in{" "}
            <Suspense fallback={<TextSkeleton className="w-24" />}>
              {month.then((m) => monthLabel(m))}
            </Suspense>
            .
          </>
        }
      >
        <Suspense fallback={<ActionsSkeleton count={1} />}>
          {month.then((m) => (
            <FixedItemDialog
              month={m}
              trigger={
                <Button>
                  <Plus /> Add bill
                </Button>
              }
            />
          ))}
        </Suspense>
      </PageHeader>

      <Suspense fallback={<SplitCardsSkeleton />}>
        <FixedBills
          month={month}
          category={category}
          view={view}
          compare={compare}
        />
      </Suspense>
    </>
  );
}

async function FixedBills({
  month: monthPromise,
  category: categoryPromise,
  view: viewPromise,
  compare: comparePromise,
}: {
  month: Promise<string>;
  category: Promise<string | null>;
  view: Promise<BreakdownView>;
  compare: Promise<number>;
}) {
  const [month, category, view, compare] = await Promise.all([
    monthPromise,
    categoryPromise,
    viewPromise,
    comparePromise,
  ]);
  const [
    { fixedItems, expenses, categories, pastCategories, income },
    paidIds,
    billReceipts,
  ] = await Promise.all([
    getMonthOverview(month, MAX_PAST_MONTHS + 1),
    getPaidBillIds(month),
    getBillReceipts(month),
  ]);
  const active = fixedItems.toSorted((a, b) => b.amountCents - a.amountCents);
  // Split bills count only the user's part: what the other person pays (or
  // sent) is taken off, as in every other total.
  const { bills: splits } = billShares(month, active, income);
  const yours = (item: FixedItem) =>
    splits.get(item.id)?.netCents ?? item.amountCents;
  // The list follows the chart: its view, and the bar that was clicked.
  const inCategory = (row: { category: string }) =>
    !category || row.category === category;
  const shown = view === "spending" ? [] : active.filter(inCategory);
  const spending = view === "fixed" ? [] : expenses.filter(inCategory);
  const total =
    shown.reduce((sum, item) => sum + yours(item), 0) +
    spending.reduce((sum, expense) => sum + expenseCost(expense), 0);
  const paid = summarizeBillsPaid(shown, paidIds);

  const chart = (
    <CategoryBreakdownCard
      categories={categories}
      past={pastCategories}
      compare={compare}
      defaultView="fixed"
      view={view}
      category={category}
      className="lg:col-span-2"
    />
  );

  return (
    <>
      {active.length === 0 && view === "fixed" ? (
        <div className="grid gap-4">
          <EmptyState
            icon={CalendarRange}
            title="No fixed bills this month"
            description="Rent, phone, insurance, streaming — add anything you pay every month. It'll carry forward automatically."
          >
            <FixedItemDialog
              month={month}
              trigger={<Button>Add your first bill</Button>}
            />
          </EmptyState>
          {/* Keeps the way to the spending when only it has something. */}
          {categories.length > 0 ? chart : null}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>
                {formatMoney(total)}{" "}
                {view === "fixed"
                  ? "/ month"
                  : view === "both"
                    ? "spent and billed"
                    : "spent"}
              </CardTitle>
              <CardDescription>
                {category ? `In ${categoryLabel(category)}: ` : null}
                {view === "spending" ? null : (
                  <>
                    {shown.length} active{" "}
                    {shown.length === 1 ? "bill" : "bills"}
                  </>
                )}
                {view === "both" ? " and " : null}
                {view === "fixed" ? null : (
                  <>
                    {spending.length}{" "}
                    {spending.length === 1 ? "expense" : "expenses"}
                  </>
                )}
                .
                {view === "spending" ? null : (
                  <>
                    {" "}
                    Editing an amount applies from this month forward.
                    <br />
                    <BillsPaidSummary summary={paid} />
                  </>
                )}
              </CardDescription>
              {category ? (
                <CardAction>
                  <ClearCategoryButton />
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent className="px-0 sm:px-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Bill</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      Category
                    </TableHead>
                    <TableHead className="hidden sm:table-cell">Due</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.length + spending.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="py-10 text-center text-muted-foreground"
                      >
                        Nothing to show here in {monthLabel(month)}.
                      </TableCell>
                    </TableRow>
                  ) : null}
                  {shown.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: categoryColor(item.category),
                            }}
                          />
                          <span className="font-medium">{item.name}</span>
                          {item.isEstimate ? (
                            <Badge variant="outline">Estimate</Badge>
                          ) : null}
                          {item.isSplit ? (
                            <Badge variant="outline">
                              Split
                              {item.splitWith ? ` with ${item.splitWith}` : ""}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-muted-foreground text-xs">
                          Since {monthLabel(item.startMonth, "short")}
                          {item.endMonth
                            ? ` · until ${monthLabel(item.endMonth, "short")}`
                            : ""}
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <Badge variant="outline">
                          {categoryLabel(item.category)}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">
                        {item.dueDay ? `Day ${item.dueDay}` : "—"}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatMoney(yours(item))}
                        {item.isSplit || splits.get(item.id)?.receivedCents ? (
                          <SplitNote item={item} split={splits.get(item.id)} />
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <BillReceipt
                            receipt={billReceipts.get(item.id)}
                            name={item.name}
                          />
                          <BillPaidToggle
                            fixedItemId={item.id}
                            name={item.name}
                            month={month}
                            paid={paidIds.has(item.id)}
                          />
                        </div>
                      </TableCell>
                      <TableCell>
                        <FixedItemActions item={item} month={month} />
                      </TableCell>
                    </TableRow>
                  ))}
                  {spending.map((expense) => (
                    <ExpenseRow
                      key={expense.id}
                      expense={expense}
                      billMatch={existingBill(fixedItems, expense)}
                      billColumns
                    />
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-medium">Total</TableCell>
                    <TableCell className="hidden sm:table-cell" />
                    <TableCell className="hidden sm:table-cell" />
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatMoney(total)}
                    </TableCell>
                    <TableCell />
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
          {chart}
        </div>
      )}
    </>
  );
}

/** The receipt on a bill's payment this month, when there is one to open. */
function BillReceipt({
  receipt,
  name,
}: {
  receipt: BillReceiptRow | undefined;
  name: string;
}) {
  if (!receipt) return null;
  return (
    <ReceiptLinks
      href={receiptFileHref(receipt.receiptId, receipt.kind)}
      kind={receipt.kind}
      label={name}
    />
  );
}

/**
 * Under a split bill's amount (the user's part): the full bill, and the other
 * person's part, received or still expected.
 */
function SplitNote({ item, split }: { item: FixedItem; split?: BillShare }) {
  const who = item.splitWith ?? "Their share";
  const received = split?.receivedCents ?? 0;
  const expected = split?.expectedCents ?? null;
  let share: string;
  if (received > 0 && expected != null && received < expected) {
    share = `${who} −${formatMoney(expected)} (${formatMoney(received)} received)`;
  } else if (received > 0) {
    share = `${who} −${formatMoney(Math.min(received, item.amountCents))} received`;
  } else if (expected != null) {
    share = `${who} −${formatMoney(expected)} expected`;
  } else {
    share = `${who}: nothing received yet`;
  }
  return (
    <div className="font-normal text-muted-foreground text-xs">
      of {formatMoney(item.amountCents)} · {share}
    </div>
  );
}
