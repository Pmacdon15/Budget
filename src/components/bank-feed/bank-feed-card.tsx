import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getAccounts } from "@/dal/accounts";
import { getBankFeed } from "@/dal/bank-feed";
import { isDebtType } from "@/lib/accounts";
import {
  type BankConnection,
  canImport,
  countBanks,
  type LinkedBankAccount,
  MAX_BANKS,
  OUTCOME_LABELS,
} from "@/lib/bank-feed";
import { statementMonths } from "@/lib/bank-statement";
import { formatMoney } from "@/lib/money";
import { monthLabel, TIME_ZONE } from "@/lib/month";
import {
  BankAccountPicker,
  DisconnectButton,
  LinkBankButton,
  ReconnectButton,
  RefreshData,
  SyncNowButton,
} from "./bank-feed-controls";

const when = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

const day = new Intl.DateTimeFormat("en-CA", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function statusLine(c: BankConnection, paused: boolean) {
  if (paused) {
    return "Paused. No new expenses or balances come in on your current plan.";
  }
  if (c.status === "login_required") {
    return "Your bank wants you to sign in again. Nothing new comes in until you do.";
  }
  if (c.status === "error") {
    return "The last sync didn’t work. Budget tries again by itself.";
  }
  if (!c.lastSyncedAt) return "Waiting for the bank’s first transactions.";
  const updated = c.bankUpdatedAt
    ? `Up to date as of ${when.format(new Date(c.bankUpdatedAt)).replace(/\.$/, "")}.`
    : "";
  const waiting =
    !c.historyComplete && c.accounts.every((a) => a.since === null);
  if (c.notResponding) {
    return `${c.institutionName} isn’t answering right now, so ${waiting ? "its transactions haven’t" : "nothing new has"} come in. Budget keeps checking, and you don’t need to link it again.`;
  }
  if (waiting) {
    return "Waiting for the bank’s transactions. They usually take a few minutes, sometimes hours, and come in by themselves.";
  }
  return c.historyComplete
    ? updated
    : `${updated} Older history is still on its way.`;
}

/** How far back an account goes, with a statement for each finished month. */
function BankStatements({
  bank,
  since,
}: {
  bank: LinkedBankAccount;
  since: string;
}) {
  const months = statementMonths(since);
  return (
    <div className="text-muted-foreground text-xs">
      <p>History back to {day.format(new Date(`${since}T00:00:00Z`))}</p>
      {months.length > 0 ? (
        <details>
          <summary className="cursor-pointer py-1 underline underline-offset-4">
            Monthly statements ({months.length})
          </summary>
          <ul className="flex max-h-40 flex-wrap gap-x-3 gap-y-1 overflow-y-auto py-1">
            {months.map((m) => (
              <li key={m}>
                <a
                  href={`/api/bank-statements/${bank.id}?month=${m}`}
                  download
                  aria-label={`${bank.name} statement for ${monthLabel(m)}, PDF`}
                  className="underline underline-offset-4"
                >
                  {monthLabel(m, "short")}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Linked banks on the Accounts page. Waits for the URL first, like the page's
 * other holes. Renders nothing where Plaid isn't set up.
 */
export async function BankFeedCard({ month }: { month: Promise<string> }) {
  await month;
  const feed = await getBankFeed();
  if (!feed) return null;
  const { limit, connections, activity, syncing } = feed;

  const entitled = limit > 0;
  const waiting = connections
    .slice(0, limit)
    .some((c) => c.status === "ok" && !c.historyComplete);
  const extra = connections.length - limit;

  if (!entitled && connections.length === 0) {
    return (
      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Link your bank</CardTitle>
          <CardDescription>
            Your real spending, pay and balances, added by themselves. Receipts
            you scan or send from an AI app attach to the right charge.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Link href="/plans" className={buttonVariants()}>
            See plans
          </Link>
        </CardFooter>
      </Card>
    );
  }

  const accounts = await getAccounts();
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Linked banks</CardTitle>
        <CardDescription>
          {connections.length === 0
            ? "Charges go straight into your expenses, and your pay into take-home. Receipts attach to them later."
            : entitled
              ? `${connections.length} of ${countBanks(limit)} linked.`
              : `${countBanks(connections.length)} linked.`}
        </CardDescription>
        {entitled ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {extra < 0 ? (
              <LinkBankButton
                label={connections.length ? "Link another bank" : undefined}
              />
            ) : null}
            {connections.length > 0 ? (
              <SyncNowButton syncing={syncing} />
            ) : null}
            {limit < MAX_BANKS && extra >= 0 ? (
              <Link
                href="/plans"
                className={buttonVariants({ variant: "outline" })}
              >
                Get more banks
              </Link>
            ) : null}
          </div>
        ) : (
          <p className="mt-2 text-sm">
            Your plan doesn’t include linked banks, so these are paused. What
            was imported stays, and they catch up when you’re back on a plan.{" "}
            <Link href="/plans" className="underline underline-offset-4">
              See plans
            </Link>
          </p>
        )}
        {entitled && extra > 0 ? (
          <p className="mt-2 text-sm">
            Your plan includes {countBanks(limit)}, so the newest{" "}
            {extra === 1 ? "one is" : `${extra} are`} paused. To use a different
            bank, disconnect one you don’t need.
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-6">
        {syncing || waiting ? <RefreshData slowly={!syncing} /> : null}
        {connections.map((c, index) => (
          <section key={c.id} className="grid gap-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-medium">{c.institutionName}</h3>
                <p className="text-muted-foreground text-sm">
                  {statusLine(c, index >= limit)}
                  {c.statements === "unavailable"
                    ? " This bank doesn’t share card statements."
                    : null}
                </p>
              </div>
              <div className="flex gap-2">
                {c.status === "login_required" && index < limit ? (
                  <ReconnectButton id={c.id} />
                ) : null}
                {c.status === "ok" &&
                c.statements === "consent" &&
                index < limit ? (
                  <ReconnectButton id={c.id} forStatements />
                ) : null}
                <DisconnectButton id={c.id} name={c.institutionName} />
              </div>
            </div>
            <ul className="grid gap-2">
              {c.accounts.map((bank) => (
                <li
                  key={bank.id}
                  className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="text-sm">
                    {bank.name}
                    {bank.mask ? (
                      <span className="text-muted-foreground">
                        {" "}
                        ••{bank.mask}
                      </span>
                    ) : null}
                    {canImport(bank) && !bank.accountId && !bank.ignored ? (
                      <p className="text-muted-foreground text-xs">
                        Choose an account to start importing.
                      </p>
                    ) : null}
                    {bank.accountId && bank.since ? (
                      <BankStatements bank={bank} since={bank.since} />
                    ) : null}
                  </div>
                  {canImport(bank) ? (
                    <BankAccountPicker
                      bank={bank}
                      accounts={accounts
                        .filter(
                          (a) => isDebtType(a.type) === isDebtType(bank.type),
                        )
                        .map((a) => ({ id: a.id, name: a.name }))}
                    />
                  ) : (
                    <Badge variant="outline">Can’t be imported</Badge>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {activity.length > 0 ? (
          <section className="grid gap-2">
            <h3 className="font-medium">Recent bank activity</h3>
            <ul className="divide-y text-sm">
              {activity.map((t) => (
                <li key={t.id} className="flex justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate">{t.label}</p>
                    <p className="text-muted-foreground text-xs">
                      {t.date} · {t.accountName} · {OUTCOME_LABELS[t.outcome]}
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums">
                    {t.amountCents < 0 ? "+" : ""}
                    {formatMoney(Math.abs(t.amountCents))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
