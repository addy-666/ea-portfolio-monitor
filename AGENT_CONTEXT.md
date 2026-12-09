# AGENT_CONTEXT.md - EA Portfolio Monitor

> **Read this first if you are an AI agent picking up this project.** It is the complete hand-over:
> what the system is, why it was built this way, how every part works, the exact data contracts,
> the current deployment state, what is unverified, and what comes next.
> `README.md` is the human setup guide. This file is the engineering context.
> **[CHANGELOG.md](CHANGELOG.md) is the history**: every change, every deployment (with IDs), and the
> *Current state* table of what is in the repo vs. live. Read it next, and add an entry for every change you make.

Last updated: 2026-12-09 (v1.1-v1.8 backend + Dashboard v1.9 live on Supabase & Vercel; EA v1.16 change/open-position Telegram gating + v1.15 compact reports + v1.14 `InpMagicGroups` in repo pending VPS compile).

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
| `mt5/PortfolioMonitor.mq5` | The monitor EA (v1.16). Single file (~2,160 lines); only include is `<Generic\HashMap.mqh>` (MT5 standard library). |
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
| `scripts/update-mt5-terminals.bat` | Compiles `mt5/*.mq5` when needed with `MetaEditor64.exe` and copies `.mq5` + `.ex5` into all detected Windows MT5 terminals (`%APPDATA%\MetaQuotes\Terminal\*`, portable folders, optional `scripts/mt5-terminals.txt`). |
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
| | `InpStatusOnChange` | true | Send status update when positions open or close (10 s settled / 30 s max batch, v1.16). |
| | `InpReportEveryMin` | 60 | Periodic status interval in display time zone (only when open if `InpSkipFlatReports = true`; 0 = change-only). |
| | `InpSkipFlatReports` | true | Skip startup/periodic Telegram status reports when `0` positions are open (v1.16). |
| | `InpHourlyDetailed` | false | Status Telegram format: `false` = compact vital summary (`Today (trades) / Wk / Mo`); `true` = legacy full report (v1.15). |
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
| Discovery | `InpNameOverrides` | "" | `magic=Name,magic=Name`. Second priority: names set in the dashboard (v1.13) win. |
| | `InpMagicGroups` | "" | Merge sequential/listed magics into one strategy (`2078-2096=Leo`, `100-118;125=Leo@ChartEAName`, v1.14). |
| | `InpHideIdleDays` | 30 | Hide stopped strategies idle longer than this from Telegram reports. |
| Panel | `InpShowPanel`, `InpPanelX/Y`, `InpFontSize` | true, 8, 20, 8 | On-chart table. |

### 4.2 Code layout (section banners `//====`)
`INPUTS` → `STRATEGY RECORD` (struct `SStrat`) → `GLOBALS` → `SMALL HELPERS` (`SymbolDigits`, `UrlOrigin`, time, formatting, JSON, emoji) → `STRATEGY REGISTRY` (`EnsureStrategy`, `SName`, `PF`, `WinRate`, `ParseOverrides`) → `DATABASE` (SQLite: `DbOpen`, `LoadState`, `SaveState`, `KvGet/KvSet`) → `OPEN POSITIONS` (`CollectPositions`, `UpdateExc`) → `HISTORY (incremental)` (`ApplyDeal`, `AddClosed`, `FullRebuild`, `IncrementalUpdate`, `ComputeSharpe`, `MergePeaks`) → `CHART SCAN + LINKING` (`ScanCharts`, `LinkStrategies`, `UpdateStatus`, `EaIsLinked`) → `TELEGRAM` (`QueueTg`, `TgSend`, `ProcessTg`) → `ALERTS` (`Notify`, `CheckAlerts`) → `ROLLOVER` (`CheckRollover`, `ResetDay`) → `SAMPLING` (`Sample`) → `REPORTS` (`BuildStatus`, `HourlyVisible`, `StrategyBlockCompact`, `StrategyBlock`, `PositionLines`, `BuildPeriod`, `ProcessDeals`) → `DASHBOARD PUSH` (`StrategyJson`, `BuildPayload`, `Push`) → `CHART PANEL` (`Cell`, `DropCell`, `DrawPanel`, `OnChartEvent`) → `EVENT HANDLERS` (`OnInit`, `OnDeinit`, `OnTimer`, `OnTradeTransaction`).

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
- Candidate matching order: name set in the dashboard (`dash`, v1.13) → `InpMagicGroups` (`group`, v1.14) → `InpNameOverrides` (`config`) → single EA on symbol (`symbol`) → normalized comment match (`comment`) → magic within ±10 (`magic`) → unresolved `? (A / B)` (link `?`).
- Magic groups (v1.14): `InpMagicGroups` (e.g. `2078-2096=Leo` or `100-118;125=Leo@ChartEAName`) folds matching deals, open positions, live extremes/DD, Telegram lines, and payloads under the group's first magic (`canon`), matching chart attachment via `@ChartEAName` (or exact/`Norm()`-equal display name) and cleaning any previously saved sub-magic rows in SQLite on startup (rewinding `g_tradeCursor = 0` once).
- Dashboard names (v1.13): every successful upload's response carries `names` ("magic<TAB>name" lines, from `strategy_names`). `JGetStr` decodes it, `ApplyDashNames` rebuilds `g_dashNames` when the text changes and relinks at once (Telegram info alert "Magic #… named … from the dashboard"). A removed name resets `link` to "" so detection runs again, but only after the backend has answered once (`g_dashKnown`), so a restart without network keeps the persisted names. A `dash`/`config` name counts as running when an EA with exactly that name is on a chart.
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
| `config(key,value)` | `key` | SQL / operator, `admin` | `dash_token_sha256` (Master Admin key hash); watchdog settings `watchdog_offline_min` (10), `watchdog_remind_min` (240, 0 = off), `watchdog_max_days` (7), `watchdog_last_test_req` (migration 0007) |
| `accounts` | `login` | `ingest`, `admin` | `srv_offset`, `company`, `server`, `label`, `updated_at`, `watch` (watchdog mute switch, migration 0007) |
| `strategy_names` | `(login, magic)` (FK to accounts, cascade) | `admin` | Names chosen in the dashboard (migration 0008): `name` 1-64 chars, no control characters, `magic > 0`. Applied by `dash` (live strategies, trades, period stats) and returned by `ingest` as `names`. |
| `watchdog_state` | `login` (FK, cascade) | `watchdog_check()` | `status` online/offline, `since`, `last_notified`, `notify_count`, `last_request_id` (pg_net id of the last Telegram message), `checked_at` (migration 0007) |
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

**Offline watchdog (migration 0007, v1.4).** pg_cron job `pm-watchdog` runs `watchdog_check()` every 2 minutes. It compares
`live_state.updated_at` with `watchdog_offline_min` and sends Telegram itself via `pg_net` (OFFLINE once, STILL OFFLINE every
`watchdog_remind_min`, back online with the downtime; muted accounts and accounts silent > `watchdog_max_days` get nothing).
Offline/online events also go into `alerts` (`dedupe_key` `wd:off:<epoch>` / `wd:on:<epoch>`). The bot token and chat id are
Supabase **Vault** secrets `pm_tg_bot_token` / `pm_tg_chat_id`, read only by `pm_telegram_send()` (SECURITY DEFINER, no role may
execute it directly). Admin RPCs (`service_role`): `watchdog_status()` (never returns secrets), `watchdog_test()`,
`watchdog_set_telegram()`. Delivery results: `net._http_response` (kept ~6 h). Helpers `pm_cfg_int()`, `pm_fmt_dur()`.

---

## 7. Dashboard & Admin APIs

### `GET <apiBase>/dash?range=1d|7d|30d|90d|365d|all&login=<optional>&redact=1&hide_name=1`
Header `x-dash-token` accepts either:
1. Master Admin key (`config.dash_token_sha256`): `auth.role = "admin"`, full access to all accounts. Optional **privacy mode**: `redact=1` → `hide_balances = true`, `hide_name=1` → `hide_name = true` (the dashboard's **Privacy** menu sets these, e.g. for screen sharing).
2. Share link token (`share_links.token_hash`): `auth.role = "share"`, `auth.hide_balances = !share.show_balances`, `auth.hide_name = !share.show_name`, scoped to `allowed_logins` (`403` on disallowed login, `401` if disabled/expired). The query parameters can only tighten a share link (e.g. `redact=0` does nothing).

When `hide_name = true` the account holder's `name` is removed (from `accounts[]` and `live.payload.account`). When `hide_balances = true`, `redactResponse()` nulls all money/lot fields (including `net_dep`/`adj_min`), adds `*_pct` fields, adds `exposure[].bias`, `trades[].result`, and scrubs `$` / any `<3-letter code> 1,234.56` / `lots` substrings from `alerts`. `equity[].eq_ret_pct`, `bal_ret_pct` and `dd_pct` are deposit-adjusted (same definition as the EA's account DD).

Returns `{ server_time, auth: { role, label, hide_balances, hide_name }, login, accounts[] (each with `summary`: updated_at, connected, algo_enabled, day_pnl_pct, dd_now_pct, plus balance/equity/day_pnl/float unless balances are hidden), pending_accounts[] (Master Admin only: logins with an ingest token but no upload yet), live, equity[], strategy_curve[], daily[], period_stats[], trades[], alerts[], errors[] }`. For share viewers `errors[]` is a generic notice; raw database messages are only logged server-side and shown to the Master Admin.

All three functions wrap their handler in a top-level `try/catch` that returns JSON `500` **with CORS headers** (an escaped exception would show up in the browser only as a CORS error).

### `GET/POST <apiBase>/admin`
Header `x-dash-token` accepts **ONLY** the Master Admin key (`share_links` tokens receive `401`).
- `GET`: returns `{ accounts, account_tokens, share_links, watchdog }` (hashes never returned; `share_links` is read with `*` so the panel works before migration 0006; `watchdog` = `watchdog_status()` or null before migration 0007).
- `POST` actions: `create_ingest_token`, `toggle_ingest_token`, `delete_ingest_token`, `update_account_label`, `delete_account`, `create_share_link` (`show_balances`, `show_name`, `expires_days`), `update_share_link` (any of `label`, `show_balances`, `show_name`, `enabled`, `allowed_logins`, `expires_days`), `delete_share_link`, and (v1.4) `set_watchdog` (`offline_min` 3-1440, `remind_min` 0 or 15-10080), `set_account_watch` (`login`, `watch`), `set_telegram` (`bot_token`, `chat_id`; write-only, stored in Vault), `watchdog_test`, and (v1.5) `set_strategy_name` (`login`, `magic` > 0, `name` up to 64 chars after removing control characters; empty name deletes it = automatic detection again).

`ingest` (v1.5) also returns `names`: the account's `strategy_names` as "magic<TAB>name" lines (empty string when none; left out if the lookup fails, so the EA keeps its names). `dash` applies the same names to `live.payload.strategies` (name, ea, link `dash`, status recomputed like the EA: an EA with that exact name on a chart = RUNNING, else ORPHAN with open positions or STOPPED), marks that chart `linked`, and renames `trades[].strategy` and `period_stats[].strategy`, so renaming is retroactive and applies to share links.

### Dashboard UI (`dashboard/index.html`, `styles.css`, `js/*.js`)
- **Login & navigation**: API base + Access key (Master Admin key or share token), stored in `localStorage` (`pm_api`, `pm_key`, `pm_range`, `pm_theme`, `pm_login`, `pm_priv_bal`, `pm_priv_name`, plus view/column/analytics preferences). Dark-first terminal theme (`Inter` + `JetBrains Mono`) with light toggle. 4 workspace views (`Overview`, `Analytics`, `Strategies`, `Activity`) with live count/critical badges, adapting into a fixed bottom bar below `720px`. Opening `#share=<token>` or `?share=<token>` enters read-only share mode without overwriting `localStorage` `pm_key` (`?share=` is rewritten to `#share=` via `history.replaceState`); supports `hashchange` (which also closes modals).
- **Overview (`js/render-overview.js`, `js/render-charts.js`)**: Calm Hero Overview Card (`#heroHeader` + `#heroEdge` 5-metric edge bar + integrated equity/balance chart), Account Health & Margin strip (`#healthStrip`: margin used, free margin, utilization gauge, margin level, leverage, net deposits; redacted cleanly in privacy/share modes), exposure/attached-EA tables, and Drawdown + Daily closed P&L charts.
- **Analytics (`js/render-analytics.js`, `js/render-curves.js`)**: Strategy filter + `Selected range` / `All loaded (120d+)` window toggle, centered-axis diverging horizontal bars for **Net by weekday** (`Total P&L` vs `Avg / Day`) and clickable **Net by strategy**, **Weekly Performance** chart & breakdown table, and interactive legend-toggle **Strategy P&L curves**.
- **Account switcher & label renaming (v1.5/v1.9, `js/accounts.js`)**: Current account pill opens a list of all accounts with live state, portfolio equity/P&L summary (`#acctPortSummary`), search above 6 accounts, arrow-key navigation, `+ Add an MT5 account`, and Master Admin 1-click friendly label rename buttons (`#acctRenameBtn` / list pencil -> `#acctModal`). A share link for one account shows no switcher.
- **Strategy naming & Inspector (v1.5/v1.9, `js/naming.js`, `js/render-inspector.js`)**: Clicking any row in Strategies opens the slide-over Strategy Inspector Drawer (`#inspBg`) with telemetry, P&L curve, open positions, recent trades, and 1-click filter/rename. Unidentified strategies show "Not identified" with **Name it** (others a ✎), and an info banner lets the Master Admin filter directly to them.
- **Header & Activity (`js/render-activity.js`)**: Sticky on desktop (static on phones), account switcher, status chips, range buttons, manual refresh & pause countdown (`#pauseBtn`), **Privacy** menu (Master Admin only: hide balances/lots and/or holder name, enforced server-side), Admin, Theme, Log out, and mobile `#mobileMore` overflow menu. Activity filters (`No SL only`, side, outcome, strategy, alert severity) pair with stacked mobile cards below `720px` and formula-injection-safe CSV exports.
- **Master Admin modal & UX (`js/admin.js`, `js/admin-actions.js`, `js/state.js`)**: Tabbed modal (`1. Ingest Tokens`, `2. Share Links`, `3. Offline Watchdog`, `4. Accounts & Password`), live share visibility switches, password rotation, custom confirm dialogs (`#confirmModal`), and toast stack (`#toastHost`).
- **Resilience & charts**: Every request has a 20 s timeout with abort protection and last-good data retention; hand-rolled SVG `lineChart` & `barChart` handle large `All` datasets with pointer/touch scrubbing and redacted `%` mode; `404` stale-login recovery falls back cleanly to default account.

---

## 8. Security model
- All 9 tables have RLS enabled with no policies + explicit `REVOKE ALL` from `public, anon, authenticated`.
- **Master Admin key**: SHA-256 hash stored in `public.config` (`dash_token_sha256`), cached 15 s in `dash` & `admin`.
- **Per-account ingest tokens**: `pm_ing_...` SHA-256 hashes in `public.account_tokens`, cached 15 s in `ingest`; strict `tokRow.login === payload.account.login` isolation (`403` on mismatch).
- **Read-only share links**: `pm_shr_...` SHA-256 hashes in `public.share_links`, server-side `redactResponse()` when `show_balances = false`, rejected (`401`) by `/admin`.
- Real tokens are never committed to git (`.gitignore` covers `tokens.json` and `.env*`).

---

## 9. Current deployment state (as of 2026-12-09 UTC)
- **Supabase**:
  - Project **`ea-portfolio-monitor`**, ref **`nliyfpizsvrypakkiart`**, region `ap-south-1`, free tier, status `ACTIVE_HEALTHY`, Postgres `17.12.0.002`.
  - Applied migrations in `supabase_migrations.schema_migrations`: `init`, `enable_pg_cron`, `multi_account_shares`. `20261130000004_retention_fix.sql` was applied manually in the SQL Editor by the owner on 2026-12-01 (so it may not appear in the migration history table).
  - **Applied via Supabase MCP:** `alert_dedupe_net_deposits` (`20261201161555`, = 0005), `share_show_name` (`20261201161608`, = 0006), `offline_watchdog` (`20261201181216`, = 0007), `strategy_names` (`20261201185322`, = 0008), `streaks` (`20261203212052`, = 0009, 2026-12-03), and `trade_summary_metrics` (`20261203214500`, = 0010, 2026-12-03). Because the remote migration history uses MCP version numbers rather than local file names, prefer the SQL Editor or the MCP (or `supabase migration repair`) over `supabase db push`.
  - **Deployed via Supabase MCP (`verify_jwt = false`, all `ACTIVE`):** `ingest` v4 (`19:14 UTC` Dec 1, v1.5), `dash` v6 (`21:45 UTC` Dec 3, v1.8), `admin` v5 (`21:34 UTC` Dec 3, v1.7). Smoke-tested live: `dash` v6 and `admin` v5 `OPTIONS` return `200` with CORS and `401` JSON on invalid key.
- **Vercel** (team `addy-666s-projects`, project `ea-portfolio-monitor`, linked to GitHub `addy-666/ea-portfolio-monitor` with `Root Directory = dashboard`): dashboard **v1.9** in production since 2026-12-09 04:02 UTC as `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz` at https://ea-portfolio-monitor.vercel.app (preview `dpl_nJ9ELLvFpH6EHABgUNfPt9UX46RF`; all 20 `list_deployment_files` SHA1s and all 19 served HTTP assets verified `200` SHA1-identical + `/index.html` `308 -> /` + all 5 security headers). Rollback candidate: `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp` (v1.8). Deploy procedure: CHANGELOG.md *How to deploy*.
  - API base: `https://nliyfpizsvrypakkiart.supabase.co/functions/v1`.
  - `public.config` has `dash_token_sha256` seeded for the Master Admin key (plaintext delivered to owner, not stored in repo).
- **MT5 EA**:
  - Repo `mt5/PortfolioMonitor.mq5` is **v1.16** (`#property version "1.16"`, change-triggered + open-position-gated Telegram updates + v1.15 compact vital reports + v1.14 `InpMagicGroups` + v1.13 dashboard-saved strategy names; compiles with 0 errors / 0 warnings in MetaEditor64; not yet copied/compiled on live VPS terminal).
  - Owner confirmed compiling EA v1.13 on their live terminal (`2026-12-04 IST`); live DB (`2026-12-08T07:38 UTC`) shows active account **`35911237`** (`Hrithik 162k`, `VantageMarkets-Live 21`) uploading cleanly with 3 attached EAs on `XAUUSD.sc` (`schema_v = "1"`, `0` `strategy_names` rows yet, `12` of `22` strategies unidentified). Local PC MT5 terminals (`A95F0688...`, `D0E8209F...`, `E67EB8BA...`) were all updated to **v1.16** using `scripts/update-mt5-terminals.bat`.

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
| v1.4 offline watchdog (migration 0007, `admin` v3, Admin card) | `admin` watchdog actions tested under Node with a fake client (validation, auth, RPC args, token never echoed). Admin card driven in a browser against the real `admin` code + in-memory DB (incl. 375 px). SQL tested **on live Postgres** inside a rolled-back transaction with a fake account (online, offline, no duplicate, reminder, back online, muted, retired: all as designed); grants checked; cron runs succeed. **A real Telegram delivery has not been verified yet** (needs the owner's bot token). |
| v1.5 strategy naming + account switcher (migration 0008, `ingest` v4, `dash` v3, `admin` v4, dashboard, EA v1.13) | Unit & browser harness against real backend/frontend passed before deploy; live migration `0008` (`strategy_names`) + RLS + security advisor verified on Postgres; `ingest` v4, `dash` v3, `admin` v4 live `OPTIONS` 200 / `401` CORS smoke-tested; Vercel preview `dpl_Bs1ym8QriHbZYf6hhD2F8hVHtAxy` + prod `dpl_5RLmBpTZGpahYHjsZm1dpfRdBit3` verified byte-identical to `dashboard/`, and live browser load verified (`#acctSw`, 9-strategy naming banner, `GET /dash?range=7d` 200, 0 console/network errors). EA v1.13 compiled cleanly in MetaEditor64; owner confirmed live terminal compile completed (account `35911237` uploading cleanly with 6 EAs on `XAUUSD.sc`; `strategy_names` still 0 rows). |
| v1.6 overview DD figure + win/loss streaks (migration `0009`, `dash` v4, dashboard) | Node VM unit tests passed (`streaksFromTrades` incl. descending order/break-even/redacted fallback, `normalizeStreaks`, frontend `streaksKpi`), JS/TS syntax checked (`15` JS files + `dash/index.ts`), `get_streaks(35911237)` verified on live Postgres (`{max_win: 27, max_loss: 9, cur_streak: 1, total_trades: 423}`, `service_role`-only grants), `dash` v4 `OPTIONS` 200 / `401` CORS tested, and Vercel prod `dpl_6Ht6ELWXGbnA9rcj4UASw1AfTMhb` verified SHA1-identical across all 18 files and served HTTP assets. |
| v1.7 Option A+ UI & password rotation (`admin` v5, `dash` v5, dashboard) | JS syntax (`15` files), HTML/JS DOM ID alignment, `admin` `change_admin_key` validation & immediate `dash` cache invalidation (Node VM), and `visibleCols` presets (`overview`/`risk`/`all`) all passed; `dash` v5 & `admin` v5 `OPTIONS` 200 / `401` CORS smoke-tested; Vercel prod `dpl_GTARWAwvgzs1r1T1dTw4RpMWHdha` verified `200` SHA1-identical across all 18 HTTP assets with security headers; live browser verified redesigned login screen (0 console errors, `#kEye` toggle, `#kAdv` collapsed with default API URL, `401` error without expanding `#kAdv`, no horizontal scroll on desktop & 375 px phone). |
| v1.8 Win rate & Profit factor Overview KPIs (migration `0010`, `dash` v6, dashboard) | JS syntax (`15` files) and Node VM unit tests passed (`streaksFromTrades`, `normalizeStreaks`, `tradeKpis` normal & `hideBalances` redacted modes); `get_trade_summary(35911237)` live DB row (`total_trades: 423`, `wins: 340`, `losses: 77`, `gross_win: 48071.96`, `gross_loss: 33214.49`) and `service_role`-only execute grants verified; `dash` v6 `OPTIONS` 200 / `401` CORS smoke-tested; Vercel preview `dpl_F9JCHaJYAipyiyWxo4cVJJ5bBRsh` and prod `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp` verified `200` SHA1-identical across all 18 files and HTTP endpoints with security headers. |
| v1.9 Dashboard UI/UX & Analytics Revamp (`dashboard/`) | Static syntax & DOM ID checks passed across all 16 `dashboard/js/*.js` modules (`17` JS files incl. `config.js`); end-to-end headless browser check passed against a local mock `/api/dash` + `/api/admin` server across desktop and `375x812` mobile; Vercel preview `dpl_nJ9ELLvFpH6EHABgUNfPt9UX46RF` and prod `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz` verified `READY` across all 20 files in `list_deployment_files`; live `https://ea-portfolio-monitor.vercel.app` returned `200` SHA1-identical across `/`, `/config.js`, `/styles.css`, and all 16 `js/*.js` files (`/index.html` `308 -> /`) with all 5 security headers; live browser verified login UI & `#kAdv` (`1280x800` & `375x812`, `0` console/network errors, no horizontal overflow). |
| Local tooling (`scripts/new-tokens.sh`, `scripts/update-mt5-terminals.bat`, `tools/mock_postgrest.py`) | `bash -n` and execution tested (including single-quote escaping); `update-mt5-terminals.bat` verified via `--help`, `--dry-run`, `--no-compile`, and `--compile` (0 errors/warnings, copied identical `.mq5` + `.ex5` to all 3 local MT5 terminals); `py_compile` and HTTP `GET`/`POST`/`PATCH` tested against `mock_postgrest.py`. |

---

## 11. Known limitations and open items
- **Live VPS EA update**: Repo `mt5/PortfolioMonitor.mq5` is **v1.16** (and all 3 local PC MT5 terminals are updated to v1.16), while the live VPS terminal (`#35911237`) still runs **v1.13** until updated on the VPS.
- **Name the 13 unidentified strategies** on `#35911237` (`0` `strategy_names` rows saved yet) using **Name it** in the live dashboard, picking the EA from the list rather than typing a mismatched custom name.
- **Offline watchdog Telegram setup**: migration `0007`, `admin` v5, dashboard `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz`, and cron `pm-watchdog` are live (`telegram_configured: false`). **Owner still has to** save the Telegram bot token + chat id in Admin > Offline watchdog and press *Send test message*; until then outages only reach the dashboard alerts. See CHANGELOG [v1.4].
- `delete_account` deletes table by table (not one transaction). A failure part-way returns the failing table name; running the delete again finishes it. An EA still pushing within the 15 s token cache can recreate a fresh account row; disable its token first if that matters.
- **EA live runtime verification pending:** attach `PortfolioMonitor` to one spare chart in MT5, whitelist `https://api.telegram.org` and `https://nliyfpizsvrypakkiart.supabase.co` in WebRequest settings, create a per-account ingest token in the dashboard Admin panel, and paste it into `InpDashToken`.
- Best/worst float, MAE/MFE and float-inclusive DD exist only from the moment the monitor first runs.
- Name inference fails only when two different EAs trade the same symbol with unrelated magics and no name in the comment; name them in the dashboard (**Name it** in the Strategies table, v1.5) or with `InpNameOverrides`.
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
