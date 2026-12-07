-- When each Melbourne calendar day was last synced from WHOOP (for refresh=auto).
create table if not exists whoop_day_sync (
  date text primary key check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  synced_at timestamptz not null
);