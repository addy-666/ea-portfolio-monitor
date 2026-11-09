-- EA Portfolio Monitor - base schema.
-- All tables have RLS enabled with NO policies: anon/authenticated keys can read nothing.
-- Only the two edge functions (service role) touch the data; they check their own tokens.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.config (key text primary key, value text not null);

create table if not exists public.accounts (
  login bigint primary key,
  server text, company text, currency text, name text,
  srv_offset int default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.live_state (
  login bigint primary key references public.accounts(login) on delete cascade,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.equity_points (
  login bigint not null, ts timestamptz not null,
  balance double precision, equity double precision, flt double precision,
  primary key (login, ts)
);

create table if not exists public.strategy_points (
  login bigint not null, magic bigint not null, ts timestamptz not null,
  real_all double precision, flt double precision, eq double precision, pos int,
  primary key (login, magic, ts)
);

create table if not exists public.trades (
  login bigint not null, pos_id bigint not null,
  magic bigint, strategy text, symbol text, dir smallint, lots double precision,
  open_time timestamptz, close_time timestamptz, close_day date,
  open_px double precision, close_px double precision,
  net double precision, mae double precision, mfe double precision, hold_sec int,
  primary key (login, pos_id)
);
create index if not exists trades_login_close_idx on public.trades (login, close_time desc);
create index if not exists trades_login_magic_idx on public.trades (login, magic, close_time);

create table if not exists public.alerts (
  id bigserial primary key, login bigint, ts timestamptz not null default now(),
  level text, text text
);
create index if not exists alerts_login_ts_idx on public.alerts (login, ts desc);

alter table public.config          enable row level security;
alter table public.accounts        enable row level security;
alter table public.live_state      enable row level security;
alter table public.equity_points   enable row level security;
alter table public.strategy_points enable row level security;
alter table public.trades          enable row level security;
alter table public.alerts          enable row level security;

-- Bucketed equity curve (last value per bucket + lowest equity inside the bucket)
create or replace function public.get_equity(p_login bigint, p_since timestamptz, p_bucket int)
returns table(ts timestamptz, balance double precision, equity double precision, eq_min double precision, flt double precision)
language sql stable set search_path = public as $$
  select to_timestamp(b * p_bucket) as ts,
         (array_agg(balance order by e.ts desc))[1],
         (array_agg(equity  order by e.ts desc))[1],
         min(equity),
         (array_agg(flt     order by e.ts desc))[1]
  from (select floor(extract(epoch from ep.ts) / p_bucket)::bigint as b, ep.*
        from equity_points ep where ep.login = p_login and ep.ts >= p_since) e
  group by b order by b;
$$;

create or replace function public.get_strategy_curve(p_login bigint, p_since timestamptz, p_bucket int)
returns table(magic bigint, ts timestamptz, real_all double precision, flt double precision, eq double precision, eq_min double precision)
language sql stable set search_path = public as $$
  select magic, to_timestamp(b * p_bucket),
         (array_agg(real_all order by s.ts desc))[1],
         (array_agg(flt      order by s.ts desc))[1],
         (array_agg(eq       order by s.ts desc))[1],
         min(eq)
  from (select floor(extract(epoch from sp.ts) / p_bucket)::bigint as b, sp.*
        from strategy_points sp where sp.login = p_login and sp.ts >= p_since) s
  group by magic, b order by magic, b;
$$;

create or replace function public.get_daily(p_login bigint, p_since date)
returns table(day date, magic bigint, net double precision, n bigint, wins bigint)
language sql stable set search_path = public as $$
  select close_day, magic, sum(net), count(*), count(*) filter (where net > 0)
  from trades where login = p_login and close_day >= p_since
  group by close_day, magic order by close_day;
$$;

create or replace function public.get_period_stats(p_login bigint, p_since timestamptz)
returns table(magic bigint, strategy text, n bigint, wins bigint, losses bigint, gross_win double precision, gross_loss double precision,
              net double precision, avg_hold double precision, avg_mae double precision, worst_mae double precision, best double precision, worst double precision, lots double precision)
language sql stable set search_path = public as $$
  select magic, (array_agg(strategy order by close_time desc))[1], count(*),
         count(*) filter (where net > 0), count(*) filter (where net < 0),
         coalesce(sum(net) filter (where net > 0),0), coalesce(-sum(net) filter (where net < 0),0),
         sum(net), avg(hold_sec), avg(mae), min(mae), max(net), min(net), sum(lots)
  from trades where login = p_login and close_time >= p_since
  group by magic;
$$;

revoke all on function public.get_equity(bigint, timestamptz, int)          from public, anon, authenticated;
revoke all on function public.get_strategy_curve(bigint, timestamptz, int)  from public, anon, authenticated;
revoke all on function public.get_daily(bigint, date)                       from public, anon, authenticated;
revoke all on function public.get_period_stats(bigint, timestamptz)         from public, anon, authenticated;
grant execute on function public.get_equity(bigint, timestamptz, int)         to service_role;
grant execute on function public.get_strategy_curve(bigint, timestamptz, int) to service_role;
grant execute on function public.get_daily(bigint, date)                      to service_role;
grant execute on function public.get_period_stats(bigint, timestamptz)        to service_role;
