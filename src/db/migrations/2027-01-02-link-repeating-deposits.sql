-- Links take-home recorded before repeating paycheques linked by themselves to
-- the paycheque it is, by the same rules as src/lib/recurring-income.ts: a
-- shared name and an amount within 25%. Two paycheques with the same name are
-- one employer paying twice a month, paired with its deposits in day order.
-- The usual amount then follows the latest deposit linked. Safe on every
-- deploy, as a linked deposit or paycheque is never paired again.
with item as (
  select r.id, r.user_id, r.label, lower(trim(r.label)) as name,
         r.amount_cents, r.start_month, r.end_month, r.created_at
  from recurring_income r
),
deposit as (
  select i.id, i.user_id, i.month, i.label, i.payer, i.amount_cents,
         i.received_on, i.created_at
  from income i
  where i.recurring_id is null and i.split_bill_id is null
    and i.split_expense_id is null
    and exists (select 1 from recurring_income r where r.user_id = i.user_id)
),
fit as (
  select d.id as income_id, d.month, d.received_on,
         d.created_at as deposit_created, d.amount_cents,
         r.id as recurring_id, r.user_id, r.name, r.created_at as item_created
  from deposit d
  join item r
    on r.user_id = d.user_id and r.start_month <= d.month
   and (r.end_month is null or r.end_month >= d.month)
   and abs(r.amount_cents - d.amount_cents) <= round(r.amount_cents * 0.25)
  where not exists (
      select 1 from income x
      where x.recurring_id = r.id and x.month = d.month
    )
    and not exists (
      select 1 from recurring_income_skips s
      where s.recurring_id = r.id and s.month = d.month
    )
    and (
      r.name in (lower(trim(d.label)), lower(trim(coalesce(d.payer, ''))))
      or exists (
        select 1
        from regexp_split_to_table(r.name, '[^[:alnum:]]+') as a (word)
        join regexp_split_to_table(
               lower(coalesce(d.payer, '') || ' ' || d.label),
               '[^[:alnum:]]+') as b (word)
          on a.word = b.word
          or (length(a.word) >= 4 and length(b.word) >= 4
              and left(a.word, 4) = left(b.word, 4)
              and abs(length(a.word) - length(b.word)) <= 2)
        where length(a.word) >= 3 and length(b.word) >= 3
          and a.word not in ('pay', 'paid', 'payment', 'paycheck', 'paycheque',
            'payroll', 'deposit', 'direct', 'salary', 'wages', 'income', 'inc',
            'ltd', 'ltee', 'llc', 'corp', 'the')
          and b.word not in ('pay', 'paid', 'payment', 'paycheck', 'paycheque',
            'payroll', 'deposit', 'direct', 'salary', 'wages', 'income', 'inc',
            'ltd', 'ltee', 'llc', 'corp', 'the')
      )
    )
),
-- A deposit that fits paycheques with different names is left for the user.
clear_fit as (
  select f.* from fit f
  where not exists (
    select 1 from fit o where o.income_id = f.income_id and o.name <> f.name
  )
),
ranked as (
  select f.*,
         dense_rank() over (
           partition by user_id, month, name
           order by received_on asc nulls last, deposit_created, income_id
         ) as deposit_rank,
         dense_rank() over (
           partition by user_id, month, name
           order by item_created, recurring_id
         ) as item_rank
  from clear_fit f
),
linked as (
  update income i set recurring_id = p.recurring_id
  from ranked p
  where i.id = p.income_id and p.deposit_rank = p.item_rank
  returning i.recurring_id, i.month, i.amount_cents
)
update recurring_income r set amount_cents = latest.amount_cents
from (
  select distinct on (recurring_id) recurring_id, month, amount_cents
  from linked
  order by recurring_id, month desc
) latest
where r.id = latest.recurring_id
  and not exists (
    select 1 from income x
    where x.recurring_id = r.id and x.month > latest.month
  );
