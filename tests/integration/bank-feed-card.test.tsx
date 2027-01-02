import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountsPage from "@/app/(app)/accounts/page";
import { finishLink } from "@/dal/bank-feed";
import { syncBanks } from "@/dal/bank-sync";
import { billing } from "../helpers/auth";
import { card, plaid, tx, usePlaid } from "../helpers/fake-plaid";
import { renderPage, textOf } from "../helpers/render-page";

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
    billing.features.set("user_a", ["bank_feed"]);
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
    expect(text).toContain("1 of 5 banks linked");
    expect(text).toContain("••5055");
    expect(text).toContain("Choose an account to start importing.");
    expect(text).toContain("Not imported yet");
  });
});
