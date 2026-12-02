-- How much of a split bill the other person pays each month (Becca's 780.00
-- of the rent). With it set, the bill costs the user only their part from the
-- start of the month, before the e-Transfer arrives, the same way a fixed bill
-- counts before it's paid. Shares received for the bill cover this expected
-- part first, so the money is never counted twice. Empty: only shares
-- actually received lower the bill. No semicolons in these comments:
-- scripts/schema.ts splits statements on them.
alter table fixed_items add column if not exists split_amount_cents integer check (split_amount_cents >= 0);
