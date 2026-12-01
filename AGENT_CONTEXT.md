# AGENT_CONTEXT.md - EA Portfolio Monitor

> **Read this first if you are an AI agent picking up this project.** It is the complete hand-over:
> what the system is, why it was built this way, how every part works, the exact data contracts,
> the current deployment state, what is unverified, and what comes next.
> `README.md` is the human setup guide. This file is the engineering context.
> **[CHANGELOG.md](CHANGELOG.md) is the history**: every change, every deployment (with IDs), and the
> *Current state* table of what is in the repo vs. live. Read it next, and add an entry for every change you make.

Last updated: 2026-12-01 (v1.1, multi-account per-account ingest tokens, read-only share links, new Supabase deployment `nliyfpizsvrypakkiart`; v1.2 audit fixes: idempotent alerts, trade-history resync, deposit-adjusted curves, share-link privacy; v1.3: per-link show-name toggle, admin privacy mode, error-handling hardening, dashboard search/filter/CSV and responsive layout).

---

## 1. Purpose and the owner's requirements

The owner runs **many MT5 expert advisors (EAs) on Vantage live/demo accounts** (MetaTrader 5, hedging account) on a **Windows VPS (Webyne)**. They work as a solo "quant fund manager" and wanted one professional tool to:

1. **Track and monitor every EA's performance** and build statistics: per-strategy and account-level daily/weekly/monthly P&L, daily max, best float, worst float, account drawdown, "everything vital".
2. **Send a Telegram message every hour** with every bot's current status and position details at strategy level, plus alerts.
3. **Discover EAs automatically.** No manual list: bots added to or removed from charts must be picked up by themselves.
4. **Detect edge decay / failure mode.** For example, live drawdown going past a limit derived from the backtest means "stop the strategy". This is **deferred to phase 2** (the "edge-decay engine"); the owner will supply backtest reports first. See §12.
5. **Web dashboard** reading the same data, usable on a phone, supporting multiple MT5 accounts and **read-only share links** (optionally hiding balances/lots server-side).
6. **Portable codebase**, kept under git, deployable to any Supabase/Vercel account, following best practices.
7. **Light and resource-friendly.** It must never slow the trading EAs or the terminal.

Owner preferences to respect:
- Present trading or backtest results in terms of a **~$50,000 account** (dollar figures on $50k, with lot size and %).
- Time zone **IST (UTC+05:30)**. Telegram reports show IST time. P&L days follow **broker server midnight** (chosen by the owner).
- The owner's EAs include: ESCOBAR (BTCUSD, magic 9999), SatoriReplica / Satori MultiTrader (XAUUSD grid/DCA), VenusGridReplica / Dark Venus (XAUUSD grid), SpikeFadeEA (NAS100), SMC SCALPGAWD, HabibiHedgePyramid, ORB EAs and others. Several are **grid/basket EAs**, so worst floating P&L and basket depth matter more than per-trade stats.

---

## 2. Architecture

```
 MT5 terminal on Windows VPS                       Supabase (Postgres + Edge Functions)          Browser
┌──────────────────────────────┐  POST JSON 1/min  ┌───────────────────────────────────────┐ GET  ┌────────────────────┐
│ mt5/PortfolioMonitor.mq5     │ ────────────────► │ functions/ingest (per-account token)  │      │ dashboard/index.html│
│ (attached to ONE spare chart)│                   │ tables (RLS on, no policies, revoked) │◄──── │ static, no deps     │
│  • chart scan → EA names     │                   │ SQL fns get_equity/... (service_role) │      │ Master Admin +      │
│  • deal history → stats      │                   │ functions/dash   (admin or #share=)   │ ───► │ read-only #share=   │
│  • live positions 1/sec      │                   │ functions/admin  (Master Admin only)  │      │                     │
│  • SQLite state (Common/Files)│ ──► Telegram     └───────────────────────────────────────┘      └────────────────────┘
│  • chart panel               │     Bot API
└──────────────────────────────┘
```

Design decisions and the reasons for them:
- **A monitor EA, not an external script.** Only MQL5 inside the terminal can see chart attachments (`CHART_EXPERT_NAME`), and it gets real-time positions with zero setup.
- **One EA per account.** MT5 shows all positions of the logged-in account, so one instance sees everything. The chart scan only sees its own terminal, so all EAs for an account should run in the same terminal as that account's monitor. Multiple MT5 accounts push to the same Supabase backend using separate per-account `x-ingest-token`s.
- **Supabase Edge Functions as the only data access path.** All 9 tables have RLS enabled **with no policies** and explicit `REVOKE ALL` from `public, anon, authenticated`, so the anon/public key reads nothing. The functions use the service role and authenticate callers with **random tokens whose SHA-256 hashes** live in `public.config` (Master Admin), `public.account_tokens` (per-account ingest), and `public.share_links` (read-only shares).
- **Server-side balance redaction for shares.** When `share_links.show_balances = false`, `functions/dash` strips all dollar amounts, lot sizes, and sensitive alert values before sending JSON, replacing them with `%`-of-balance metrics.
- **Static dashboard with hand-rolled SVG charts** (no Chart.js and no framework) keeps it lightweight with no build step, so it can be hosted anywhere or opened from disk.
- **Incremental history processing.** It is the main performance safeguard (see §4.9).

---

## 3. Repository map

| Path | Purpose |
|---|---|
| `mt5/PortfolioMonitor.mq5` | The monitor EA (v1.12). Single file (~1,800 lines); only include is `<Generic\HashMap.mqh>` (MT5 standard library). |
| `supabase/migrations/20261109000001_init.sql` | Base tables (`config`, `accounts`, `live_state`, `equity_points`, `strategy_points`, `trades`, `alerts`), indexes, RLS, and query functions `get_equity`, `get_strategy_curve`, `get_daily`, `get_period_stats` (execute granted to `service_role` only). |
| `supabase/migrations/20261109000002_retention.sql` | Initial retention draft (superseded by `20261130000004_retention_fix.sql`). |
| `supabase/migrations/20261130000003_multi_account_shares.sql` | Adds `accounts.label`, `account_tokens`, `share_links`, retention `ts` indexes, `REVOKE ALL` on tables, and `greatest(1, p_bucket)` guards on curve RPCs. |
| `supabase/migrations/20261130000004_retention_fix.sql` | UTC-deterministic epoch-bucketed `prune_old_points()` (`security invoker`, `set search_path = public`) + `pg_cron` job `pm-prune-old-points` (`17 3 * * *`). |
| `supabase/migrations/20261201000005_alert_dedupe_net_deposits.sql` | `alerts.dedupe_key` + unique `(login, dedupe_key)` (idempotent alert ingest), `equity_points.net_dep`, and `get_equity` recreated with extra `net_dep` / `adj_min` outputs (deposit-adjusted curves). |
| `supabase/migrations/20261201000006_share_show_name.sql` | `share_links.show_name boolean not null default false` (per-link toggle for the account holder name). |
| `supabase/functions/ingest/index.ts` | Receives EA snapshots; validates per-account `x-ingest-token` against `account_tokens` and enforces `tokRow.login === login` (`403` on mismatch). |
| `supabase/functions/dash/index.ts` | Read API for the dashboard; accepts Master Admin key (`config.dash_token_sha256`) or `share_links` token (scoped to `allowed_logins`, optional server-side `redactResponse()`). |
| `supabase/functions/admin/index.ts` | Master Admin API (`config.dash_token_sha256` only; share tokens get `401`) for managing per-account ingest tokens, share links, account labels, and account deletion. |
| `supabase/config.toml` | Supabase CLI config (`project_id = "nliyfpizsvrypakkiart"`, `verify_jwt = false` for `ingest`, `dash`, `admin`). |
| `dashboard/index.html`, `dashboard/styles.css`, `dashboard/js/*.js` | Dashboard markup, styles and plain-JS modules (state, API, SVG charts, renderers, Master Admin modal, read-only `#share=` view), loaded with classic `<script>` tags, no build step. |
| `dashboard/config.js` | Default `apiBase` (`https://nliyfpizsvrypakkiart.supabase.co/functions/v1`) and `refreshSeconds` (`30`). |
| `dashboard/vercel.json` | Static hosting headers (`noindex`, `nosniff`, `no-referrer`, `DENY` framing). |
| `scripts/new-tokens.sh` | Generates a Master Admin key (and optionally a per-account ingest token SQL snippet). |
| `scripts/serve-dashboard.sh` | Serves the dashboard on http://localhost:8080 with python3. |
| `tools/mock_dash_api.py` | Mock `dash` + `admin` API plus static server with realistic fake data, for dashboard development (key `test`, or `share` for redacted `%` mode). |
| `tools/mock_postgrest.py` | Minimal PostgREST stand-in for `account_tokens` + writes to run `ingest` locally under Deno (token `tok123`, login `12345678`). |
| `tools/sample_ingest_payload.json` | Example EA payload (contract reference). |
| `AGENT_CONTEXT.md` | This file - full engineering hand-over for AI agents / developers. |
| `CHANGELOG.md` | Versioned history of every change and every deployment, plus the repo-vs-live state table. Update it with every change. |
| `README.md` | Human setup guide (Supabase, Vercel, Telegram, MT5), definitions, security, performance. |

---

## 4. The EA - `mt5/PortfolioMonitor.mq5`

### 4.1 Inputs
| Group | Input | Default | Meaning |
|---|---|---|---|
| Telegram | `InpTgToken` | "" | Bot token (BotFather). Empty means Telegram is off. |
| | `InpTgChatId` | "" | Chat ID (user, group or channel). |
| | `InpReportEveryMin` | 60 | Status report interval, aligned to the clock in the display time zone (0 = off). |
| | `InpTzOffsetMin` | 330 | Display time zone vs GMT (IST). Used only for display and report scheduling. |
| | `InpDailyReport` / `InpWeeklyReport` / `InpMonthlyReport` | true | Period reports at broker rollover. |
| | `InpMsgOnClose` | false | One message per close burst per strategy (grids would be noisy). |
| | `InpMaxPosLines` | 5 | Positions listed individually if a strategy has at most N; otherwise summarised per symbol and side. |
| Dashboard | `InpDashUrl` | `https://nliyfpizsvrypakkiart.supabase.co/functions/v1/ingest` | Change it when moving to another Supabase project. |
| | `InpDashToken` | "" | Per-account ingest token (`pm_ing_...`). Empty means no push. |
| | `InpPushSec` | 60 | Push interval. Drops to 3 s while a trade backlog is uploading. |
| Alerts | `InpDailyLossPct` | 3.0 | Once per day when day P&L ≤ −X% of day-start equity. |
| | `InpAcctDDPct` | 10.0 | Account drawdown from the (deposit-adjusted) equity peak. |
| | `InpStratFloatPct` | 3.0 | A strategy's float ≤ −X% of balance. |
| | `InpMarginLvlPct` | 300 | Margin level below X% (cooldown 30 min). |
| | `InpCooldownMin` | 60 | Cooldown for repeating threshold alerts. |
| Discovery | `InpNameOverrides` | "" | `magic=Name,magic=Name`. Highest priority naming. |
| | `InpHideIdleDays` | 30 | Hide stopped strategies idle longer than this from Telegram reports. |
| Panel | `InpShowPanel`, `InpPanelX/Y`, `InpFontSize` | true, 8, 20, 8 | On-chart table. |

### 4.2 Code layout (section banners `//====`)
`INPUTS` → `STRATEGY RECORD` (struct `SStrat`) → `GLOBALS` → `SMALL HELPERS` (`SymbolDigits`, `UrlOrigin`, time, formatting, JSON, emoji) → `STRATEGY REGISTRY` (`EnsureStrategy`, `SName`, `PF`, `WinRate`, `ParseOverrides`) → `DATABASE` (SQLite: `DbOpen`, `LoadState`, `SaveState`, `KvGet/KvSet`) → `OPEN POSITIONS` (`CollectPositions`, `UpdateExc`) → `HISTORY (incremental)` (`ApplyDeal`, `AddClosed`, `FullRebuild`, `IncrementalUpdate`, `ComputeSharpe`, `MergePeaks`) → `CHART SCAN + LINKING` (`ScanCharts`, `LinkStrategies`, `UpdateStatus`, `EaIsLinked`) → `TELEGRAM` (`QueueTg`, `TgSend`, `ProcessTg`) → `ALERTS` (`Notify`, `CheckAlerts`) → `ROLLOVER` (`CheckRollover`, `ResetDay`) → `SAMPLING` (`Sample`) → `REPORTS` (`BuildStatus`, `StrategyBlock`, `PositionLines`, `BuildPeriod`, `ProcessDeals`) → `DASHBOARD PUSH` (`StrategyJson`, `BuildPayload`, `Push`) → `CHART PANEL` (`Cell`, `DropCell`, `DrawPanel`, `OnChartEvent`) → `EVENT HANDLERS` (`OnInit`, `OnDeinit`, `OnTimer`, `OnTradeTransaction`).

### 4.3 Core data model
- **Strategy = one magic number.** `SStrat g_S[]` is indexed through `CHashMap<long,int> g_sIdx`. Magic 0 is "Manual trades".
- **Deals array** `g_dTime/g_dNet/g_dS` is time-ordered. `g_dS = -1` marks account-level fees/charges.
- **Positions from history** `g_pId/g_pS/g_pSym/g_pDir/g_pOpen/g_pClose/g_pIn/g_pOut/g_pInPx/g_pOutPx/g_pNet/g_pDone`, looked up via `g_pIdx`. A position's strategy comes from the **magic of its first (IN) deal**.
- **Closed list** `g_closed[]` holds position indices appended **in close-time order**.
- **Open positions** are snapshotted every second into `g_o*` arrays. `g_posSig` detects any open/close/partial change.
- **MAE/MFE** per position id: `g_xId/g_xMagic/g_xMae/g_xMfe/g_xDirty`, sampled every second and persisted in SQLite `pos_exc`.

### 4.4a v1.12 robustness
- **`FullRebuild()` is atomic**: it calls `HistorySelect` *before* resetting any sums and returns `false` (state untouched) on failure. `CheckRollover()` only advances the day/week/month keys after a successful rebuild, so a failed rollover is retried next second. Previously a failed `HistorySelect` zeroed every sum while persisted peaks stayed, so the next `Sample()` recorded a huge false drawdown and saved it to SQLite permanently.
- **`g_histOk` / `g_acctReady`**: strategy and account drawdowns, money-based alerts, the day-start fallback and dashboard pushes only run once history has loaded and balance/equity are non-zero. The day-start-equity fallback moved from `OnInit` into `Sample()`; the old `g_peakAdj` seeding was removed (it could lower a legitimate peak of 0 and hide the drawdown of an account that was never in profit).
- **Deferred start**: if `OnInit` runs before the terminal has logged in (`ACCOUNT_LOGIN == 0`, common when MT5 starts with the EA already on a chart) the monitor waits on a 1 s timer and calls `StartMonitor()` once the login is known, instead of opening `PortfolioMonitor_0.sqlite` and pushing for login 0.
- **Telegram**: when HTML is rejected and the plain-text retry hits a network error, the message stays queued (it used to be dropped).

### 4.4 Event flow & v1.10 fixes
- **`Sample()` & `UpdateStatus()`**: `UpdateStatus()` now triggers `ORPHAN` alerts even when `prev == ""` (newly discovered post-startup magic with open positions and no EA on any chart). To prevent false-positive orphan alerts when an EA is attached right before opening a trade (before the 10 s `ScanCharts()` cadence), `Sample()` runs `ScanCharts()` immediately when `g_initDone` and either `g_nS > nBefore` or a non-manual strategy newly has `pos > 0 && !attached && status != "ORPHAN"`.
- **`SymbolDigits(sym)`**: Returns `5` if `sym == ""` and uses 3-arg `SymbolInfoInteger(sym, SYMBOL_DIGITS, dgL)` returning `bool`, so missing/unknown symbols fall back to `5` while valid `0`-digit symbols keep `0` (used in `PriceStr` and `BuildPayload` for both open positions and closed trades).
- **`UrlOrigin(InpDashUrl)` & `Push()`**: Trims accidental leading/trailing whitespace on `InpDashUrl`/`InpDashToken` and dynamically logs the configured scheme+host in the `4014` WebRequest whitelist hint.

### 4.5 EA discovery and naming (`ScanCharts` + `LinkStrategies`)
- Charts are walked with `ChartFirst/ChartNext`; `ChartGetString(id, CHART_EXPERT_NAME)` gives the attached EA name. The monitor's own chart is skipped.
- Candidate matching order: `InpNameOverrides` (`config`) → single EA on symbol (`symbol`) → normalized comment match (`comment`) → magic within ±10 (`magic`) → unresolved `? (A / B)`.
- Statuses: `MANUAL`, `RUNNING`, `RUNNING?`, `ORPHAN` (critical alert once per episode), `STOPPED`. Attached EAs with no linked magic appear as Idle.

### 4.6 Definitions used in calculations
- **Float** = `POSITION_PROFIT + POSITION_SWAP`.
- **Deal net** = `PROFIT + SWAP + COMMISSION + FEE`.
- **Cash flows** (`BALANCE`, `CREDIT`, `BONUS`) are excluded from P&L.
- **Periods** use broker server time from `TimeTradeServer()`. Day = server midnight. Week = Monday 00:00. Month = day 1.
- **Account "Today"** = `(equity − depositsToday) − dayStartEquity`.
- **Account DD** uses deposit-adjusted equity: `adj = equity − netDeposits`. `ddPct = (peakAdj − adj)/(peakAdj + netDeposits)`.
- **Strategy DD** is on `rAll + flt`, % relative to current balance.
- **Sharpe** uses daily net P&L (weekdays + traded weekends), `mean/std·√252`, `n ≥ 10`.

### 4.7 Persistence (SQLite in `Common/Files/PortfolioMonitor_<login>.sqlite`)
- `kv(k,v)`, `strat(...)`, `pos_exc(pos_id, magic, mae, mfe)`, `eq_snap(ts, balance, equity, flt)`.

### 4.8 Telegram
- `WebRequest POST https://api.telegram.org/bot<token>/sendMessage`, HTML parse mode with plain-text fallback on HTTP 400, 3800-char split, 200-msg queue, 4014 backoff 120 s.

### 4.9 Performance safeguards
- Full `HistorySelect(0, now)` only at init, rollover, and every 6 h; incremental `lastDealTime − 60 s` otherwise.
- Geometric array growth (`GrowDeals`/`GrowPos`).
- Panel label cache (`CHashMap<string,string> g_cell`) avoiding synchronous `ObjectFind`/`ObjectGet`.
- Empty `OnTick`; timer-driven every 1 s (`ScanCharts` every 10 s except on new magic discovery).

---

## 5. Data contract: EA → `ingest`

`POST <InpDashUrl>`, headers `Content-Type: application/json`, `x-ingest-token: <pm_ing_...>`.
All times in the EA JSON are broker-server epoch seconds; `account.srv_offset` (seconds, rounded to 15 min) converts them: `utc = t − srv_offset`.
Response: `{"ok":true,"trades":n,"trades_through":t}`, or `401` (bad/disabled token), `400` (bad json/login), `403 {"error":"token_account_mismatch"}`, or `500 {"ok":false,"errors":[...]}`.
- `trades_through` = newest `close_time` stored for the login, as broker-server epoch seconds (`0` = none). If it is more than 6 h behind the EA's persisted upload cursor (`trade_cursor` in SQLite), the EA rewinds the cursor and re-sends history (covers "Delete account" in Admin and moving to a new Supabase project).
- Alerts are upserted on `(login, dedupe_key)` with `dedupe_key = sha256(utc_ts|level|text)`, so a snapshot the EA retries after a `500` or timeout never stores an alert twice.
- `acct.net_deposits` is stored as `equity_points.net_dep`.

---

## 6. Database (Supabase Postgres, schema `public`)

| Table | Key | Written by | Notes |
|---|---|---|---|
| `config(key,value)` | `key` | SQL / operator | `dash_token_sha256` (Master Admin key hash) |
| `accounts` | `login` | `ingest`, `admin` | `srv_offset`, `company`, `server`, `label`, `updated_at` |
| `account_tokens` | `id` (uuid) | `admin` | Per-account ingest tokens (`login`, `label`, `token_prefix`, `token_hash` unique, `enabled`, `last_used_at`) |
| `share_links` | `id` (uuid) | `admin` | Read-only share links (`label`, `token_prefix`, `token_hash` unique, `allowed_logins` `bigint[]`, `show_balances`, `show_name` (migration 0006, default false), `enabled`, `expires_at`, `last_used_at`) |
| `live_state(login, payload jsonb, updated_at)` | `login` | `ingest` | Full payload minus trades and alerts |
| `equity_points(login, ts, balance, equity, flt, net_dep)` | `(login, ts)` | `ingest` | 1/min; `net_dep` = cumulative deposits − withdrawals (null on rows before migration 0005) |
| `strategy_points(login, magic, ts, real_all, flt, eq, pos)` | `(login, magic, ts)` | `ingest` | When `snap5` |
| `trades(login, pos_id, ...)` | `(login, pos_id)` | `ingest` | `close_day` = broker calendar day |
| `alerts(id, login, ts, level, text, dedupe_key)` | `id`, unique `(login, dedupe_key)` | `ingest` | `dedupe_key` null on rows before migration 0005 |

SQL functions (granted to `service_role` only, `set search_path = public`):
- `get_equity(p_login, p_since, p_bucket)` → `ts, balance, equity, eq_min, flt, net_dep, adj_min` (`adj_min` = lowest `equity − net_dep` in the bucket)
- `get_strategy_curve(p_login, p_since, p_bucket)`
- `get_daily(p_login, p_since)`
- `get_period_stats(p_login, p_since)`
- `prune_old_points()` (`20261130000004_retention_fix.sql`): epoch-bucketed UTC retention keeping 1 row per 15-min bucket (`equity_points`) / 1-hour bucket (`strategy_points`) after 30 days, and deleting `alerts` older than 180 days, run daily via `pg_cron` (`17 3 * * *`).

---

## 7. Dashboard & Admin APIs

### `GET <apiBase>/dash?range=1d|7d|30d|90d|365d|all&login=<optional>&redact=1&hide_name=1`
Header `x-dash-token` accepts either:
1. Master Admin key (`config.dash_token_sha256`): `auth.role = "admin"`, full access to all accounts. Optional **privacy mode**: `redact=1` → `hide_balances = true`, `hide_name=1` → `hide_name = true` (the dashboard's **Privacy** menu sets these, e.g. for screen sharing).
2. Share link token (`share_links.token_hash`): `auth.role = "share"`, `auth.hide_balances = !share.show_balances`, `auth.hide_name = !share.show_name`, scoped to `allowed_logins` (`403` on disallowed login, `401` if disabled/expired). The query parameters can only tighten a share link (e.g. `redact=0` does nothing).

When `hide_name = true` the account holder's `name` is removed (from `accounts[]` and `live.payload.account`). When `hide_balances = true`, `redactResponse()` nulls all money/lot fields (including `net_dep`/`adj_min`), adds `*_pct` fields, adds `exposure[].bias`, `trades[].result`, and scrubs `$` / any `<3-letter code> 1,234.56` / `lots` substrings from `alerts`. `equity[].eq_ret_pct`, `bal_ret_pct` and `dd_pct` are deposit-adjusted (same definition as the EA's account DD).

Returns `{ server_time, auth: { role, label, hide_balances, hide_name }, login, accounts[], live, equity[], strategy_curve[], daily[], period_stats[], trades[], alerts[], errors[] }`. For share viewers `errors[]` is a generic notice; raw database messages are only logged server-side and shown to the Master Admin.

All three functions wrap their handler in a top-level `try/catch` that returns JSON `500` **with CORS headers** (an escaped exception would show up in the browser only as a CORS error).

### `GET/POST <apiBase>/admin`
Header `x-dash-token` accepts **ONLY** the Master Admin key (`share_links` tokens receive `401`).
- `GET`: returns `{ accounts, account_tokens, share_links }` (hashes never returned; `share_links` is read with `*` so the panel works before migration 0006).
- `POST` actions: `create_ingest_token`, `toggle_ingest_token`, `delete_ingest_token`, `update_account_label`, `delete_account`, `create_share_link` (`show_balances`, `show_name`, `expires_days`), `update_share_link` (any of `label`, `show_balances`, `show_name`, `enabled`, `allowed_logins`, `expires_days`), `delete_share_link`.

### Dashboard UI (`dashboard/index.html`, `styles.css`, `js/*.js`)
- **Login**: API base + Access key (Master Admin key or share token), stored in `localStorage` (`pm_api`, `pm_key`, `pm_range`, `pm_theme`, `pm_login`, `pm_priv_bal`, `pm_priv_name`). Opening `#share=<token>` or `?share=<token>` enters share mode without overwriting `localStorage` `pm_key` (`?share=` is rewritten to `#share=` via `history.replaceState`); supports `hashchange` (which also closes the admin modal).
- **Header**: sticky on desktop (static on phones), account line (`#login · holder name · label`), status chips, range buttons, manual refresh, **Privacy** menu (Master Admin only: hide balances/lots and/or holder name, enforced server-side), Admin, Theme, Log out.
- **Master Admin modal**: opened via **Admin** button (visible only when `auth.role === "admin"`). Share links have on/off switches for *Balances / lots* and *Holder name*; buttons are disabled while a request is in flight.
- **Strategies**: search (name / magic / symbol / EA), status filter, sortable columns, sticky name column, CSV export of the filtered rows. **Open positions** and **Closed trades** also export CSV (cells beginning with `= + - @` are prefixed with `'` against spreadsheet formula injection); trades show the latest 400 with a *Show all* toggle.
- **Resilience**: every request has a 20 s timeout; on failure the last good data stays on screen and a status line says what failed and how old the data is; rendering errors are caught and reported instead of leaving a half-drawn page.
- **Layout**: KPI grid is 8 / 4 / 2 columns (desktop / laptop / phone), tables scroll horizontally inside their card, no page-level horizontal scroll down to 360 px.
- **Charts**: hand-rolled SVG `lineChart` & `barChart` using loop-based min/max (safe for large `All` datasets without call-stack overflow), single-point rendering, crosshair tooltip, and redacted `%` mode.
- **404 recovery**: if saved `pm_login` no longer exists on the backend, clears `pm_login` and falls back to default account instead of looping on 404.

---

## 8. Security model
- All 9 tables have RLS enabled with no policies + explicit `REVOKE ALL` from `public, anon, authenticated`.
- **Master Admin key**: SHA-256 hash stored in `public.config` (`dash_token_sha256`), cached 15 s in `dash` & `admin`.
- **Per-account ingest tokens**: `pm_ing_...` SHA-256 hashes in `public.account_tokens`, cached 15 s in `ingest`; strict `tokRow.login === payload.account.login` isolation (`403` on mismatch).
- **Read-only share links**: `pm_shr_...` SHA-256 hashes in `public.share_links`, server-side `redactResponse()` when `show_balances = false`, rejected (`401`) by `/admin`.
- Real tokens are never committed to git (`.gitignore` covers `tokens.json` and `.env*`).

---

## 9. Current deployment state (as of 2026-12-01)
- **Supabase**:
  - Project **`ea-portfolio-monitor`**, ref **`nliyfpizsvrypakkiart`**, region `ap-south-1`, free tier, status `ACTIVE_HEALTHY`, Postgres `17.12.0.002`.
  - Applied migrations in `supabase_migrations.schema_migrations`: `init`, `enable_pg_cron`, `multi_account_shares`. `20261130000004_retention_fix.sql` was applied manually in the SQL Editor by the owner on 2026-12-01 (so it may not appear in the migration history table).
  - **Applied 2026-12-01 via Supabase MCP:** `alert_dedupe_net_deposits` (version `20261201161555`, = local file 0005) and `share_show_name` (`20261201161608`, = 0006). Verified: `alerts.dedupe_key` + unique index `alerts_login_dedupe_uidx`, `equity_points.net_dep`, `share_links.show_name boolean not null default false`, new `get_equity` signature (execute: `service_role` only, not `anon`), existing rows intact.
  - **Deployed 2026-12-01 via Supabase MCP (v1.3 code, `verify_jwt = false`):** `ingest` v3, `dash` v2, `admin` v2. Smoke-tested live: missing/bad tokens return `401` JSON with CORS on all three; `OPTIONS` returns `200`. A real EA push after the deploy (16:22 UTC) was stored with `net_dep` populated, so the new `ingest` accepts live traffic. `equity_points` rows from before the deploy have `net_dep = null`; `dash` and the dashboard fill those from the first known value. Because the remote migration history does not match the local file names, prefer the SQL Editor or the MCP (or `supabase migration repair`) over `supabase db push`.
- **Vercel** (team `addy-666s-projects`, project `ea-portfolio-monitor`, not connected to Git): dashboard v1.3 in production since 2026-12-01 16:33 UTC as `dpl_HcaVPaMbwuGKGJnS2R6X4rvuEeBW` at https://ea-portfolio-monitor.vercel.app; served files verified byte-identical to `dashboard/` (SHA1). Previous production `dpl_E1SRDWYicoqg6tK3Fqi5WppEHTih` (v1.1) is the rollback candidate. Deploy procedure: CHANGELOG.md *How to deploy*.
  - **Pending:** copy + compile EA v1.12 in the MT5 terminal; commit v1.1-v1.3 to git.
  - API base: `https://nliyfpizsvrypakkiart.supabase.co/functions/v1`.
  - `public.config` has `dash_token_sha256` seeded for the Master Admin key (plaintext delivered to owner, not stored in repo).
  - Data tables (`accounts`, `account_tokens`, `share_links`, `live_state`, `equity_points`, `strategy_points`, `trades`, `alerts`) start empty/clean.
- **MT5 EA**:
  - `mt5/PortfolioMonitor.mq5` v1.10 (v1.12 in the repo still needs copying + compiling) installed to `C:\Users\Anubrata R\AppData\Roaming\MetaQuotes\Terminal\D0E8209F77C8CF37AD8BF550E51FF075\MQL5\Experts\PortfolioMonitor.mq5` and compiled with `MetaEditor64.exe` (`0 errors, 0 warnings`), producing `PortfolioMonitor.ex5`.

---

## 10. Verification status - be honest about this
| Part | Status |
|---|---|
| Edge functions (`ingest`, `dash`, `admin`) | Tested live end-to-end against `nliyfpizsvrypakkiart`: invalid/missing token 401 rejections, Master Admin token CRUD, cross-account 403 isolation, multi-snapshot ingest, Admin label update, Master Admin `/dash` (`7d` + `all` + `404`), Share link `/admin` 401 rejection, share cross-account 403 rejection, `show_balances=false` server-side redaction & alert scrubbing, `show_balances=true`, share disable 401, disabled ingest token 401 after 15 s cache expiry, and full cleanup. |
| `EA` (`PortfolioMonitor.mq5`) | Compiled with `MetaEditor64.exe` (`0 errors, 0 warnings`). Not yet attached to a live/demo MT5 chart for live runtime execution (Telegram + live WebRequest push). |
| `dashboard/index.html` & `config.js` | Verified in headless Chrome (desktop & mobile) against `tools/mock_dash_api.py` and mock edge cases: login, Master Admin modal CRUD, `#share=` & `?share=` rewrite, `403`/`404` stale-login recovery, `!d.live` reset, invalid `#share=` isolation, and `lineChart`/`barChart` up to 200,000 points/bars (`All` range). |
| `retention_fix` SQL (`20261130000004_retention_fix.sql`) | Bucketed epoch `row_number()` query logic verified via read-only `SELECT` on live Postgres 17.12; applied manually by the owner in the SQL Editor (2026-12-01). |
| v1.2 audit fixes (migration 0005, `ingest`, `dash`, EA v1.11, dashboard DD chart) | `ingest` and `dash` handlers exercised under Node (type stripping) with a fake Supabase client: alert dedupe keys and upsert options, `net_dep` storage, `trades_through` (none / broker-time conversion), holder-name stripping for shares, any-currency alert scrubbing, deposit-adjusted returns/DD. EA v1.11 compiled with MetaEditor64 (`0 errors, 0 warnings`). Dashboard DD chart checked in a browser against a Node stand-in API with a $5k withdrawal; `tools/mock_dash_api.py` updated but not run (no Python on the dev machine). **Migration 0005 applied and functions deployed on 2026-12-01.** |
| v1.3 (migration 0006, `dash`/`admin`/`ingest` hardening, EA v1.12, dashboard) | The real `dash` + `admin` handlers were served under Node with an in-memory fake database and driven from the browser: share link with balances+name hidden, share link showing both, admin privacy mode (`redact=1&hide_name=1`), `redact=0` cannot loosen a share link, share cross-account `403`, share token on `/admin` `401`, admin switch toggling `show_name` then the share view reflecting it, `#share=` hash switch closing the admin modal. Crash paths: a throwing database call returns JSON `500` with CORS (`dash`, `ingest`); share viewers get a generic error, not DB text. Dashboard: search / status filter / CSV exports (incl. formula-injection guard) / *Show all* trades / Privacy menu, desktop 1440 & 1280, phone 375 & 360 (no page-level horizontal scroll), API-down path keeps last data with a status line. EA v1.12 compiled with MetaEditor64 (`0 errors, 0 warnings`); the new start-up/rollover guards have **not** been exercised in a live terminal. **Migrations 0005/0006 applied and verified on live Postgres; `ingest`/`dash`/`admin` deployed and smoke-tested live (2026-12-01). Dashboard v1.3 published to Vercel production 2026-12-01.** |
| Local tooling (`scripts/new-tokens.sh`, `tools/mock_postgrest.py`) | `bash -n` and execution tested (including single-quote escaping); `py_compile` and HTTP `GET`/`POST`/`PATCH` tested against `mock_postgrest.py`. |

---

## 11. Known limitations and open items
- **Copy + compile EA v1.12** in the MT5 terminal (backend v1.3 and dashboard v1.3 are deployed). **Commit v1.1-v1.3 to git** (nothing since `68d9272` is committed).
- `delete_account` deletes table by table (not one transaction). A failure part-way returns the failing table name; running the delete again finishes it. An EA still pushing within the 15 s token cache can recreate a fresh account row; disable its token first if that matters.
- **EA live runtime verification pending:** attach `PortfolioMonitor` to one spare chart in MT5, whitelist `https://api.telegram.org` and `https://nliyfpizsvrypakkiart.supabase.co` in WebRequest settings, create a per-account ingest token in the dashboard Admin panel, and paste it into `InpDashToken`.
- Best/worst float, MAE/MFE and float-inclusive DD exist only from the moment the monitor first runs.
- Name inference fails only when two different EAs trade the same symbol with unrelated magics and no name in the comment; use `InpNameOverrides`.
- EAs running in a *different* terminal on the same account are counted in all statistics but show as Orphan/Stopped, because the chart scan is per-terminal.
- Strategy DD % is relative to the current balance, not to a per-strategy allocation.

---

## 12. Next phase - edge-decay / failure-mode engine (designed, not built)
(See original Phase 2 design: offline MT5 backtest HTML/XML parser + Monte Carlo DD percentiles → `strategy_baselines` → live GREEN/AMBER/RED checks in EA, Telegram, and dashboard; keep auto-closing grids off by default.)

---

## 13. How to work on this codebase
- **EA changes**: keep it a single file (`mt5/PortfolioMonitor.mq5`), compile in MetaEditor64 (`0 errors, 0 warnings`), keep `.ex5` out of git. Never add synchronous chart calls inside the per-second path; keep `ApplyDeal` O(1) per deal.
- **Dashboard**: no dependencies. Test JS syntax and chart edge cases; test with `python3 tools/mock_dash_api.py` or live `/dash`.
- **Functions**: deploy with `supabase functions deploy <name> --no-verify-jwt` (or Supabase MCP `deploy_edge_function` with `verify_jwt: false`).
- **Migrations**: new numbered files in `supabase/migrations/`; never edit applied ones.
- **Commits**: conventional, descriptive messages. Never commit tokens.
- **Change log**: every change gets an entry in `CHANGELOG.md` (what, why, files, verification, deployed or not), and every deployment a row in its *Deployment log*. Keep its *Current state* table true.
