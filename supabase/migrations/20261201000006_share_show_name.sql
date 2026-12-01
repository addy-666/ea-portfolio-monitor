-- Per-share-link toggle for showing the account holder's name (MT5 ACCOUNT_NAME).
-- Off by default: a share link only shows the name when the Master Admin switches it on.
alter table public.share_links add column if not exists show_name boolean not null default false;
