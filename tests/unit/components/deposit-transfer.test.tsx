import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as incomeActions from "@/actions/pending-income";
import { PendingIncomeActions } from "@/components/review/pending-income-actions";
import type { PendingIncome } from "@/lib/pending-income";
import type { Withdrawal } from "@/lib/transfer-matching";
import { renderWithQuery } from "../../helpers/render-with-query";

vi.mock("@/actions/pending-income", () => ({
  approvePendingIncome: vi.fn(),
  approvePendingIncomeAsTransfer: vi.fn(),
  approvePendingIncomeForExpense: vi.fn(),
  rejectPendingIncome: vi.fn(),
}));

const item: PendingIncome = {
  id: "6f1c1c8e-3b1a-4c55-9a51-2f3c0f6a9d10",
  receivedOn: "2026-12-18",
  label: "E-TRANSFER ***2Dw",
  payer: null,
  amountCents: 115_55,
  accountId: null,
  accountName: "TD Chequing",
  source: null,
  client: "Bank feed",
  createdAt: "2026-12-18T20:00:00.000Z",
  possibleDuplicate: false,
  hasReceipt: false,
  receiptKind: null,
};
const RBC = { id: "11111111-1111-4111-8111-111111111111", name: "RBC" };
const match: Withdrawal = {
  kind: "expense",
  id: "22222222-2222-4222-8222-222222222222",
  accountId: RBC.id,
  accountName: RBC.name,
  toAccountId: null,
  date: "2026-12-18",
  amountCents: 115_55,
  label: "INTERAC e-Transfer",
  names: ["INTERAC e-Transfer"],
  hasReceipt: true,
};

beforeEach(() => {
  vi.mocked(incomeActions.approvePendingIncomeAsTransfer).mockResolvedValue({
    ok: true,
  });
});

const open = () =>
  userEvent.click(screen.getByRole("button", { name: "Transfer…" }));
const save = () =>
  userEvent.click(screen.getByRole("button", { name: "Record transfer" }));

describe("recording a deposit as a transfer", () => {
  it("isn't offered without another account", () => {
    renderWithQuery(<PendingIncomeActions item={item} />);
    expect(screen.queryByRole("button", { name: "Transfer…" })).toBeNull();
  });

  it("takes just the account it came from", async () => {
    renderWithQuery(
      <PendingIncomeActions item={item} transferAccounts={[RBC]} />,
    );
    await open();
    expect(
      screen.getByRole("button", { name: "Record transfer" }),
    ).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "RBC" }));
    await save();
    await waitFor(() =>
      expect(incomeActions.approvePendingIncomeAsTransfer).toHaveBeenCalledWith(
        item.id,
        { fromAccountId: RBC.id },
      ),
    );
  });

  it("starts on the suggested withdrawal and says what happens to it", async () => {
    renderWithQuery(
      <PendingIncomeActions
        item={item}
        transferAccounts={[RBC]}
        withdrawals={[match]}
        suggestedWithdrawalId={match.id}
      />,
    );
    await open();
    expect(
      screen.getByRole("radio", { name: /INTERAC e-Transfer/ }),
    ).toBeChecked();
    expect(screen.getByText(/stops counting as spending/)).toHaveTextContent(
      "Its receipt is deleted.",
    );
    await save();
    await waitFor(() =>
      expect(incomeActions.approvePendingIncomeAsTransfer).toHaveBeenCalledWith(
        item.id,
        { withdrawal: { kind: "expense", id: match.id } },
      ),
    );
  });
});
