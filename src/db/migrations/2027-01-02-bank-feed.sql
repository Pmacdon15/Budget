-- Bank feed: bank logins linked through Plaid and the transactions they
-- report. No semicolons in these comments: scripts/schema.ts splits
-- statements on them.
--
-- bank_connections is one bank login (a Plaid Item). access_token_enc is
-- encrypted (src/lib/bank-token.ts) and emptied when it's disconnected. The
-- row and its transactions stay, so linking the same bank again recognizes
-- what was already imported. environment is the Plaid environment the login
-- belongs to, as sandbox and production tokens don't mix. sync_cursor is how
-- far /transactions/sync has been read.
create table if not exists bank_connections (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  environment text not null,
  item_id text not null unique,
  access_token_enc text,
  institution_id text,
  institution_name text not null,
  status text not null default 'ok' check (status in ('ok', 'login_required', 'error', 'disconnected')),
  error_code text,
  webhook_url text,
  sync_cursor text,
  history_complete boolean not null default false,
  bank_updated_at timestamptz,
  last_synced_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bank_connections_user_idx on bank_connections (user_id, created_at);

-- The accounts behind a login. account_id is the Budget account its
-- transactions go to. Nothing is imported until the user picks one, and
-- ignored means they chose not to.
create table if not exists bank_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  connection_id uuid not null references bank_connections (id) on delete cascade,
  plaid_account_id text not null unique,
  name text not null,
  mask text,
  type text not null check (type in ('chequing', 'savings', 'credit_card', 'line_of_credit', 'unsupported')),
  currency text,
  balance_cents bigint,
  available_cents bigint,
  limit_cents bigint,
  account_id uuid references accounts (id) on delete set null,
  ignored boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bank_accounts_connection_idx on bank_accounts (connection_id);
create index if not exists bank_accounts_account_idx on bank_accounts (account_id);

-- Every transaction as the bank reported it. amount_cents is positive for
-- money out and negative for money in. as_of is when the bank data it came
-- with was current: the account balance from that moment already includes it.
-- outcome is what Budget did with it:
--   new       not looked at yet (or still pending at the bank)
--   waiting   half of a transfer whose other half hasn't shown up
--   added     became an expense
--   review    waiting for, or handled on, the Review page
--   matched   was already in Budget, so the two were linked
--   transfer  moved between the user's own accounts
--   refund    money back from a shop, not counted as take-home
--   seen      imported before, through an earlier link to the same bank
create table if not exists bank_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  bank_account_id uuid not null references bank_accounts (id) on delete cascade,
  plaid_transaction_id text not null unique,
  posted_on date not null,
  name text not null,
  merchant text,
  amount_cents bigint not null,
  plaid_category text,
  pending boolean not null default false,
  as_of timestamptz not null,
  outcome text not null default 'new' check (outcome in ('new', 'waiting', 'added', 'review', 'matched', 'transfer', 'refund', 'seen')),
  created_at timestamptz not null default now()
);
create index if not exists bank_transactions_user_idx on bank_transactions (user_id, outcome, posted_on);
create index if not exists bank_transactions_account_idx on bank_transactions (bank_account_id, posted_on);

-- One sync at a time per user, so two webhooks can't import the same
-- transfer twice. A lock older than a few minutes was left by a crash.
create table if not exists bank_sync_locks (
  user_id text primary key,
  token uuid not null,
  locked_at timestamptz not null default now()
);

-- What a bank transaction became. Split receipts make several expenses for
-- one charge, so expenses aren't unique. An item waiting for review is, which
-- keeps a retried sync from adding it twice. If the bank takes a transaction
-- back, the entry stays and can be matched to its replacement.
alter table expenses add column if not exists bank_transaction_id uuid references bank_transactions (id) on delete set null;
create index if not exists expenses_bank_transaction_idx on expenses (bank_transaction_id);
-- A category Plaid guessed, until the user or their AI app picks one. Merchant
-- memory skips guesses, so they never outvote a choice.
alter table expenses add column if not exists category_guessed boolean not null default false;
alter table pending_expenses add column if not exists bank_transaction_id uuid references bank_transactions (id) on delete set null;
create unique index if not exists pending_expenses_bank_transaction_idx on pending_expenses (bank_transaction_id);
alter table income add column if not exists bank_transaction_id uuid references bank_transactions (id) on delete set null;
create index if not exists income_bank_transaction_idx on income (bank_transaction_id);
alter table pending_income add column if not exists bank_transaction_id uuid references bank_transactions (id) on delete set null;
create unique index if not exists pending_income_bank_transaction_idx on pending_income (bank_transaction_id);
alter table account_transfers add column if not exists from_bank_transaction_id uuid references bank_transactions (id) on delete set null;
alter table account_transfers add column if not exists to_bank_transaction_id uuid references bank_transactions (id) on delete set null;
create index if not exists account_transfers_from_bank_idx on account_transfers (from_bank_transaction_id);
create index if not exists account_transfers_to_bank_idx on account_transfers (to_bank_transaction_id);
