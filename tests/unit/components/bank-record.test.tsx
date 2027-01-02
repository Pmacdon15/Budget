import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { BankRecordButton } from "@/components/bank-record";

it("opens what the bank reported", async () => {
  render(
    <BankRecordButton
      label="Groceries"
      record={{
        bank: "TD Canada Trust",
        account: "TD Visa",
        mask: "9474",
        date: "2026-10-20",
        name: "WHOLESALE CLUB W55",
        merchant: "Wholesale Club",
        amountCents: 8000,
      }}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "View bank record for Groceries" }),
  );
  const dialog = await screen.findByRole("dialog");
  for (const text of [
    "TD Canada Trust",
    "TD Visa ••9474",
    "2026-10-20",
    "$80.00",
    "WHOLESALE CLUB W55",
    "Wholesale Club",
  ]) {
    expect(dialog).toHaveTextContent(text);
  }
});
