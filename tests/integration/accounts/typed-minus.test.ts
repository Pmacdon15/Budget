import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createAccount, updateAccount } from "@/actions/accounts";
import { schemaStatements } from "../../../scripts/schema";
import { rows } from "../../helpers/test-db";

const MIGRATION = readFileSync(
  path.resolve(
    __dirname,
    "../../../src/db/migrations/2027-01-02-typed-minus-owed.sql",
  ),
  "utf8",
);

const balances = async () =>
  Object.fromEntries(
    (await rows("select name, balance_cents::int as c from accounts")).map(
      (r) => [r.name, r.c],
    ),
  );

const visa = { name: "Visa", type: "credit_card", balance: "-500" } as const;

describe("a minus typed on a credit card or line of credit", () => {
  it("is saved as owed, when adding and when editing", async () => {
    await createAccount(visa);
    expect(await balances()).toEqual({ Visa: 50_000 });
    const [row] = await rows("select id from accounts");
    await updateAccount(String(row?.id), { ...visa, balance: "-1272.40" });
    expect(await balances()).toEqual({ Visa: 127_240 });
  });

  it("is saved as owed when an overdrawn account becomes a credit card", async () => {
    await createAccount({ ...visa, type: "chequing" });
    expect(await balances()).toEqual({ Visa: -50_000 });
    const [row] = await rows("select id from accounts");
    await updateAccount(String(row?.id), visa);
    expect(await balances()).toEqual({ Visa: 50_000 });
  });

  it("leaves a bank's overpaid balance alone when only the name changes", async () => {
    await createAccount(visa);
    await rows(
      "update accounts set balance_cents = -2000, balance_source = 'TD' returning id",
    );
    const [row] = await rows("select id from accounts");
    await updateAccount(String(row?.id), {
      ...visa,
      name: "TD Visa",
      balance: "-20",
    });
    expect(await balances()).toEqual({ "TD Visa": -2_000 });
  });
});

describe("the migration for ones already saved", () => {
  it("fixes only hand-typed debts, however often it runs", async () => {
    await rows(`insert into accounts (user_id, type, name, balance_cents, balance_source)
      values ('user_a', 'credit_card', 'typed card', -127240, 'manual'),
             ('user_b', 'line_of_credit', 'typed line', -1976303, 'manual'),
             ('user_a', 'credit_card', 'owed', 5000, 'manual'),
             ('user_a', 'credit_card', 'bank overpaid', -2000, 'TD'),
             ('user_a', 'chequing', 'overdrawn', -1041, 'manual')
      returning id`);
    const statement = schemaStatements().find((s) =>
      s.startsWith("update accounts\nset balance_cents = -balance_cents"),
    );
    expect(MIGRATION).toContain(statement);
    for (let i = 0; i < 2; i++) await rows(`${statement}`);
    expect(await balances()).toEqual({
      "typed card": 127_240,
      "typed line": 1_976_303,
      owed: 5_000,
      "bank overpaid": -2_000,
      overdrawn: -1_041,
    });
  });
});
