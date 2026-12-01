# Changelog - EA Portfolio Monitor

Every change to this project is recorded here, newest first. Read this together with
[AGENT_CONTEXT.md](AGENT_CONTEXT.md) (how the system works) before changing anything.

## Rules for whoever changes this project (people and AI agents)

1. **Add an entry for every change** before you finish: what changed, why, which files, how it was
   verified, and what is deployed vs. only in the repo. Put new work under `## [Unreleased]` until it
   is deployed, then give it a version and date.
2. **Record every deployment** in the *Deployment log* at the bottom (what, where, version/ID, how
   it was checked). Never record secrets: no keys, tokens or passwords, only their prefixes at most.
3. **Never edit an applied migration.** Add a new numbered file in `supabase/migrations/` and note
   here whether it has been applied to the live database.
4. **Keep the three places in sync**: the repo, the live Supabase project, the live Vercel site.
   If they differ, say so in the *Current state* section.
5. Versions: the system version is `vMAJOR.MINOR` (this file). The EA has its own `#property version`
   (`1.xx`), and each edge function has a Supabase deploy version number. All three are listed below.

## Current state (2026-12-01)

| Part | Repo | Live |
|---|---|---|
| EA `mt5/PortfolioMonitor.mq5` | v1.12 (compiles, 0 errors / 0 warnings) | **v1.10** installed in the MT5 terminal; v1.12 still needs copying + compiling |
| Migrations | 0001-0006 | 0001-0006 applied (see deployment log; 0002 superseded by 0004) |
| `ingest` edge function | v1.3 code | deploy **v3**, matches repo |
| `dash` edge function | v1.3 code | deploy **v2**, matches repo |
| `admin` edge function | v1.3 code | deploy **v2**, matches repo |
| Dashboard `dashboard/` | v1.3 | Vercel production `dpl_HcaVPaMbwuGKGJnS2R6X4rvuEeBW`, byte-identical to repo (SHA1 checked) |
| Git | last commit `68d9272` (v1.0 + tooling) | v1.1, v1.2 and v1.3 are **not committed yet**; no git remote |

---

## [v1.3] - 2026-12-01 - share-link toggles, privacy mode, hardening, dashboard upgrade

### Added
- **Per-share-link "Holder name" switch** (`share_links.show_name`, default off), next to the existing
  *Balances / lots* switch. Both are on/off switches in the Admin share-links table and checkboxes when
  creating a link. Enforced server-side in `dash`. Files: migration `20261201000006_share_show_name.sql`,
  `supabase/functions/admin/index.ts`, `supabase/functions/dash/index.ts`, `dashboard/js/admin.js`,
  `dashboard/js/admin-actions.js`, `dashboard/index.html`.
- **Master Admin Privacy menu** (header): hide balances/lots and/or holder name on your own screen.
  Sends `redact=1` / `hide_name=1` to `dash`, which applies the same server-side redaction as a share
  link. Share links cannot loosen their settings with these parameters (only tighten). Saved in
  `localStorage` (`pm_priv_bal`, `pm_priv_name`).
- **Dashboard features**: strategy search (name / magic / symbol / EA) and status filter with a
  "x of y" count; CSV export for strategies, open positions and closed trades (cells starting with
  `= + - @` are prefixed with `'` against spreadsheet formula injection; UTF-8 BOM for Excel);
  "Show all" for closed trades beyond 400; manual refresh button; account line under the title
  (`#login · holder name · label`); status line for refresh problems.
- **Layout**: sticky top bar on desktop (static on phones), KPI grid 8 / 4 / 2 columns, sticky strategy
  name column in wide tables, short status labels with full text on hover, privacy popup spans the
  header on phones, print styles. No page-level horizontal scroll down to 360 px.

### Fixed - error handling
- **EA: a failed `HistorySelect` could permanently corrupt drawdown figures.** `FullRebuild()` reset all
  sums before reading history; on failure the next `Sample()` recorded a huge false drawdown and saved
  it to SQLite. Now it reads history first and leaves state untouched on failure; `CheckRollover()`
  only advances day/week/month keys after a successful rebuild (retried every second).
- **EA: starting before the terminal logs in** (`ACCOUNT_LOGIN == 0`) opened `PortfolioMonitor_0.sqlite`
  and pushed for login 0. It now waits on a 1 s timer and starts once the login is known
  (`OnInit` -> `StartMonitor()`).
- **EA: account not loaded yet.** Account/strategy drawdowns, money alerts, the day-start fallback and
  dashboard pushes now wait for `g_histOk && (balance > 0 || equity > 0)` (`g_acctReady`). Removed the
  old `g_peakAdj` seeding, which could hide the drawdown of an account that was never in profit.
- **EA: Telegram** message is kept for retry when the plain-text fallback hits a network error (was dropped).
- **Edge functions**: each handler is wrapped in a top-level `try/catch` returning JSON `500` with CORS
  headers (an escaped exception showed up in the browser only as a CORS error).
- **`dash`**: share viewers get a generic error instead of raw database messages; DB errors are logged.
- **`admin`**: share links are read with `select("*")` and the token hash is stripped (`publicShare()`),
  so the panel works before/after the `show_name` migration.
- **Dashboard**: 20 s timeout on every request (a hung request used to stop auto-refresh for good); last
  good data stays visible with "last good data Xs ago"; rendering errors are caught and reported; admin
  buttons are disabled while a request is in flight; switching to a `#share=` link closes the admin modal;
  two unescaped values (`s.status`, `a.level`) are now escaped.

### Changed
- EA version `1.11` -> `1.12`.
- `tools/mock_dash_api.py`: share link has `show_name`; supports admin `redact=1` / `hide_name=1`.

### Verified
- Real `dash` + `admin` code run under Node with an in-memory fake database and driven from the browser
  (all privacy combinations, share cannot loosen, 401/403 paths, switch toggling). Crash paths return JSON
  500 with CORS; share viewers never see DB error text. Dashboard checked at 1440, 1280, 375 and 360 px.
  EA compiled with MetaEditor64: 0 errors, 0 warnings.
- **Not verified**: the new EA start-up/rollover guards in a live terminal; anything needing the real
  Master Admin key or a real share token against the live backend.

---

## [v1.2] - 2026-12-01 - audit fixes

### Fixed
- **Duplicate alerts**: the EA re-sends its alert queue until it gets HTTP 200, so a partly failed or
  timed-out push stored alerts twice. `ingest` now computes `dedupe_key = sha256(utc_ts|level|text)` and
  upserts on `(login, dedupe_key)` with `ignoreDuplicates`. Migration `20261201000005_alert_dedupe_net_deposits.sql`.
- **Trade history never re-uploaded** after "Delete account" or moving to a new Supabase project: `ingest`
  returns `trades_through` (newest stored close time, broker-server epoch, `0` = none). The EA (v1.11)
  rewinds its persisted upload cursor and re-sends when the backend is more than 6 h behind (margin for
  broker DST changes).
- **Share-link alert scrubbing** only knew 10 currency codes; now any `<3-letter code> 1,234.56` is hidden.
- **Share links exposed the account holder's name** (in v1.3 this became a per-link switch, default off).
- **Deposits/withdrawals counted as P&L/drawdown** in the dashboard drawdown chart and share-link returns.
  `equity_points.net_dep` stores cumulative net deposits; `get_equity` returns `net_dep` and `adj_min`;
  `dash` and `render-charts.js` compute deposit-adjusted returns/drawdown (same definition as the EA).
  Rows from before the column existed are filled from the first known value.

### Docs
- AGENT_CONTEXT.md: corrected the stale "dashboard is one file" description; README security/definitions.

---

## [v1.1] - 2026-11-30 - multi-account, per-account tokens, share links (was uncommitted)

- Per-account ingest tokens (`account_tokens`), read-only share links (`share_links`, scoped to logins,
  optional expiry, server-side balance redaction), account labels, `REVOKE ALL` on tables, curve RPC
  guards. Migration `20261130000003_multi_account_shares.sql`.
- New `admin` edge function (Master Admin only) for tokens, share links, labels, account deletion.
- Retention rewritten: `20261130000004_retention_fix.sql` (UTC epoch buckets, `security invoker`,
  `pg_cron` job `pm-prune-old-points` at `17 3 * * *`), superseding `20261109000002_retention.sql`.
- Dashboard split into `index.html` + `styles.css` + `js/*.js`; Master Admin modal; `#share=` view.
- EA v1.10: orphan alerts for newly discovered magics, immediate chart scan on new magic,
  `SymbolDigits()` fallback, URL/token trimming, WebRequest whitelist hint uses the configured host.
- New Supabase project `nliyfpizsvrypakkiart` (replaced `wqihbfdkezdnyauwyprk`).

## [v1.0] - 2026-11-09 - initial release (commits ec229e2 .. 68d9272)

- MT5 monitor EA (auto-discovery by chart scan + magic numbers, per-strategy/account stats, Telegram
  reports/alerts, chart panel, SQLite state), Supabase `ingest` + `dash`, static dashboard, retention job,
  token script, local runner, AGENT_CONTEXT.md, local mocks.

---

## Deployment log

| When (UTC) | What | Where | Result / check |
|---|---|---|---|
| 2026-11-30 | Migrations `init`, `enable_pg_cron`, `multi_account_shares` (MCP versions 20261130205420/205449/205533) | Supabase `nliyfpizsvrypakkiart` | applied |
| 2026-11-30 | `ingest` v2, `dash` v1, `admin` v1 (v1.1 code) | Supabase | tested live end-to-end (see AGENT_CONTEXT §10) |
| 2026-12-01 14:43 | Dashboard v1.1 | Vercel `dpl_E1SRDWYicoqg6tK3Fqi5WppEHTih` | production (now superseded; rollback candidate) |
| 2026-12-01 | `20261130000004_retention_fix.sql` | Supabase SQL Editor (by owner) | `pm-prune-old-points` cron job present |
| 2026-12-01 16:15 | Migration `alert_dedupe_net_deposits` (= file 0005, MCP version 20261201161555) | Supabase | columns, unique index, new `get_equity` signature (service_role only) verified |
| 2026-12-01 16:16 | Migration `share_show_name` (= file 0006, MCP version 20261201161608) | Supabase | `share_links.show_name boolean not null default false` verified |
| 2026-12-01 16:21 | `ingest` v3 (v1.3 code) | Supabase | 401 + CORS on bad/missing token; a live EA push at 16:22 stored `net_dep` |
| 2026-12-01 16:22 | `dash` v2, `admin` v2 (v1.3 code) | Supabase | 401 + CORS on bad/missing token; `OPTIONS` 200 |
| 2026-12-01 16:32 | Dashboard v1.3 preview | Vercel `dpl_AY4exuCyTFew8dywZkCKvoiEP5sF` | all 16 file SHA1s match the repo |
| 2026-12-01 16:33 | Dashboard v1.3 production | Vercel `dpl_HcaVPaMbwuGKGJnS2R6X4rvuEeBW` at ea-portfolio-monitor.vercel.app | served files byte-identical to repo; security headers present; live API reachable cross-origin (401 on invalid key) |

### How to deploy (as done above)
- **Migrations**: Supabase MCP `apply_migration` or the SQL Editor. Avoid `supabase db push`: the remote
  migration history uses MCP version numbers, not the local file names.
- **Edge functions**: Supabase MCP `deploy_edge_function` (or `supabase functions deploy <name> --no-verify-jwt`),
  always with `verify_jwt = false` (the functions check their own tokens). Order: migrations first.
- **Dashboard**: the Vercel project is not connected to Git. Upload `dashboard/` (files at the project root)
  as a preview deployment, compare `list_deployment_files` SHA1s with `sha1sum` of the local files, then
  create the production deployment from the same SHA1s. Roll back with Vercel's "Promote" on an older deployment.
- **EA**: copy `mt5/PortfolioMonitor.mq5` to the terminal's `MQL5/Experts/`, compile in MetaEditor (F7),
  keep `.ex5` out of git.
