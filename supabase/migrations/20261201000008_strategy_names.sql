-- Strategy (magic number) names chosen in the dashboard.
-- When several EAs trade the same symbol the monitor EA cannot tell which magic belongs to which EA.
-- The Master Admin picks the name in the dashboard; it is stored here and
--   * applied by the dash function to live strategies, trades and period stats (immediately, also for share links)
--   * returned by ingest on every upload as `names` ("magic<TAB>name" lines), so monitor EA v1.13+
--     uses the same names in Telegram and on its chart panel.
-- Deleting a row puts the strategy back on automatic detection.

create table if not exists public.strategy_names (
  login bigint not null references public.accounts(login) on delete cascade,
  magic bigint not null check (magic > 0),
  name text not null check (char_length(name) between 1 and 64 and name !~ '[[:cntrl:]]'),
  updated_at timestamptz not null default now(),
  primary key (login, magic)
);
alter table public.strategy_names enable row level security;
revoke all on table public.strategy_names from public, anon, authenticated;
