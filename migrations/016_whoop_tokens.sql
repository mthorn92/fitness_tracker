-- Server-owned WHOOP OAuth tokens. Additive: existing whoop_* tables are unchanged.
create table if not exists whoop_token (
  id text primary key,
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  scope text,
  needs_reauth boolean not null default false,
  last_sync_at timestamptz,
  updated_at timestamptz not null default now()
);
