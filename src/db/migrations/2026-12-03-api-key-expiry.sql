-- When a personal API key stops working. Chosen when the key is created (30
-- days, 90 days, a year, or never). Keys made before this have none, so they
-- keep working until revoked, as before. An expired key is refused by the MCP
-- server and no longer counts toward the limit on active keys. No semicolons
-- in these comments: scripts/schema.ts splits statements on them.
alter table api_keys add column if not exists expires_at timestamptz;
