-- Money someone sends back for a one-off expense (their half of a dinner),
-- like a split bill's share but for an expense. Approved as a split, it lowers
-- what the expense costs the user instead of counting as take-home. The
-- expense keeps its full amount, which is what left the account. Anything
-- sent beyond the expense still counts as take-home. Deleting the expense
-- makes it plain take-home again. No semicolons in these comments:
-- scripts/schema.ts splits statements on them.
alter table income add column if not exists split_expense_id uuid references expenses (id) on delete set null;
create index if not exists income_split_expense_idx on income (split_expense_id);
