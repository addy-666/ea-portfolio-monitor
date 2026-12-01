-- Fix prune_old_points() for UTC determinism and unaligned minute timestamps:
-- Uses epoch-based UTC buckets (independent of session TimeZone) and keeps 1 point
-- per 15-min UTC bucket (equity_points) / 1-hour UTC bucket (strategy_points),
-- preferring exact :00/:15/:30/:45 and :00 UTC marks when present.

create or replace function public.prune_old_points()
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  delete from public.equity_points ep
  using (
    select login, ts,
           row_number() over (
             partition by login, floor(extract(epoch from ts) / 900)::bigint
             order by ((floor(extract(epoch from ts))::bigint % 900) = 0) desc, ts asc
           ) as rn
    from public.equity_points
    where ts < now() - interval '30 days'
  ) d
  where ep.login = d.login and ep.ts = d.ts and d.rn > 1;

  delete from public.strategy_points sp
  using (
    select login, magic, ts,
           row_number() over (
             partition by login, magic, floor(extract(epoch from ts) / 3600)::bigint
             order by ((floor(extract(epoch from ts))::bigint % 3600) = 0) desc, ts asc
           ) as rn
    from public.strategy_points
    where ts < now() - interval '30 days'
  ) d
  where sp.login = d.login and sp.magic = d.magic and sp.ts = d.ts and d.rn > 1;

  delete from public.alerts where ts < now() - interval '180 days';
end;
$$;

revoke all on function public.prune_old_points() from public, anon, authenticated;
grant execute on function public.prune_old_points() to service_role;

create extension if not exists pg_cron;
select cron.schedule('pm-prune-old-points', '17 3 * * *', 'select public.prune_old_points()');
