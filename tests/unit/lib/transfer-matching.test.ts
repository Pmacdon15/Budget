import { describe, expect, it } from "vitest";
import {
  suggestTransfers,
  type Withdrawal,
  withdrawalsFor,
} from "@/lib/transfer-matching";

const deposit = (id: string, receivedOn = "2026-12-18") => ({
  id,
  receivedOn,
  amountCents: 50_00,
  accountId: "td",
});

const withdrawal = (over: Partial<Withdrawal> = {}): Withdrawal => ({
  kind: "expense",
  id: "w1",
  accountId: "rbc",
  accountName: "RBC",
  toAccountId: null,
  date: "2026-12-18",
  amountCents: 50_00,
  label: "E-TRANSFER ***Hjc",
  names: [over.label ?? "E-TRANSFER ***Hjc"],
  hasReceipt: false,
  ...over,
});

const suggest = (...w: Withdrawal[]) =>
  suggestTransfers([deposit("d1")], w, "td").get("d1")?.id;

describe("transfer matching", () => {
  it.each([
    "E-TRANSFER ***Hjc",
    "ATM WITHDRAWAL",
    "TFR-TO 6597",
    "Cheque 12",
  ])("suggests %s", (label) =>
    expect(suggest(withdrawal({ label }))).toBe("w1"));

  it.each([
    "Loblaws",
    "INTERAC PURCHASE SHELL",
  ])("lists %s without suggesting it", (label) => {
    const w = withdrawal({ label });
    expect(suggest(w)).toBeUndefined();
    expect(withdrawalsFor(deposit("d1"), [w], "td")).toEqual([w]);
  });

  it("ignores other amounts, far days and the deposit's own account", () => {
    const all = [
      withdrawal({ amountCents: 50_01 }),
      withdrawal({ date: "2026-12-12" }),
      withdrawal({ accountId: "td" }),
      withdrawal({ kind: "transfer", toAccountId: "visa" }),
    ];
    expect(withdrawalsFor(deposit("d1"), all, "td")).toEqual([]);
    // No account on the deposit means the primary one.
    expect(
      withdrawalsFor(
        { ...deposit("d1"), accountId: null },
        [withdrawal({ accountId: "td" })],
        "td",
      ),
    ).toEqual([]);
  });

  it("pairs the closest days first and uses each withdrawal once", () => {
    const near = withdrawal({ id: "near" });
    const far = withdrawal({ id: "far", date: "2026-12-16" });
    const found = suggestTransfers(
      [deposit("late", "2026-12-20"), deposit("same"), deposit("third")],
      [near, far],
      "td",
    );
    expect(found.get("same")?.id).toBe("near");
    expect([...found.values()].map((w) => w.id).sort()).toEqual([
      "far",
      "near",
    ]);
  });
});
