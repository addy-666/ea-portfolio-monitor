-- Account-level closed trade summary across full stored history (public.trades):
-- win/loss streaks (ignoring break-even net = 0), win/loss counts, and gross profit/loss totals.

create or replace function public.get_trade_summary(p_login bigint)
returns table(
  max_win int,
  max_loss int,
  cur_streak int,
  total_trades bigint,
  wins bigint,
  losses bigint,
  gross_win double precision,
  gross_loss double precision
)
language sql stable set search_path = public as $$
  with t as (
    select
      case when net > 0 then 1 else -1 end as s,
      row_number() over (order by close_time asc, pos_id asc) as rn
    from public.trades
    where login = p_login and net <> 0
  ),
  grp as (
    select rn, s,
           rn - row_number() over (partition by s order by rn asc) as gid
    from t
  ),
  runs as (
    select s, count(*)::int as len, max(rn) as last_rn
    from grp
    group by s, gid
  ),
  agg as (
    select
      count(*)::bigint as n,
      count(*) filter (where net > 0)::bigint as wins,
      count(*) filter (where net < 0)::bigint as losses,
      coalesce(sum(net) filter (where net > 0), 0)::double precision as gross_win,
      coalesce(-sum(net) filter (where net < 0), 0)::double precision as gross_loss
    from public.trades
    where login = p_login
  )
  select
    coalesce(max(len) filter (where s = 1), 0)::int as max_win,
    coalesce(max(len) filter (where s = -1), 0)::int as max_loss,
    coalesce((select (s * len)::int from runs order by last_rn desc limit 1), 0)::int as cur_streak,
    (select n from agg) as total_trades,
    (select wins from agg) as wins,
    (select losses from agg) as losses,
    (select gross_win from agg) as gross_win,
    (select gross_loss from agg) as gross_loss
  from runs;
$$;

revoke all on function public.get_trade_summary(bigint) from public, anon, authenticated;
grant execute on function public.get_trade_summary(bigint) to service_role;
