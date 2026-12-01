-- 1) Idempotent alerts: the EA re-sends its alert queue until it gets HTTP 200, so a retried
--    snapshot must not store the same alert twice. ingest computes dedupe_key = sha256(ts|level|text)
--    and upserts with ON CONFLICT DO NOTHING. Older rows keep dedupe_key = null (nulls never collide).
alter table public.alerts add column if not exists dedupe_key text;
create unique index if not exists alerts_login_dedupe_uidx on public.alerts (login, dedupe_key);

-- 2) Deposit-adjusted equity curves: store the account's cumulative net deposits/withdrawals
--    (balance + credit + bonus operations) with every equity point, so charts and share-link
--    returns do not count cash flows as profit or drawdown.
alter table public.equity_points add column if not exists net_dep double precision;

-- get_equity gains two output columns, so it has to be dropped and recreated.
drop function if exists public.get_equity(bigint, timestamptz, int);
create function public.get_equity(p_login bigint, p_since timestamptz, p_bucket int)
returns table(ts timestamptz, balance double precision, equity double precision, eq_min double precision,
              flt double precision, net_dep double precision, adj_min double precision)
language sql stable set search_path = public as $$
  select to_timestamp(b * greatest(1, p_bucket)) as ts,
         (array_agg(balance order by e.ts desc))[1],
         (array_agg(equity  order by e.ts desc))[1],
         min(equity),
         (array_agg(flt     order by e.ts desc))[1],
         (array_agg(net_dep order by e.ts desc))[1],
         min(equity - net_dep)          -- lowest deposit-adjusted equity in the bucket (null rows ignored)
  from (select floor(extract(epoch from ep.ts) / greatest(1, p_bucket))::bigint as b, ep.*
        from equity_points ep where ep.login = p_login and ep.ts >= p_since) e
  group by b order by b;
$$;
revoke all on function public.get_equity(bigint, timestamptz, int) from public, anon, authenticated;
grant execute on function public.get_equity(bigint, timestamptz, int) to service_role;
