-- A minus typed by hand on a credit card or line of credit means money owed,
-- which is stored as a positive balance. The form now saves it that way, and
-- this fixes the ones saved before. Only hand-typed balances change: a bank or
-- an AI app that reports a negative means the card is overpaid. Safe on every
-- deploy, as a fixed balance is no longer negative.
update accounts
set balance_cents = -balance_cents,
    updated_at = now()
where type in ('credit_card', 'line_of_credit')
  and balance_source = 'manual'
  and balance_cents < 0;
