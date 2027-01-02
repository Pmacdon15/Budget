import { Inbox } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import {
  pendingReceiptFileHref,
  ReceiptLinks,
} from "@/components/receipt-links";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getAccounts, getPendingAccounts } from "@/dal/accounts";
import { getFixedItems } from "@/dal/fixed-items";
import { getPendingExpenses } from "@/dal/pending-expenses";
import {
  getPendingIncome,
  getSplitHistory,
  getWithdrawalsFor,
} from "@/dal/pending-income";
import {
  type Account,
  accountSubtitle,
  isDebtType,
  type PendingAccount,
  dateLabel as statementDate,
} from "@/lib/accounts";
import { categoryLabel } from "@/lib/categories";
import { CASH, needsAccountChoice } from "@/lib/expense-accounts";
import { formatMoney } from "@/lib/money";
import { addMonths } from "@/lib/month";
import type { PendingExpense } from "@/lib/pending-expenses";
import type { PendingIncome } from "@/lib/pending-income";
import {
  SPLIT_MONTHS_BACK,
  splitBillsIn,
  splitTargetsIn,
  suggestSplitBill,
} from "@/lib/split-bills";
import {
  suggestTransfers,
  type Withdrawal,
  withdrawalsFor,
} from "@/lib/transfer-matching";
import type { Expense, FixedItem, IncomeEntry } from "@/lib/types";
import { PendingAccountActions } from "./pending-account-actions";
import { PendingActions } from "./pending-actions";
import { PendingIncomeActions } from "./pending-income-actions";

const dateLabel = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const day = (date: string) => dateLabel.format(new Date(`${date}T00:00:00Z`));

/**
 * What AI apps submitted, waiting for approval: new accounts they proposed,
 * then income, then expenses. Waits for the URL, then reads.
 */
export async function PendingList({ month }: { month: Promise<string> }) {
  await month;
  const [items, accounts, income, existing, fixed] = await Promise.all([
    getPendingExpenses(),
    getPendingAccounts(),
    getPendingIncome(),
    getAccounts(),
    getFixedItems(),
  ]);
  // What a payment could be someone's share of.
  const incomeMonths = income.map((i) => i.receivedOn.slice(0, 7)).sort();
  const [firstMonth, lastMonth] = [incomeMonths[0], incomeMonths.at(-1)];
  const [history, withdrawals] = await Promise.all([
    firstMonth && lastMonth
      ? getSplitHistory(addMonths(firstMonth, -SPLIT_MONTHS_BACK), lastMonth)
      : { expenses: [], income: [] },
    // A transfer needs another account for the money to come from.
    existing.length > 1 ? getWithdrawalsFor(income) : [],
  ]);
  const primaryId = existing.find((a) => a.isPrimary)?.id ?? null;
  // One that already looks like pay or someone's share isn't a transfer.
  const transfers = suggestTransfers(
    income.filter((i) => !i.recurringMatch && !suggestedSplit(i, fixed)),
    withdrawals,
    primaryId,
  );
  // With several accounts, each expense must say which one paid.
  const askAccount = needsAccountChoice(existing);
  const count = items.length + accounts.length + income.length;

  if (count === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="Nothing to review"
        description="When your AI assistant finds a bill, receipt, order or payment you received in your email, it shows up here for you to approve before it counts."
      />
    );
  }

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        {count === 1
          ? "1 item is waiting for you."
          : `${count} items are waiting for you.`}
      </p>
      {accounts.map((account) => (
        <PendingAccountRow key={account.id} item={account} />
      ))}
      {income.map((item) => (
        <PendingIncomeRow
          key={item.id}
          item={item}
          fixed={fixed}
          history={history}
          transferAccounts={transferAccountsFor(item, existing, primaryId)}
          withdrawals={withdrawalsFor(item, withdrawals, primaryId)}
          suggestedTransfer={transfers.get(item.id) ?? null}
        />
      ))}
      {items.map((item) => (
        <PendingRow key={item.id} item={item} askAccount={askAccount} />
      ))}
    </div>
  );
}

function PendingRow({
  item,
  askAccount,
}: {
  item: PendingExpense;
  /** The user has several accounts, so the one it came out of must be chosen. */
  askAccount: boolean;
}) {
  return (
    <Card size="sm" className="has-data-removing:hidden">
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="truncate">{item.description}</span>
            <Badge variant="secondary">{categoryLabel(item.category)}</Badge>
            {item.possibleDuplicate ? (
              <Badge variant="outline">Possible duplicate</Badge>
            ) : null}
            {item.unpaid ? <Badge variant="outline">Not paid yet</Badge> : null}
            {askAccount && !item.accountName ? (
              <Badge variant="destructive">Choose an account</Badge>
            ) : null}
            {item.hasReceipt ? (
              <Badge variant="outline">
                Receipt attached
                {item.receiptKind && item.receiptKind !== "details" ? (
                  <ReceiptLinks
                    href={pendingReceiptFileHref(item.id, item.receiptKind)}
                    kind={item.receiptKind}
                    label={item.description}
                  />
                ) : null}
              </Badge>
            ) : null}
            {item.fixedItemId ? (
              <Badge variant="outline">
                Pays {item.fixedItemName ?? "a fixed bill"}
                {item.fixedItemAmountCents != null
                  ? ` (${item.fixedItemIsEstimate ? "est. " : ""}${formatMoney(item.fixedItemAmountCents)})`
                  : ""}
              </Badge>
            ) : item.isSubscription ? (
              <Badge variant="outline">
                Subscription: becomes a fixed bill
              </Badge>
            ) : null}
          </p>
          <p className="text-muted-foreground text-sm">
            {day(item.spentOn)}
            {item.merchant && item.merchant !== item.description
              ? ` · ${item.merchant}`
              : ""}
            {item.accountId === CASH
              ? " · paid in cash"
              : item.accountName
                ? ` · paid from ${item.accountName}`
                : ""}
            {item.client ? ` · from ${item.client}` : ""}
          </p>
          {item.source ? (
            <p className="truncate text-muted-foreground text-xs">
              {item.source}
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <p className="font-semibold tabular-nums">
            {formatMoney(item.amountCents)}
          </p>
          <PendingActions item={item} />
        </div>
      </CardContent>
    </Card>
  );
}

/** The split bill whose payer and amount this looks like, if any. */
const suggestedSplit = (item: PendingIncome, fixed: FixedItem[]) =>
  suggestSplitBill(
    splitBillsIn(fixed, item.receivedOn.slice(0, 7)),
    item.payer,
    item.label,
    item.amountCents,
  );

/** The accounts it could come from: none while Budget can't say where it went. */
const transferAccountsFor = (
  item: PendingIncome,
  accounts: Account[],
  primaryId: string | null,
) => {
  const into = item.accountId ?? primaryId;
  return into
    ? accounts
        .filter((a) => a.id !== into)
        .map(({ id, name }) => ({ id, name }))
    : [];
};

/**
 * Money the user received (an e-Transfer, a deposit), to add to take-home, or
 * to mark as someone's share of a split bill (rent with a roommate) or of any
 * other bill or expense, or to record as a transfer from another account.
 */
function PendingIncomeRow({
  item,
  fixed,
  history,
  transferAccounts,
  withdrawals,
  suggestedTransfer,
}: {
  item: PendingIncome;
  fixed: FixedItem[];
  history: { expenses: Expense[]; income: IncomeEntry[] };
  transferAccounts: { id: string; name: string }[];
  withdrawals: Withdrawal[];
  suggestedTransfer: Withdrawal | null;
}) {
  const month = item.receivedOn.slice(0, 7);
  const splitBills = splitBillsIn(fixed, month);
  const suggested = suggestedSplit(item, fixed);
  const suggestedName = splitBills.find((b) => b.id === suggested)?.name;
  return (
    <Card size="sm" className="has-data-removing:hidden">
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="truncate">{item.label}</span>
            <Badge variant="secondary">Income</Badge>
            {suggestedName ? (
              <Badge variant="outline">Looks like {suggestedName} split</Badge>
            ) : null}
            {suggestedTransfer ? (
              <Badge variant="outline">
                Looks like a transfer from {suggestedTransfer.accountName}
              </Badge>
            ) : null}
            {item.recurringMatch ? (
              <Badge variant="outline">
                {item.recurringMatch.fillsIn ? "Fills in" : "Matches"}{" "}
                {item.recurringMatch.label}
              </Badge>
            ) : null}
            {item.possibleDuplicate ? (
              <Badge variant="outline">Possible duplicate</Badge>
            ) : null}
            {item.hasReceipt ? (
              <Badge variant="outline">
                Receipt attached
                {item.receiptKind && item.receiptKind !== "details" ? (
                  <ReceiptLinks
                    href={pendingReceiptFileHref(item.id, item.receiptKind)}
                    kind={item.receiptKind}
                    label={item.label}
                  />
                ) : null}
              </Badge>
            ) : null}
          </p>
          <p className="text-muted-foreground text-sm">
            {day(item.receivedOn)}
            {item.payer && item.payer !== item.label ? ` · ${item.payer}` : ""}
            {` · into ${item.accountName ?? "your main chequing"}`}
            {item.client ? ` · from ${item.client}` : ""}
          </p>
          {item.source ? (
            <p className="truncate text-muted-foreground text-xs">
              {item.source}
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <p className="font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
            +{formatMoney(item.amountCents)}
          </p>
          <PendingIncomeActions
            item={item}
            splitBills={splitBills}
            suggestedBillId={suggested}
            splitTargets={splitTargetsIn(
              fixed,
              history.expenses,
              history.income,
              month,
            )}
            transferAccounts={transferAccounts}
            withdrawals={withdrawals}
            suggestedWithdrawalId={suggestedTransfer?.id ?? null}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** An account the AI proposed, from a statement for an account Budget doesn't know. */
function PendingAccountRow({ item }: { item: PendingAccount }) {
  const balance = item.balanceCents ?? item.statementBalanceCents;
  return (
    <Card size="sm" className="has-data-removing:hidden">
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="truncate">{item.name}</span>
            <Badge variant="secondary">New account</Badge>
            {item.statementClosingDate ? (
              <Badge variant="outline">
                Statement {statementDate(item.statementClosingDate)}
              </Badge>
            ) : null}
            {item.hasStatementPdf ? (
              <Badge variant="outline">PDF attached</Badge>
            ) : null}
          </p>
          <p className="text-muted-foreground text-sm">
            {accountSubtitle(item)}
            {item.client ? ` · from ${item.client}` : ""}
          </p>
          {item.source ? (
            <p className="truncate text-muted-foreground text-xs">
              {item.source}
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-3">
          {balance != null ? (
            <p className="font-semibold tabular-nums">
              {formatMoney(balance)}
              {isDebtType(item.type) ? (
                <span className="font-normal text-muted-foreground text-xs">
                  {" "}
                  owed
                </span>
              ) : null}
            </p>
          ) : null}
          <PendingAccountActions item={item} />
        </div>
      </CardContent>
    </Card>
  );
}
