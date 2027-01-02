import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createIncome, updateIncome } from "@/actions/income";
import { approvePendingIncome } from "@/actions/pending-income";
import {
  createRecurringIncome,
  skipRecurringIncome,
} from "@/actions/recurring-income";
import { getRecurringIncomeForMonth } from "@/dal/recurring-income";
import { insertPendingIncome } from "@/db/pending-income";
import { rows } from "../helpers/test-db";

const MIGRATION = readFileSync(
  path.resolve(
    __dirname,
    "../../src/db/migrations/2027-01-02-link-repeating-deposits.sql",
  ),
  "utf8",
);

const DEC = "2026-12";

const repeat = (label = "Alpine Gasses", month = DEC) =>
  createRecurringIncome({ label, amount: "1639.73", month });

const typed = (label: string, amount: string, receivedOn: string) =>
  createIncome({ label, amount, receivedOn, month: receivedOn.slice(0, 7) });

/** Each paycheque as [usual amount, what was added]. */
const standing = async (month = DEC) =>
  (await getRecurringIncomeForMonth(month)).map((i) => [
    i.amountCents,
    i.status.state === "added" ? i.status.amountCents : i.status.state,
  ]);

async function deposit(amountCents: number, receivedOn: string) {
  const id = await insertPendingIncome("user_a", {
    receivedOn,
    label: "Alpine Gas and Supplies Ltd. (PP 24/24)",
    payer: "Alpine Gas and Supplies Ltd.",
    amountCents,
    accountId: null,
    source: null,
    client: null,
    receipt: null,
  });
  expect(await approvePendingIncome(id)).toMatchObject({ ok: true });
}

describe("take-home that is a repeating paycheque", () => {
  it("links both pays from one employer, and the usual amounts follow", async () => {
    await repeat();
    await repeat();
    await typed("Alpine Gasses", "1711.80", "2026-12-15");
    await deposit(176_948, "2026-12-31");
    expect(await standing()).toEqual([
      [171_180, 171_180],
      [176_948, 176_948],
    ]);
    expect(await rows("select id from income")).toHaveLength(2);
    expect(await standing("2027-01")).toEqual([
      [171_180, "expected"],
      [176_948, "expected"],
    ]);
  });

  it("links pay recorded before it was set to repeat, or renamed after", async () => {
    await typed("Alpine Gasses", "1711.80", "2026-12-15");
    await repeat();
    expect(await standing()).toEqual([[171_180, 171_180]]);

    await repeat("Side gig");
    await typed("Cash", "1600", "2026-12-20");
    expect((await standing())[1]).toEqual([163_973, "expected"]);
    const [cash] = await rows("select id from income where label = 'Cash'");
    await updateIncome(String(cash?.id), {
      label: "Side gig",
      amount: "1600",
      receivedOn: "2026-12-20",
      month: DEC,
    });
    expect((await standing())[1]).toEqual([160_000, 160_000]);
  });

  it("leaves other pay, and a skipped month, alone", async () => {
    await repeat();
    await typed("Becca", "1639.73", "2026-12-01");
    await typed("Alpine Gasses", "300", "2026-12-02");
    expect(await standing()).toEqual([[163_973, "expected"]]);
    const [item] = await getRecurringIncomeForMonth(DEC);
    await skipRecurringIncome({ recurringId: String(item?.id), month: DEC });
    await typed("Alpine Gasses", "1700", "2026-12-15");
    expect(await standing()).toEqual([[163_973, "skipped"]]);
  });

  it("moves pay to a month its paycheque already has, as plain take-home", async () => {
    await repeat("Alpine Gasses", "2026-11");
    await typed("Alpine Gasses", "1650", "2026-11-15");
    await typed("Alpine Gasses", "1711.80", "2026-12-15");
    const [dec] = await rows("select id from income where month = '2026-12'");
    expect(
      await updateIncome(String(dec?.id), {
        label: "Alpine Gasses",
        amount: "1711.80",
        receivedOn: "2026-11-30",
        month: "2026-11",
      }),
    ).toEqual({ ok: true });
    expect((await standing())[0]?.[1]).toBe("expected");
    expect((await standing("2026-11"))[0]?.[1]).toBe(165_000);
  });

  it("keeps the newest month's amount when an older month is filled in", async () => {
    await repeat("Alpine Gasses", "2026-11");
    await typed("Alpine Gasses", "1711.80", "2026-12-15");
    await typed("Alpine Gasses", "1650", "2026-11-15");
    expect(await standing("2026-11")).toEqual([[171_180, 165_000]]);
  });
});

describe("linking take-home recorded before this", () => {
  const unlink = () =>
    rows("update income set recurring_id = null returning id");

  it("pairs each month's deposits, oldest first, and can run again", async () => {
    await repeat("Alpine Gasses", "2026-11");
    await repeat("Alpine Gasses", "2026-11");
    await typed("Alpine Gasses", "1650", "2026-11-15");
    await typed("Alpine Gasses", "1711.80", "2026-12-15");
    await typed("Alpine Gas and Supplies Ltd.", "1769.48", "2026-12-31");
    await typed("Becca", "1639.73", "2026-12-01");
    await unlink();
    await rows(
      "update recurring_income set amount_cents = 163973 returning id",
    );

    for (let run = 0; run < 2; run++) {
      await rows(MIGRATION);
      expect(await standing()).toEqual([
        [171_180, 171_180],
        [176_948, 176_948],
      ]);
      expect(await standing("2026-11")).toEqual([
        [171_180, 165_000],
        [176_948, "expected"],
      ]);
    }
  });

  it("leaves skipped, unclear and other people's pay alone", async () => {
    await repeat("Alpine Gasses");
    await repeat("Alpine Tires");
    await typed("Alpine", "1650", "2026-12-15");
    await rows(
      `insert into income (user_id, month, label, amount_cents)
       values ('user_b', '2026-12', 'Alpine Gasses', 163973) returning id`,
    );
    await rows(MIGRATION);
    expect(
      await rows("select id from income where recurring_id is not null"),
    ).toEqual([]);
  });
});
