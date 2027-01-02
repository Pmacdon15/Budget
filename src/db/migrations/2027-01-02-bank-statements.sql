-- Whether a linked bank gives its credit cards' statement details. Null means
-- not asked yet, consent means the user has to allow it in Plaid's window, and
-- unavailable means this bank doesn't share them.
alter table bank_connections add column if not exists statements text check (statements in ('ok', 'consent', 'unavailable'));
