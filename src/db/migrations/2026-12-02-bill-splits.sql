-- Bills the user shares with someone (rent with a roommate, say). The other
-- person sends their share, usually by e-Transfer. Approved as a split, that
-- money pays down the bill instead of counting as take-home, so the bill
-- costs only the user's part. No semicolons in these comments: scripts/schema.ts
-- splits statements on them.
--
-- is_split turns on the Split button on the Review page for this bill.
-- split_with is who pays the other share, as their e-Transfers name them
-- (optional), so the right bill can be suggested.
alter table fixed_items add column if not exists is_split boolean not null default false;
alter table fixed_items add column if not exists split_with text;

-- A take-home entry that is someone's share of a split bill. split_bill_id is
-- the bill's series (the id of its first row, as fixed_items.series_id), so
-- an amount change on the bill keeps its shares. Its month counts it against
-- that bill: the bill's cost goes down by it (to no less than zero) and
-- anything left over counts as take-home. Removing the bill makes it plain
-- take-home again.
alter table income add column if not exists split_bill_id uuid references fixed_items (id) on delete set null;
create index if not exists income_split_bill_idx on income (split_bill_id);
