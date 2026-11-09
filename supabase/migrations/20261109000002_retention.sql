-- Keep the database small: thin out old high-resolution points (runs daily via pg_cron).
--   equity_points   : 1-min resolution for 30 days, then 15-min
--   strategy_points : 5-min resolution for 30 days, then hourly
--   alerts          : kept 180 days     (trades are kept forever - they are the record)
create or replace function public.prune_old_points()
returns void language sql security definer set search_path = public as $$
  delete from equity_points
   where ts < now() - interval '30 days' and (extract(minute from ts)::int % 15) <> 0;
  delete from strategy_points
   where ts < now() - interval '30 days' and extract(minute from ts)::int <> 0;
  delete from alerts where ts < now() - interval '180 days';
$$;
revoke all on function public.prune_old_points() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('pm-prune-old-points', '17 3 * * *', 'select public.prune_old_points()');
