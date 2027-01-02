import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountsPage from "@/app/(app)/accounts/page";
import ExpensesPage from "@/app/(app)/expenses/page";
import { finishLink } from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { insertAccount } from "@/db/accounts";
import { addMonths, currentMonth } from "@/lib/month";
import { billing } from "../helpers/auth";
import { card, plaid, tx, usePlaid } from "../helpers/fake-plaid";
import { renderPage, textOf } from "../helpers/render-page";
import { rows } from "../helpers/test-db";

const page = async () =>
  textOf(await renderPage(AccountsPage({ searchParams: Promise.resolve({}) })));

describe("linked banks on the Accounts page", () => {
  beforeEach(() => usePlaid());

  it("is hidden until Plaid is set up", async () => {
    vi.stubEnv("PLAID_SECRET", "");
    expect(await page()).not.toContain("your bank");
  });

  it("offers the plans to someone without the feature", async () => {
    const text = await page();
    expect(text).toContain("Link your bank");
    expect(text).toContain("See plans");
  });

  it("shows each bank, its accounts and what came of each charge", async () => {
    billing.features.set("user_a", ["banks_3"]);
    expect(await page()).toContain("Link a bank");
    const date = new Date().toISOString().slice(0, 10);
    plaid.banks.set("bmo", {
      institution_id: "ins_bmo",
      institution_name: "BMO",
      updatedAt: new Date().toISOString(),
      accounts: [card("v1", "5055", 10)],
      pages: [{ added: [tx("t1", "v1", 5, date, "CAFE")] }],
    });
    await syncBanks(await finishLink("public-bmo"));
    const text = await page();
    expect(text).toContain("1 of 3 banks linked");
    expect(text).toContain("••5055");
    expect(text).toContain("Choose an account to start importing.");
    expect(text).toContain("Not imported yet");

    await rows("update bank_connections set error_code = 'NOT_RESPONDING'");
    expect(await page()).toContain("BMO isn’t answering right now");

    billing.features.clear();
    const paused = await page();
    expect(paused).toContain("so these are paused");
    expect(paused).toContain("No new expenses or balances come in");
    expect(paused).toContain("Disconnect");
    expect(paused).not.toContain("Catch up");
  });

  it("folds a linked account's monthly statements into its own card", async () => {
    billing.features.set("user_a", ["banks_1"]);
    const values = {
      type: "credit_card",
      name: "BMO Mastercard",
      institution: "BMO",
      lastFour: "5055",
      balanceCents: 0,
      creditLimitCents: null,
      availableCreditCents: null,
      statementBalanceCents: null,
      paymentDueDate: null,
      minimumPaymentCents: null,
      balanceSource: "manual",
    } as const;
    await insertAccount("user_a", values);
    await insertAccount("user_a", {
      ...values,
      name: "Unlinked",
      lastFour: "1111",
    });
    const lastMonth = addMonths(currentMonth(), -1);
    plaid.banks.set("bmo", {
      institution_id: "ins_bmo",
      institution_name: "BMO",
      updatedAt: new Date().toISOString(),
      accounts: [card("v1", "5055", 10)],
      pages: [{ added: [tx("t1", "v1", 5, `${lastMonth}-10`, "CAFE")] }],
    });
    await syncBanks(await finishLink("public-bmo"));

    const html = await renderPage(
      AccountsPage({ searchParams: Promise.resolve({}) }),
    );
    const [bank] = await rows("select id from bank_accounts");
    const folded = [...html.matchAll(/<details[\s\S]*?<\/details>/g)]
      .map(([block]) => block)
      .filter((block) => textOf(block).includes("Statements (1)"));
    // Only the linked account has one, and it starts closed.
    expect(folded).toHaveLength(1);
    expect(folded[0]).not.toMatch(/<details[^>]* open/);
    expect(folded[0]).toContain(
      `/api/bank-statements/${bank?.id}?month=${lastMonth}`,
    );
  });

  it("shows the bank's record on Spending until there's a receipt", async () => {
    billing.features.set("user_a", ["banks_1"]);
    const date = new Date().toISOString().slice(0, 10);
    const accountId = await insertAccount("user_a", {
      type: "credit_card",
      name: "BMO Mastercard",
      institution: "BMO",
      lastFour: "5055",
      balanceCents: 0,
      creditLimitCents: null,
      availableCreditCents: null,
      statementBalanceCents: null,
      paymentDueDate: null,
      minimumPaymentCents: null,
      balanceSource: "manual",
    });
    expect(accountId).toBeTruthy();
    plaid.banks.set("bmo", {
      institution_id: "ins_bmo",
      institution_name: "BMO",
      updatedAt: new Date().toISOString(),
      accounts: [card("v1", "5055", 10)],
      pages: [{ added: [tx("t1", "v1", 5, date, "CAFE")] }],
    });
    await syncBanks(await finishLink("public-bmo"));
    const spending = async () =>
      renderPage(
        ExpensesPage({
          searchParams: Promise.resolve({ month: date.slice(0, 7) }),
        }),
      );
    expect(await spending()).toContain("View bank record for");

    await rows(
      `with r as (insert into receipts (user_id, merchant) values ('user_a', 'Cafe') returning id)
       update expenses set receipt_id = r.id from r`,
    );
    const html = await spending();
    expect(html).not.toContain("View bank record for");
    expect(html).toContain("Receipt details saved");
  });
});
