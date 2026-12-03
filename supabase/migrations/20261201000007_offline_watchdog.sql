-- Server-side offline watchdog.
-- The EA sends its own Telegram alerts, so when the VPS, the MT5 terminal or the monitor EA dies,
-- nothing is left to say so. This job runs inside Supabase every 2 minutes, looks at when each
-- account last uploaded (live_state.updated_at) and sends Telegram itself:
--   * OFFLINE      once, when an account has not uploaded for watchdog_offline_min minutes
--   * STILL OFFLINE every watchdog_remind_min minutes after that (0 = no reminders)
--   * back online  when uploads resume (with the approximate downtime)
-- Offline / back-online events are also written to public.alerts so the dashboard shows them.
-- Accounts silent for more than watchdog_max_days are treated as retired (no messages).
--
-- Telegram credentials live in Supabase Vault (encrypted), never in a table or in this file:
--   secret name pm_tg_bot_token  - bot token from @BotFather
--   secret name pm_tg_chat_id    - chat / group / channel id
-- They are set from the dashboard's Admin panel (watchdog_set_telegram) or in the SQL editor:
--   select vault.create_secret('<token>', 'pm_tg_bot_token');
--   select vault.create_secret('<chat id>', 'pm_tg_chat_id');
-- HTTP goes out through pg_net (asynchronous; results land in net._http_response for ~6 h).

create extension if not exists pg_net;

-- per-account mute switch (Admin panel)
alter table public.accounts add column if not exists watch boolean not null default true;

create table if not exists public.watchdog_state (
  login bigint primary key references public.accounts(login) on delete cascade,
  status text not null check (status in ('online', 'offline')),
  since timestamptz not null,       -- online: first check that saw it online; offline: last upload before the gap
  last_notified timestamptz,        -- last Telegram/alert for this outage (null = none sent yet)
  notify_count int not null default 0,
  last_request_id bigint,           -- pg_net request id of the last Telegram message
  checked_at timestamptz not null default now()
);
alter table public.watchdog_state enable row level security;
revoke all on table public.watchdog_state from public, anon, authenticated;

insert into public.config (key, value) values
  ('watchdog_offline_min', '10'),
  ('watchdog_remind_min', '240'),
  ('watchdog_max_days', '7')
on conflict (key) do nothing;

-- integer setting from public.config with a fallback
create or replace function public.pm_cfg_int(p_key text, p_default int)
returns int language sql stable set search_path = public as $$
  select coalesce((select case when value ~ '^\s*-?\d{1,9}\s*$' then trim(value)::int end
                   from public.config where key = p_key), p_default);
$$;

-- "12 min", "3h 05m", "2d 4h"
create or replace function public.pm_fmt_dur(p interval)
returns text language sql immutable as $$
  select case
    when s >= 86400 then (s / 86400) || 'd ' || ((s % 86400) / 3600) || 'h'
    when s >= 3600  then (s / 3600) || 'h ' || lpad(((s % 3600) / 60)::text, 2, '0') || 'm'
    else greatest(1, s / 60) || ' min' end
  from (select greatest(0, floor(extract(epoch from p)))::bigint as s) x;
$$;

-- Queue one Telegram message. Returns the pg_net request id, or null when Telegram is not set up.
-- SECURITY DEFINER because it reads Vault; nobody but the owner may call it directly.
create or replace function public.pm_telegram_send(p_text text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tok text; v_chat text;
begin
  select decrypted_secret into v_tok  from vault.decrypted_secrets where name = 'pm_tg_bot_token' limit 1;
  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'pm_tg_chat_id'   limit 1;
  v_tok := nullif(trim(v_tok), ''); v_chat := nullif(trim(v_chat), '');
  if v_tok is null or v_chat is null or coalesce(p_text, '') = '' then return null; end if;
  return net.http_post(
    url     := 'https://api.telegram.org/bot' || v_tok || '/sendMessage',
    body    := jsonb_build_object('chat_id', v_chat, 'text', left(p_text, 4000), 'disable_web_page_preview', true),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000);
end;
$$;

-- The check itself (pg_cron, every 2 minutes). Returns the number of messages queued.
create or replace function public.watchdog_check()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_off  interval := make_interval(mins => greatest(3, public.pm_cfg_int('watchdog_offline_min', 10)));
  v_rem  int      := greatest(0, public.pm_cfg_int('watchdog_remind_min', 240));
  v_max  interval := make_interval(days => greatest(1, public.pm_cfg_int('watchdog_max_days', 7)));
  r record;
  v_age interval; v_who text; v_last text; v_req bigint; v_n int := 0;
begin
  for r in
    select a.login, coalesce(nullif(trim(a.label), ''), nullif(trim(a.company), ''), '') as lbl, a.watch,
           l.updated_at as last_upd, w.status, w.since, w.last_notified, w.notify_count
    from public.accounts a
    join public.live_state l on l.login = a.login
    left join public.watchdog_state w on w.login = a.login
  loop
    v_age  := now() - r.last_upd;
    v_who  := 'Account #' || r.login || case when r.lbl <> '' then ' (' || r.lbl || ')' else '' end;
    v_last := to_char(r.last_upd at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC';
    v_req  := null;

    if v_age >= v_off then
      if r.status is distinct from 'offline' then
        -- just went offline
        if r.watch and v_age < v_max then
          v_req := public.pm_telegram_send(chr(128680) || ' MONITOR OFFLINE' || chr(10) || v_who || chr(10) ||
                   'No upload for ' || public.pm_fmt_dur(v_age) || ' (last at ' || v_last || ').' || chr(10) ||
                   'The VPS, the MT5 terminal or the monitor EA may be down - check it now.');
          insert into public.alerts (login, ts, level, text, dedupe_key)
          values (r.login, now(), 'crit',
                  'Monitor offline: no upload for ' || public.pm_fmt_dur(v_age) || ' (server watchdog) - the VPS, terminal or monitor EA may be down',
                  'wd:off:' || floor(extract(epoch from r.last_upd))::bigint)
          on conflict (login, dedupe_key) do nothing;
          v_n := v_n + 1;
        end if;
        insert into public.watchdog_state as w (login, status, since, last_notified, notify_count, last_request_id, checked_at)
        values (r.login, 'offline', r.last_upd,
                case when r.watch and v_age < v_max then now() end,
                case when r.watch and v_age < v_max then 1 else 0 end, v_req, now())
        on conflict (login) do update set status = excluded.status, since = excluded.since,
          last_notified = excluded.last_notified, notify_count = excluded.notify_count,
          last_request_id = coalesce(excluded.last_request_id, w.last_request_id), checked_at = now();

      elsif r.watch and v_rem > 0 and v_age < v_max
            and now() - coalesce(r.last_notified, '-infinity'::timestamptz) >= make_interval(mins => v_rem) then
        -- still offline: reminder (Telegram only)
        v_req := public.pm_telegram_send(chr(9200) || ' STILL OFFLINE' || chr(10) || v_who || chr(10) ||
                 'No upload for ' || public.pm_fmt_dur(v_age) || ' (last at ' || v_last || ').');
        update public.watchdog_state set last_notified = now(), notify_count = notify_count + 1,
          last_request_id = coalesce(v_req, last_request_id), checked_at = now()
        where login = r.login;
        v_n := v_n + 1;
      else
        update public.watchdog_state set checked_at = now() where login = r.login;
      end if;

    else
      if r.status = 'offline' then
        -- uploads resumed; only announce it if the outage itself was announced
        if r.notify_count > 0 then
          v_req := public.pm_telegram_send(chr(9989) || ' Monitor back online' || chr(10) || v_who || chr(10) ||
                   'Uploads resumed after about ' || public.pm_fmt_dur(r.last_upd - r.since) || ' offline.');
          insert into public.alerts (login, ts, level, text, dedupe_key)
          values (r.login, now(), 'info',
                  'Monitor back online after about ' || public.pm_fmt_dur(r.last_upd - r.since) || ' (server watchdog)',
                  'wd:on:' || floor(extract(epoch from r.since))::bigint)
          on conflict (login, dedupe_key) do nothing;
          v_n := v_n + 1;
        end if;
        update public.watchdog_state set status = 'online', since = now(), last_notified = null, notify_count = 0,
          last_request_id = coalesce(v_req, last_request_id), checked_at = now()
        where login = r.login;
      elsif r.status is null then
        insert into public.watchdog_state (login, status, since, checked_at)
        values (r.login, 'online', now(), now())
        on conflict (login) do nothing;
      else
        update public.watchdog_state set checked_at = now() where login = r.login;
      end if;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Admin: store / replace the Telegram bot token and chat id in Vault.
create or replace function public.watchdog_set_telegram(p_token text, p_chat text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if coalesce(trim(p_token), '') = '' or coalesce(trim(p_chat), '') = '' then
    raise exception 'token and chat id are required';
  end if;
  select id into v_id from vault.secrets where name = 'pm_tg_bot_token' limit 1;
  if v_id is null then perform vault.create_secret(trim(p_token), 'pm_tg_bot_token', 'Telegram bot token (offline watchdog)');
  else perform vault.update_secret(v_id, trim(p_token)); end if;
  v_id := null;
  select id into v_id from vault.secrets where name = 'pm_tg_chat_id' limit 1;
  if v_id is null then perform vault.create_secret(trim(p_chat), 'pm_tg_chat_id', 'Telegram chat id (offline watchdog)');
  else perform vault.update_secret(v_id, trim(p_chat)); end if;
end;
$$;

-- Admin: send a test message; remembers the request id so watchdog_status can show the result.
create or replace function public.watchdog_test()
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare v_req bigint; v_cnt int;
begin
  select count(*) into v_cnt from public.accounts where watch;
  v_req := public.pm_telegram_send(chr(9989) || ' Watchdog test' || chr(10) ||
           'Telegram from the Supabase offline watchdog is working.' || chr(10) ||
           v_cnt || ' account(s) watched; alert after ' || public.pm_cfg_int('watchdog_offline_min', 10) || ' min without an upload.');
  if v_req is not null then
    insert into public.config (key, value) values ('watchdog_last_test_req', v_req::text)
    on conflict (key) do update set value = excluded.value;
  end if;
  return v_req;
end;
$$;

-- Admin: settings, Telegram status (never the secrets) and per-account state.
create or replace function public.watchdog_status()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_tg boolean; v_test bigint; v_res jsonb;
begin
  select count(*) = 2 into v_tg from vault.secrets where name in ('pm_tg_bot_token', 'pm_tg_chat_id');
  v_test := public.pm_cfg_int('watchdog_last_test_req', 0);
  select jsonb_build_object(
    'telegram_configured', v_tg,
    'offline_min', public.pm_cfg_int('watchdog_offline_min', 10),
    'remind_min',  public.pm_cfg_int('watchdog_remind_min', 240),
    'max_days',    public.pm_cfg_int('watchdog_max_days', 7),
    'cron_active', exists (select 1 from cron.job where jobname = 'pm-watchdog' and active),
    'last_run',    (select max(checked_at) from public.watchdog_state),
    'last_test',   (select jsonb_build_object('status_code', status_code, 'timed_out', timed_out,
                           'error', coalesce(error_msg, case when status_code <> 200 then left(content, 200) end),
                           'at', created)
                    from net._http_response where id = v_test),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'login', a.login, 'watch', a.watch, 'last_upload', l.updated_at,
               'status', w.status, 'since', w.since, 'last_notified', w.last_notified,
               'notify_count', coalesce(w.notify_count, 0),
               'last_tg_status', (select status_code from net._http_response where id = w.last_request_id))
             order by a.login)
      from public.accounts a
      left join public.live_state l on l.login = a.login
      left join public.watchdog_state w on w.login = a.login), '[]'::jsonb)
  ) into v_res;
  return v_res;
end;
$$;

revoke all on function public.pm_cfg_int(text, int)            from public, anon, authenticated;
revoke all on function public.pm_fmt_dur(interval)             from public, anon, authenticated;
revoke all on function public.pm_telegram_send(text)           from public, anon, authenticated, service_role;
revoke all on function public.watchdog_check()                 from public, anon, authenticated;
revoke all on function public.watchdog_set_telegram(text, text) from public, anon, authenticated;
revoke all on function public.watchdog_test()                  from public, anon, authenticated;
revoke all on function public.watchdog_status()                from public, anon, authenticated;
grant execute on function public.pm_cfg_int(text, int)            to service_role;
grant execute on function public.pm_fmt_dur(interval)             to service_role;
grant execute on function public.watchdog_check()                 to service_role;
grant execute on function public.watchdog_set_telegram(text, text) to service_role;
grant execute on function public.watchdog_test()                  to service_role;
grant execute on function public.watchdog_status()                to service_role;

-- every 2 minutes (cron.schedule with an existing name replaces that job)
select cron.schedule('pm-watchdog', '*/2 * * * *', 'select public.watchdog_check()');
