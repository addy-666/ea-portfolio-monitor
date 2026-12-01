-- Multi-account per-account ingest tokens, read-only share links, account labels,
-- retention scan indexes, and defense-in-depth privilege revocations.

alter table public.accounts add column if not exists label text;

create table if not exists public.account_tokens (
  id uuid primary key default extensions.gen_random_uuid(),
  login bigint not null,
  label text not null default '',
  token_prefix text not null,
  token_hash text not null unique,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists account_tokens_login_idx on public.account_tokens (login);
alter table public.account_tokens enable row level security;

create table if not exists public.share_links (
  id uuid primary key default extensions.gen_random_uuid(),
  label text not null default '',
  token_prefix text not null,
  token_hash text not null unique,
  allowed_logins bigint[] not null,
  show_balances boolean not null default false,
  enabled boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  constraint share_links_allowed_logins_nonempty check (cardinality(allowed_logins) >= 1)
);
alter table public.share_links enable row level security;

create index if not exists equity_points_ts_idx on public.equity_points (ts);
create index if not exists strategy_points_ts_idx on public.strategy_points (ts);
create index if not exists alerts_ts_idx on public.alerts (ts);

revoke all on table
  public.config, public.accounts, public.live_state,
  public.equity_points, public.strategy_points, public.trades,
  public.alerts, public.account_tokens, public.share_links
from public, anon, authenticated;

create or replace function public.get_equity(p_login bigint, p_since timestamptz, p_bucket int)
returns table(ts timestamptz, balance double precision, equity double precision, eq_min double precision, flt double precision)
language sql stable set search_path = public as $$
  select to_timestamp(b * greatest(1, p_bucket)) as ts,
         (array_agg(balance order by e.ts desc))[1],
         (array_agg(equity  order by e.ts desc))[1],
         min(equity),
         (array_agg(flt     order by e.ts desc))[1]
  from (select floor(extract(epoch from ep.ts) / greatest(1, p_bucket))::bigint as b, ep.*
        from equity_points ep where ep.login = p_login and ep.ts >= p_since) e
  group by b order by b;
$$;

create or replace function public.get_strategy_curve(p_login bigint, p_since timestamptz, p_bucket int)
returns table(magic bigint, ts timestamptz, real_all double precision, flt double precision, eq double precision, eq_min double precision)
language sql stable set search_path = public as $$
  select magic, to_timestamp(b * greatest(1, p_bucket)),
         (array_agg(real_all order by s.ts desc))[1],
         (array_agg(flt      order by s.ts desc))[1],
         (array_agg(eq       order by s.ts desc))[1],
         min(eq)
  from (select floor(extract(epoch from sp.ts) / greatest(1, p_bucket))::bigint as b, sp.*
        from strategy_points sp where sp.login = p_login and sp.ts >= p_since) s
  group by magic, b order by magic, b;
$$;
