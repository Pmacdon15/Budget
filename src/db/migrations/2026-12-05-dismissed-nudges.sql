-- Reminders on the overview the user closed with the X, one row per kind and
-- month. For now the only kind is take-home, the nudge shown when a month has
-- no take-home recorded. Closing it for one month leaves other months as they
-- are. No semicolons in these comments: scripts/schema.ts splits statements on them.
create table if not exists dismissed_nudges (
  user_id text not null,
  kind text not null,
  month char(7) not null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, month)
)
