import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as incomeActions from "@/actions/pending-income";
import { PendingIncomeActions } from "@/components/review/pending-income-actions";
import type { PendingIncome } from "@/lib/pending-income";
import { renderWithQuery } from "../../helpers/render-with-query";

vi.mock("@/actions/pending-income", () => ({
  approvePendingIncome: vi.fn(),
  approvePendingIncomeAsTransfer: vi.fn(),
  approvePendingIncomeForExpense: vi.fn(),
  rejectPendingIncome: vi.fn(),
}));

const item: PendingIncome = {
  id: "6f1c1c8e-3b1a-4c55-9a51-2f3c0f6a9d10",
  receivedOn: "2026-12-01",
  label: "Becca Robb",
  payer: "REBECCA T ROBB",
  amountCents: 780_00,
  accountId: null,
  accountName: "Chequing",
  source: null,
  client: "Claude",
  createdAt: "2026-12-01T20:00:00.000Z",
  possibleDuplicate: false,
  hasReceipt: false,
  receiptKind: null,
};

const RENT = "11111111-1111-4111-8111-111111111111";
const NET = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.mocked(incomeActions.approvePendingIncome).mockResolvedValue({ ok: true });
});

describe("PendingIncomeActions", () => {
  it("offers no split without split bills", () => {
    renderWithQuery(<PendingIncomeActions item={item} />);
    expect(screen.queryByRole("button", { name: /split/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Add income" })).toBeVisible();
  });

  it("marks it as the one split bill's share", async () => {
    renderWithQuery(
      <PendingIncomeActions
        item={item}
        splitBills={[
          {
            id: RENT,
            name: "Rent",
            splitWith: "Becca",
            splitAmountCents: null,
          },
        ]}
        suggestedBillId={RENT}
      />,
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Rent split" }));
    await waitFor(() =>
      expect(incomeActions.approvePendingIncome).toHaveBeenCalledWith(
        item.id,
        RENT,
      ),
    );
  });

  it("lets the user pick among several split bills", async () => {
    renderWithQuery(
      <PendingIncomeActions
        item={item}
        splitBills={[
          { id: RENT, name: "Rent", splitWith: null, splitAmountCents: null },
          {
            id: NET,
            name: "Internet",
            splitWith: "Sam",
            splitAmountCents: null,
          },
        ]}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Bill split" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Internet split (Sam)" }),
    );
    await waitFor(() =>
      expect(incomeActions.approvePendingIncome).toHaveBeenCalledWith(
        item.id,
        NET,
      ),
    );
  });

  it("marks it as a share of a picked expense", async () => {
    vi.mocked(incomeActions.approvePendingIncomeForExpense).mockResolvedValue({
      ok: true,
    });
    renderWithQuery(
      <PendingIncomeActions
        item={item}
        splitTargets={[
          {
            kind: "expense",
            id: RENT,
            name: "Concert tickets",
            date: "2026-11-20",
            costCents: 1_000_00,
          },
          {
            kind: "bill",
            id: NET,
            name: "Internet",
            date: null,
            costCents: 115_00,
          },
        ]}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Split…" }));
    const save = await screen.findByRole("button", { name: "Mark as split" });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: /Internet/ }));
    expect(
      screen.getByText(/The extra \$665\.00 counts as take-home/),
    ).toBeVisible();

    // A search that hides the picked row also clears it from saving.
    await user.type(screen.getByRole("searchbox"), "concert");
    expect(screen.queryByRole("radio", { name: /Internet/ })).toBeNull();
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /Concert/ }));
    expect(
      screen.getByText(/Your part: \$220\.00 of \$1,000\.00/),
    ).toBeVisible();
    await user.click(save);
    await waitFor(() =>
      expect(incomeActions.approvePendingIncomeForExpense).toHaveBeenCalledWith(
        item.id,
        RENT,
      ),
    );
  });

  it("still adds it as plain income", async () => {
    renderWithQuery(
      <PendingIncomeActions
        item={item}
        splitBills={[
          { id: RENT, name: "Rent", splitWith: null, splitAmountCents: null },
        ]}
      />,
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Add income" }));
    await waitFor(() =>
      expect(incomeActions.approvePendingIncome).toHaveBeenCalledWith(item.id),
    );
  });
});
