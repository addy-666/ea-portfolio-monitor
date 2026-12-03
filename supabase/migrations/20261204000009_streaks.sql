-- Account-level closed trade win/loss streaks across full stored history (public.trades).
-- Ignores break-even trades (net = 0) and computes max consecutive wins, max consecutive
-- losses, and the current active streak (> 0 for wins, < 0 for losses, 0 if none).

create or replace function public.get_streaks(p_login bigint)
returns table(max_win int, max_loss int, cur_streak int, total_trades bigint)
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
  all_cnt as (
    select count(*)::bigint as n from public.trades where login = p_login
  )
  select
    coalesce(max(len) filter (where s = 1), 0)::int as max_win,
    coalesce(max(len) filter (where s = -1), 0)::int as max_loss,
    coalesce((select (s * len)::int from runs order by last_rn desc limit 1), 0)::int as cur_streak,
    (select n from all_cnt) as total_trades
  from runs;
$$;

revoke all on function public.get_streaks(bigint) from public, anon, authenticated;
grant execute on function public.get_streaks(bigint) to service_role;
