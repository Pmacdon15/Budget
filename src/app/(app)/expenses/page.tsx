import { Plus, Receipt } from "lucide-react";
import { Suspense } from "react";
import { CategoryBudgetsCard } from "@/components/budgets/category-budgets-card";
import { CategoryBreakdownCard } from "@/components/charts/category-breakdown-card";
import { Delta } from "@/components/delta";
import { EmptyState } from "@/components/empty-state";
import { FindSubscriptionsDialog } from "@/components/expense-bills/find-subscriptions-dialog";
import { ExpenseRow } from "@/components/expense-row";
import { ExpenseSearchForm } from "@/components/expense-search/expense-search-form";
import {
  BillMatchesSummary,
  ExpenseSearchSummary,
  NoMatchesRow,
} from "@/components/expense-search/search-results";
import { ExportDialog } from "@/components/export-dialog";
import { FixedItemActions } from "@/components/fixed-item-actions";
import { ExpenseDialog } from "@/components/forms/expense-dialog";
import { PageHeader } from "@/components/page-header";
import { ScanReceiptButton } from "@/components/scan-receipt-button";
import {
  ActionsSkeleton,
  SplitCardsSkeleton,
  TextSkeleton,
} from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SEARCH_RESULT_LIMIT, searchExpenses } from "@/dal/expense-search";
import { getMonthOverview } from "@/dal/overview";
import { billShares } from "@/lib/budget";
import { categoryColor, categoryLabel } from "@/lib/categories";
import { MAX_PAST_MONTHS } from "@/lib/category-comparison";
import { formatMoney } from "@/lib/money";
import { monthLabel } from "@/lib/month";
import {
  type BreakdownView,
  billsMatching,
  breakdownViewFrom,
  compareFrom,
} from "@/lib/schemas/category-filter";
import {
  type ExpenseSearch,
  expenseSearchFrom,
  isSearching,
} from "@/lib/schemas/expense-search";
import { monthFrom, type SearchParams } from "@/lib/search-params";
import { existingBill } from "@/lib/subscription-candidates";
import type { FixedItem } from "@/lib/types";

export const metadata = { title: "Spending" };

/** This month, plus the earlier ones the category chart can compare with. */
const HISTORY_MONTHS = MAX_PAST_MONTHS + 1;

/*
 * Not async: the heading is in the static shell. The month name, the buttons
 * that need the month, and the list each wait in their own `<Suspense>` hole.
 */
export default function ExpensesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const month = monthFrom(searchParams);
  const search = expenseSearchFrom(searchParams);
  const view = breakdownViewFrom(searchParams, "spending");
  const compare = compareFrom(searchParams);

  return (
    <>
      <PageHeader
        title="Spending"
        description={
          <>
            One-off expenses in{" "}
            <Suspense fallback={<TextSkeleton className="w-24" />}>
              {month.then((m) => monthLabel(m))}
            </Suspense>{" "}
            — everything that isn't a fixed bill.
          </>
        }
      >
        <Suspense fallback={<ActionsSkeleton count={4} />}>
          {month.then((m) => (
            <>
              <ExportDialog month={m} />
              <FindSubscriptionsDialog month={m} />
              <ScanReceiptButton month={m} />
              <ExpenseDialog
                month={m}
                trigger={
                  <Button>
                    <Plus /> Add expense
                  </Button>
                }
              />
            </>
          ))}
        </Suspense>
      </PageHeader>

      <Suspense fallback={<ExpenseSearchForm disabled className="mb-4" />}>
        {search.then((s) => (
          <ExpenseSearchForm search={s} className="mb-4" />
        ))}
      </Suspense>

      <Suspense fallback={<SplitCardsSkeleton />}>
        <Expenses month={month} search={search} view={view} compare={compare} />
      </Suspense>

      {/* historyMonths matches the list above, so both share one overview read. */}
      <CategoryBudgetsCard
        month={month}
        historyMonths={HISTORY_MONTHS}
        className="mt-4"
      />
    </>
  );
}

async function Expenses({
  month: monthPromise,
  search: searchPromise,
  view: viewPromise,
  compare: comparePromise,
}: {
  month: Promise<string>;
  search: Promise<ExpenseSearch>;
  view: Promise<BreakdownView>;
  compare: Promise<number>;
}) {
  const [month, search, view, compare] = await Promise.all([
    monthPromise,
    searchPromise,
    viewPromise,
    comparePromise,
  ]);
  const searching = isSearching(search);
  // The list follows the chart's view. Bills belong to one month, so a search
  // across all months is about expenses only.
  const listView = search.allMonths ? "spending" : view;
  const billsOnly = listView === "fixed";
  const [
    {
      expenses,
      current,
      previous,
      fixedItems,
      categories,
      pastCategories,
      income,
    },
    matches,
  ] = await Promise.all([
    getMonthOverview(month, HISTORY_MONTHS),
    searching && !billsOnly ? searchExpenses(month, search) : null,
  ]);
  const shown = billsOnly ? [] : (matches ?? expenses);
  // Bills count only the user's part of a split, as in the chart.
  const { bills: splits } = billShares(month, fixedItems, income);
  const bills = billsMatching(fixedItems, search, listView).map((item) => ({
    item,
    cents: splits.get(item.id)?.netCents ?? item.amountCents,
  }));
  const chart = (
    <CategoryBreakdownCard
      categories={categories}
      past={pastCategories}
      compare={compare}
      view={view}
      category={search.category}
      className="lg:col-span-2"
    />
  );

  return (
    <>
      {expenses.length === 0 && !searching && view === "spending" ? (
        <div className="grid gap-4">
          <EmptyState
            icon={Receipt}
            title={`No spending logged for ${monthLabel(month)}`}
            description="Groceries, gas, dinners out — scan a receipt or add them as you go and they'll show up in your report."
          >
            <ScanReceiptButton month={month} />
            <ExpenseDialog
              month={month}
              trigger={<Button>Add an expense</Button>}
            />
          </EmptyState>
          {/* Keeps the way to the bills when only they have something. */}
          {categories.length > 0 ? chart : null}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>
                {listView === "fixed"
                  ? `${formatMoney(current.fixedCents)} in fixed bills`
                  : listView === "both"
                    ? `${formatMoney(current.spentCents)} spent and billed`
                    : `${formatMoney(current.variableCents)} spent`}
              </CardTitle>
              <CardDescription>
                {billsOnly ? null : matches ? (
                  <ExpenseSearchSummary
                    matches={matches}
                    month={month}
                    search={search}
                    limit={SEARCH_RESULT_LIMIT}
                  />
                ) : (
                  <>
                    {expenses.length}{" "}
                    {expenses.length === 1 ? "expense" : "expenses"} ·{" "}
                    <Delta
                      current={current.variableCents}
                      previous={previous.variableCents}
                      goodWhen="down"
                    />
                  </>
                )}
                {listView === "both" ? <br /> : null}
                {listView === "spending" ? null : (
                  <BillMatchesSummary
                    count={bills.length}
                    cents={bills.reduce((sum, b) => sum + b.cents, 0)}
                    month={month}
                  />
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 sm:px-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Expense</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      Category
                    </TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.length === 0 && bills.length === 0 ? (
                    <NoMatchesRow colSpan={4} />
                  ) : null}
                  {bills.map(({ item, cents }) => (
                    <BillRow
                      key={item.id}
                      item={item}
                      cents={cents}
                      month={month}
                    />
                  ))}
                  {shown.map((expense) => (
                    <ExpenseRow
                      key={expense.id}
                      expense={expense}
                      billMatch={existingBill(fixedItems, expense)}
                    />
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          {chart}
        </div>
      )}
    </>
  );
}

/** A fixed bill listed among the expenses. */
function BillRow({
  item,
  cents,
  month,
}: {
  item: FixedItem;
  cents: number;
  month: string;
}) {
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: categoryColor(item.category) }}
          />
          <span className="font-medium">{item.name}</span>
          <Badge variant="outline">Fixed bill</Badge>
        </div>
        <div className="mt-0.5 text-muted-foreground text-xs tabular-nums">
          {item.dueDay ? `Due day ${item.dueDay}` : "Every month"}
          <span className="sm:hidden"> · {categoryLabel(item.category)}</span>
        </div>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <Badge variant="outline">{categoryLabel(item.category)}</Badge>
      </TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        {formatMoney(cents)}
        {cents !== item.amountCents ? (
          <div className="font-normal text-muted-foreground text-xs">
            of {formatMoney(item.amountCents)}
          </div>
        ) : null}
      </TableCell>
      <TableCell>
        <FixedItemActions item={item} month={month} />
      </TableCell>
    </TableRow>
  );
}
