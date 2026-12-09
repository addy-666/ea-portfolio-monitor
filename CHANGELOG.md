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

## Current state (2026-12-09 IST)

| Part | Repo | Live |
|---|---|---|
| EA `mt5/PortfolioMonitor.mq5` | v1.16 (change-triggered + open-position-gated Telegram updates + v1.15 compact vital report + v1.14 `InpMagicGroups`; compiles, 0 errors / 0 warnings) | **v1.13 on live VPS terminal** (`v1.14`–`v1.16` remain pending VPS deploy; checked 2026-12-08T07:38 UTC: account `35911237` online with 3 EAs on `XAUUSD.sc`). **All 3 local PC terminals** (`A95F0688...`, `D0E8209F...`, `E67EB8BA...`) updated to **v1.16** via `scripts/update-mt5-terminals.bat`. |
| Migrations | 0001-0010 | **0001-0010 applied** (see deployment log; 0002 superseded by 0004) |
| `ingest` edge function | v1.5 code (returns `names`) | deploy **v4** (v1.5 code, 2026-12-01 19:14 UTC) |
| `dash` edge function | v1.8 code (`get_trade_summary`, `hideBalances` gross redaction) | deploy **v6** (v1.8 code, 2026-12-03 21:45 UTC) |
| `admin` edge function | v1.7 code (`change_admin_key`, cache refresh) | deploy **v5** (v1.7 code, 2026-12-03 21:34 UTC) |
| Dashboard `dashboard/` | **v1.9 code** — Precision Quant Terminal theme, 4 workspace views, Hero Overview + Health Strip, Day-of-Week diverging & Weekly analytics, Strategy Inspector drawer, Activity filters & mobile cards, Account Label Rename modal, custom confirm dialogs & toasts | Vercel production `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz` = **v1.9** (2026-12-09 04:02 UTC) at `ea-portfolio-monitor.vercel.app`. Rollback candidate: `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp` (v1.8). |
| Offline watchdog | `pm-watchdog` cron job in 0007 | **running** every 2 min (`last_run` 2026-12-03T20:52 UTC); account `35911237` recorded online (`watch: true`). **Telegram not set up yet** (`telegram_configured: false`): the owner must save the bot token + chat id in Admin > Offline watchdog and send a test message. Until then outages only appear in the dashboard alerts. |
| Git | branch `main` (v1.0-v1.9 + EA v1.16) | `origin` → `https://github.com/addy-666/ea-portfolio-monitor.git` (`main`; local commits pending push) |

---

## [Unreleased]

### EA v1.16 - change-based & open-position-gated Telegram updates (repo only)
- **Why:** Fixed hourly updates sent identical empty reports into the group whenever the account was flat with no open positions or recent trades.
- **Changed (`mt5/PortfolioMonitor.mq5`):**
  - Added `InpStatusOnChange` (default `true`) and `InpSkipFlatReports` (default `true`), plus updated `InpReportEveryMin` (`60`, periodic check-ins while positions remain open; set `0` for change-only).
  - Tracked open position signature `g_tgSig` and closed-position count `g_tgClosed` (seeded cleanly once `g_histOk && !g_dirty` via `g_tgSeeded`), sending a single batched status update 10 s after open/close changes settle (max 30 s cap under rapid grid orders) and resetting `g_lastSlot` to prevent duplicate back-to-back sends.
  - Gated startup and periodic clock reports on `!InpSkipFlatReports || g_oN > 0`, eliminating flat-account idle spam while preserving Daily/Weekly/Monthly reports and critical alerts.
- **Verified:** Compiled `mt5/PortfolioMonitor.mq5` via `scripts/update-mt5-terminals.bat` -> `0 errors, 0 warnings` (`22819 ms`); deployed `.mq5` + `.ex5` cleanly to all 3 local PC MT5 terminals (`Updated: 3, Failed: 0`). Not yet copied/compiled on the live VPS terminal.

### Tooling - `scripts/update-mt5-terminals.bat` multi-terminal EA updater
- **Why:** Copying and compiling `mt5/PortfolioMonitor.mq5` across multiple MT5 installations manually is slow and leaves terminals out of sync.
- **Added (`scripts/update-mt5-terminals.bat`, `README.md`):**
  - Windows batch script (double-clickable or CLI with `--dry-run`, `--compile`, `--no-compile`, `--no-pause`, extra terminal paths, and optional `scripts/mt5-terminals.txt`) that discovers standard MT5 terminal Data Folders under `%APPDATA%\MetaQuotes\Terminal\*` (reading UTF-16LE `origin.txt` cleanly without writing into `Program Files`) plus portable MT5 installs (`C:\MT5*`, `C:\Terminals\*`, `%USERPROFILE%\Desktop\*` with `terminal64.exe` + `MQL5\Experts`), auto-compiles `mt5/*.mq5` once with `MetaEditor64.exe` when `.mq5` is newer or `.ex5` is missing (aborting on errors before touching terminals), and copies both `.mq5` and `.ex5` to every target `MQL5\Experts\` directory.
- **Verified:** Ran `--help --no-pause`, `--dry-run --no-pause`, `--dry-run --no-compile --no-pause`, and `--compile --no-pause` on Windows: compiled `mt5/PortfolioMonitor.mq5` (`0 errors, 0 warnings`) and copied SHA256-identical `.mq5` (`100,460` B) and `.ex5` (`291,076` B) into all 3 local MT5 terminals (`A95F0688...`, `D0E8209F...`, `E67EB8BA...`).

### EA v1.15 - compact vital hourly Telegram updates (repo only)
- **Why:** The hourly Telegram status report (`BuildStatus()`) previously included 6+ lines per strategy (best/worst daily float, drawdowns, WR/PF/streaks, individual position lines, exposure, and idle stopped strategies up to `InpHideIdleDays` = 30 days), causing noisy walls of text on multi-EA accounts.
- **Changed (`mt5/PortfolioMonitor.mq5`):**
  - Added Telegram input `InpHourlyDetailed` (default `false` = compact vital summary; set `true` for the legacy full detailed hourly report).
  - Tracked per-strategy today closed trade count `tradesDay` in `SStrat` (`ResetHist()`, `AddClosed()` for `g_pClose[p] >= g_bdS`).
  - Added `HourlyVisible()` and `StrategyBlockCompact()` for `!InpHourlyDetailed`:
    - 3-line account header (`Eq · Bal · Float`, `Day · Wk · Mo · DD` + fault warning if disconnected or algo trading off).
    - Per-strategy 2-line vital summary: status icon, strategy name + `#magic` (+ open count & float only when `pos > 0`), and `Today <pnl> (<tradesDay> tr) · Wk <pnl> · Mo <pnl>`.
    - Skips stopped/manual strategies with 0 open positions and 0 today trades/P&L, and skips `RUNNING?` magics idle > `min(InpHideIdleDays, 14)` days while keeping `DrawPanel()` (`Visible()`) and Daily/Weekly/Monthly reports (`BuildPeriod()`) unchanged.
- **Verified:** Compiled `mt5/PortfolioMonitor.mq5` with `C:\Program Files\MetaTrader 5\MetaEditor64.exe` -> `0 errors, 0 warnings` (`287,820` B `.ex5`). Not yet copied/compiled on the live VPS terminal.

### EA v1.14 - `InpMagicGroups` multi-magic strategy consolidation (repo only)
- **Why:** Multi-strategy EAs (e.g., Leo with 19 sequential sub-strategies `2078-2096` / `LLEO 6 Short`..`18 Short`, or `100-118`) emit one magic number and comment per sub-strategy. Previously `EnsureStrategy()` mapped `1 magic = 1 strategy`, splitting consolidated float, drawdown, Sharpe, streaks, Telegram blocks, and dashboard curves across 19 separate rows.
- **Changed (`mt5/PortfolioMonitor.mq5`):**
  - Added Discovery input `InpMagicGroups` (default `""`), supporting comma-separated rules `<range-or-list>=<DisplayName>[@<ChartEAName>]` (e.g., `2078-2096=Leo`, `100-118;125=Leo@LLEO_EA`, or multiple rules sharing the same `<DisplayName>`).
  - `ParseMagicGroups()`, `GroupMagic()`, `FindGroupByCanon()`, and `GroupChartMatch()` fold every matching deal (`ApplyDeal`), open position (`Sample`), Telegram line (`PositionLines`), and open-position payload (`BuildPayload`, preserving `raw_magic` when remapped) under the group's first magic number (`canon`) while linking chart status (`RUNNING` / `ORPHAN` / `STOPPED`) against `@ChartEAName` (or exact/`Norm()`-equal display name).
  - `LoadState()` deletes any previously saved ungrouped sub-magic rows from `PortfolioMonitor_<login>.sqlite`, resets affected canonical live-float/peak extremes so `FullRebuild()` / `MergePeaks()` recomputes exact consolidated history DD, and rewinds `g_tradeCursor = 0` once so existing Supabase `trades` rows re-upsert cleanly under the canonical magic.
  - Note: for accounts that already uploaded separate sub-magic `strategy_points` before enabling `InpMagicGroups`, pre-upgrade 5-min curve rows for absorbed sub-magics remain in Supabase `strategy_points` unless cleaned up manually.
- **Verified:** Compiled `mt5/PortfolioMonitor.mq5` with `C:\Program Files\MetaTrader 5\MetaEditor64.exe` -> `0 errors, 0 warnings`. Not yet deployed/compiled on the live VPS terminal.

---

## [v1.9] - 2026-12-09 UTC - Dashboard UI/UX & Analytics Revamp (`dashboard/`)
- **Why:** Replace the single long vertical stack with a clutter-free, responsive, dark-first Precision Quant Terminal control panel while surfacing unused account margin telemetry, weekday/weekly performance analytics, 1-click account label renaming, and cleaner Activity & Admin controls.
- **Changed (`dashboard/` — deployed as Vercel preview `dpl_nJ9ELLvFpH6EHABgUNfPt9UX46RF` and production `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz`):**
  - **Workspace navigation & Precision Quant design (`index.html`, `styles.css`, `js/app.js`, `js/state.js`):** Added 4 focused workspace tabs (`Overview`, `Analytics`, `Strategies`, `Activity`) with live count/critical badges (adapting into a fixed thumb-friendly bottom navigation bar on `< 720px` mobile screens), dark-first obsidian theme (`Inter` + `JetBrains Mono` tabular numerals) + light mode toggle, responsive overflow menu (`#mobileMore`) and mobile stacked position/trade cards (`@media (max-width: 720px)`), auto-refresh countdown & pause toggle (`#pauseBtn`), keyboard shortcuts (`/` search, `R` refresh, `Esc` close), toast notifications (`#toastHost`), and a custom in-app confirmation modal (`#confirmModal`) replacing browser `confirm()`/`prompt()`.
  - **Overview, Hero Hierarchy & Margin Health (`index.html`, `styles.css`, `js/render-overview.js`, `js/render-charts.js`, `js/accounts.js`):** Replaced the 10-tile KPI grid with a calm **Hero Overview Card** (`#heroHeader` with primary Equity/Return, Today P&L, Balance/Floating subline, and 3 period pills `This week` / `This month` / `DD now`, `#heroEdge` inline 5-metric edge bar, and the integrated Account Equity & Balance SVG chart right above the fold on mobile), plus the Account Health & Margin strip (`#healthStrip`: Margin Used, Free Margin, Utilization gauge, Margin Level, Leverage, Net Deposits; redacted safely in privacy/share modes), Multi-Account Portfolio summary in the account switcher (`#acctPortSummary`), and SVG gradient fills/dashed balance lines/pointer-touch scrubbing in `js/charts-line.js` and `js/charts-bar.js`.
  - **Weekday Diverging Bars, Weekly & Attribution Analytics (`js/render-analytics.js`, `js/render-curves.js`):** Added **Net by weekday** and clickable **Net by strategy** using centered zero-axis diverging horizontal bars (`renderDivergingBars()`, `Total P&L` vs `Avg / Day` toggle, `Selected range` vs `All loaded 120d+` window, click any strategy bar to open the Strategy Inspector), **Weekly Performance** chart & breakdown table (Monday-starting broker weeks), and interactive click/Shift+click legend toggling on Strategy P&L curves.
  - **Strategy Inspector Drawer & Activity Filters (`js/render-inspector.js`, `js/render-tables.js`, `js/render-activity.js`):** Clicking any strategy row opens a slide-over Strategy Inspector Drawer with full risk/MAE/MFE/float metrics, dedicated P&L curve, open positions, recent trades, and 1-click Rename/Filter. Added search, side, strategy, `No SL only` warning filter on Open Positions, win/loss/side/strategy filters & summary strip on Closed Trades, and severity filter pills on Alerts.
  - **Admin, Account Renaming & Naming polish (`js/accounts.js`, `js/admin.js`, `js/admin-actions.js`, `js/naming.js`):** Added 1-click account label renaming (`#acctRenameBtn` beside the account pill and pencil buttons inside the account switcher list opening `#acctModal` with save/clear actions, Master Admin only), `Enter`-to-save inside `Admin > 4. Accounts`, replaced native dialogs with `#confirmModal` (including typed login confirmation for account deletion), added password visibility toggles & character strength hint on password rotation, and wired toast feedback across actions and CSV exports.
- **Verified:** Static syntax and DOM ID checks passed across all 16 `dashboard/js/*.js` modules (`17` JS files incl. `config.js`); end-to-end headless browser check passed against a local mock `/api/dash` + `/api/admin` server across desktop and `375x812` mobile; Vercel preview `dpl_nJ9ELLvFpH6EHABgUNfPt9UX46RF` and production `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz` verified `READY` with 100% LF SHA1 match across all 20 files in `list_deployment_files`; live `https://ea-portfolio-monitor.vercel.app` returned `200 OK` and identical SHA1s across `/`, `/config.js`, `/styles.css`, and all 16 `/js/*.js` assets (`/index.html` returns `308` -> `/` per `cleanUrls: true`) with all 5 `vercel.json` security headers; headless browser check confirmed live login screen and `#kAdv` (`apiBase`) on `1280x800` desktop and `375x812` mobile with `0` console/network errors and no horizontal overflow.

---

## [v1.8] - 2026-12-03 UTC - account Win rate & Profit factor Overview KPIs
- Per-strategy **Win %** and **PF** were already shown in the Strategies table (**Risk & Stats** and **All** column presets). This release adds account-level **Win rate** and **Profit factor** KPI tiles directly to Overview across all stored closed-trade history (`public.trades`).
- **Migration `20261204000010_trade_summary_metrics.sql`** (**applied**, MCP version `20261203214500`): non-destructive `public.get_trade_summary(bigint)` (`service_role` only, `public`/`anon`/`authenticated` revoked) returning `max_win`, `max_loss`, `cur_streak`, `total_trades`, `wins`, `losses`, `gross_win`, and `gross_loss` over all closed trades.
- **`dash` v6** (**deployed 2026-12-03 21:45 UTC**): calls `get_trade_summary(login)` and computes `win_rate`, `profit_factor`, and `payoff` (plus client/fallback `streaksFromTrades()` / `normalizeStreaks()`). Under `hideBalances` (privacy / balance-redacted share links), `gross_win` and `gross_loss` are scrubbed to `null` server-side while dimensionless ratios (`win_rate`, `profit_factor`, `payoff`) remain visible.
- **Dashboard (`dashboard/js/render-overview.js`, `dashboard/styles.css`)** (**deployed 2026-12-03 21:52 UTC** as Vercel production `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp`):
  - Added **Win rate** (`winsW · lossesL [· flat]` subline; tooltip shows win rate excluding break-even trades) and **Profit factor** (`Win ... · Loss -...` subline, or `Avg W:L ...` when balances are hidden) alongside **Win / loss streaks** via `tradeKpis(d, hide)` (with client fallback to loaded trades if needed).
  - Updated `.kpis` grid from `4 x 2` to `5 x 2` on viewports `>= 980px` (`2 x 5` below `980px`) so all 10 Overview KPI tiles align with no orphan row.

---

## [v1.7] - 2026-12-03 UTC - login redesign, in-app password change, tabbed Admin, and strategy presets

### Changed
- **`admin` v5** (**deployed 2026-12-03 21:34 UTC**): added action `change_admin_key` (requires matching `current_key`, allows custom 10-128 char password without control chars/reserved prefixes or server-generated `pm_dash_...` key, updates `config.dash_token_sha256` and refreshes `adminHashCache`), plus cache bypass on non-share mismatch.
- **`dash` v5** (**deployed 2026-12-03 21:33 UTC**): `getAdminHash(true)` bypasses the 15 s warm cache (throttled to once every 2 s) on unrecognized non-share tokens so rotating the Master Admin password takes effect immediately without a 401 logout glitch.
- **Dashboard** (`dashboard/index.html`, `styles.css`, `js/state.js`, `js/app.js`, `js/admin.js`, `js/admin-actions.js`, `js/accounts.js`, `js/render-tables.js`):
  - **Login redesign:** Centered card with brand mark, **Show/Hide** password toggle (`#kEye`), Caps Lock hint (`#kCaps`), loading state on submit, **API base URL** collapsed under *Connection settings* (`#kAdv`), and default URL no longer permanently cached in `localStorage.pm_api` when matching `PM_CONFIG.apiBase`.
  - **Master Admin modal tabs & password UI:** Split into 4 tabs (`1. Ingest Tokens`, `2. Share Links`, `3. Offline Watchdog`, `4. Accounts & Password`); *+ Add an MT5 account* targets tab 1; new *Master Admin password / key* card rotates custom or generated keys seamlessly on the active browser.
  - **Strategy table column presets (`#stratCols`):** Quick toggle between `Overview` (12 core columns), `Risk & Stats`, and `All` (26/19 columns) persisted in `pm_strat_cols`.
  - **Visual polish:** Refined light/dark surface contrast, subtle shadows/focus rings, semantic banner tints, and mobile tabs/segmented-button responsiveness.

---

## [v1.6] - 2026-12-03 UTC - max drawdown figure & overview win/loss streaks KPI

### Changed
- **Migration `20261204000009_streaks.sql`** (**applied 2026-12-03 21:20 UTC**, MCP version `20261203212052`): SQL function `get_streaks(bigint)` (`service_role` only, `public`/`anon`/`authenticated` revoked) scans full stored closed-trade history (`public.trades`, skipping `net = 0`) for account `max_win`, `max_loss`, `cur_streak`, and `total_trades`.
- **`dash` v4** (**deployed 2026-12-03 21:23 UTC**): calls `get_streaks(login)` in parallel (optional fallback to `streaksFromTrades()` if the RPC is absent) and returns `streaks` alongside existing fields (pure counts, preserved under `redact=1` / hidden-balance share links).
- **Dashboard** (`dashboard/js/render-overview.js`, `dashboard/styles.css`):
  - **Max drawdown** KPI now shows the currency peak drop and today's worst drop alongside their percentages (omitting currency figures in hidden-balance mode); `.kpi .s` wraps cleanly instead of ellipsizing numbers on narrow cards.
  - Replaced the **Margin level** KPI card with **Win / loss streaks** (`max_win W / max_loss L`, subline `Now N win(s)/loss(es) · total trades`) in both normal and privacy/share modes (with client fallback to loaded trades if `d.streaks` is absent).

---

## [v1.5] - 2026-12-01 UTC - strategy naming from the dashboard + account switcher

### Added
Why: all 5 EAs on account 375058340 trade `XAUUSD.vx`, so 9 magic numbers stayed "? (A / B / ...)" and the only fix was
editing the EA's `InpNameOverrides` text. And switching between MT5 accounts was a bare dropdown beside the title that
vanished with one account and showed nothing about each account.
- **Migration `20261201000008_strategy_names.sql`** (**applied 2026-12-01 18:53 UTC**, MCP version `20261201185322`): table `strategy_names(login, magic, name, updated_at)`,
  PK (login, magic), FK to accounts (cascade), name 1-64 chars without control characters, RLS on, REVOKE ALL (`service_role` only).
- **`admin` v4** (**deployed 2026-12-01 19:16 UTC**): action `set_strategy_name` (login, magic > 0, name; whitespace/control characters collapsed, max 64; empty
  name deletes the row = automatic detection again; 404 for an unknown account).
- **`dash` v3** (**deployed 2026-12-01 19:15 UTC**): `applyStrategyNames()` renames live strategies (name, ea, link `dash`, status recomputed with the EA's rule),
  marks the EA's chart linked, and renames past trades and period stats (retroactive, also for share links).
  `accountSummary()`: every account in `accounts[]` gets `summary` (freshness, connection, algo, day %, DD %; equity, balance,
  day P&L and float only when balances are shown). `pending_accounts[]` (Master Admin only): logins that have an ingest token
  but no upload yet. Missing table / failed lookups never fail the response.
- **`ingest` v4** (**deployed 2026-12-01 19:14 UTC**): response gains `names` ("magic<TAB>name" lines; empty string when none; omitted when the lookup fails).
- **EA v1.13** (`mt5/PortfolioMonitor.mq5`): `JGetStr` (JSON string decoder), `ApplyDashNames`; naming priority is
  dashboard > `InpNameOverrides` > automatic. A removed dashboard name goes back to detection only after the backend has
  answered once (no flapping on a restart without network). Telegram info alert when a magic is named from the dashboard.
  Compiles with MetaEditor64: 0 errors, 0 warnings. Owner confirmed compiling in the live terminal (checked 2026-12-03T20:53 UTC on active account `35911237`; local `D0E8209F...\MQL5\Experts\` copy still holds the 2026-12-01 build).
- **Dashboard (`dpl_5RLmBpTZGpahYHjsZm1dpfRdBit3`, deployed 2026-12-01 19:40 UTC)**:
  - Account switcher (`js/accounts.js`) replaces the `<select>`: current account under the title as a button; the list shows
    each account's state dot and text, equity and today's P&L (% only when hidden), pending accounts, search above 6 accounts,
    arrow keys / Escape, and "+ Add an MT5 account" (opens Admin with the steps). Hidden for a single-account share link.
  - Strategy naming (`js/naming.js`): "Not identified" + **Name it** for unresolved strategies, ✎ for the rest (Master Admin
    only); dialog with the EAs on charts (same symbol first, magics each already owns), custom name, *Back to automatic*.
    Info banner with the count and *Show them* (new status filter "Not identified"). Unresolved names in positions, trades and
    curves read `#magic (not identified)`. One-off confirmation in the status line after saving.
- Fixed while testing: the account summary / names / token lookups now tolerate a non-list response instead of returning 500
  (the same guard in `ingest`, where a crash would have failed the EA's upload).
- Tested: new suite (`applyStrategyNames` statuses and linking, `accountSummary` with/without balances, dash handler for admin
  vs share incl. scoping and missing table, ingest wire format with quotes/tabs and failure path, admin validation /
  sanitising / delete / 404) - pass; v1.3 and v1.4 suites still pass. Local browser verification against mock DB passed;
  live deployment verified via `execute_sql` + `get_advisors` (`0008`), live CORS/`401` smoke tests (`ingest` v4, `dash` v3,
  `admin` v4), HTTP SHA1 parity across all 18 `dashboard/` assets on Vercel production (`dpl_5RLmBpTZGpahYHjsZm1dpfRdBit3`),
  and live browser load of `https://ea-portfolio-monitor.vercel.app` (`#acctSw`, 9-strategy naming banner, `GET /dash?range=7d` 200, 0 console/network errors).

---

## [v1.4] - 2026-12-01 - server-side offline watchdog

### Diagnosed (no code change needed) - 2026-12-01
- **"EAs on charts: 7" when only 5 EAs (+ monitor) are attached** on account 375058340. Proven from the
  monitor's own upload (`live_state.payload.attached`, 16:38 UTC): 7 entries, 2 of them with an empty EA
  name, both `XAUUSD.vx H1` charts that have no EA. In the running (pre-fix) build,
  `ChartGetString(id, CHART_EXPERT_NAME)` returns NULL for a chart without an EA, and NULL passes the old
  `if(ea != "")` test, so empty charts were counted. The same empty entries were added as an EA-name
  candidate, which is why unresolved strategies display as `? ( / SMC-Gold_v1.3 / ...)` with a blank
  first name. **Already fixed in the repo** since v1.10-repo: `ScanCharts()` maps NULL to "" and trims
  (`mt5/PortfolioMonitor.mq5` ~line 903) and `LinkStrategies()` skips empty names (~line 830). Takes effect
  once v1.12 is compiled in the terminal.
- **Not a bug, but a naming limitation**: all 5 EAs trade `XAUUSD.vx`, so the "one EA per symbol" rule
  cannot name them. Only magics whose order comment contains the EA name were matched (1401101 = SMC-Gold_v1.3,
  900901 = STR_Ladder_Replica_v1.5). 9 magics stay unresolved (`RUNNING?`): 1801400, 22222, 1701200, 99999,
  750750, 122334, 102, 101, 601000. Fix: set the EA input `InpNameOverrides`, e.g. `1801400=DarkMoon,22222=QuantumTitan`
  (the owner must supply the real magic-to-EA mapping).
- Checked and correct in the same screenshot: Day P&L = closed today + current float (21.98 - 3.14 = 18.84);
  Month < Week because the broker month started today (2026-12-01) while the week started Monday 2026-11-30;
  equity/balance/margin level match the terminal.

### Added
Why: every alert came from the monitor EA itself, so if the VPS, the MT5 terminal or the EA died,
nothing said so. The dashboard only showed "Stale" to someone already looking at it.
- **Migration `20261201000007_offline_watchdog.sql`** (applied 2026-12-01 18:12 UTC):
  - enables `pg_net`; adds `accounts.watch boolean default true` (per-account mute) and table
    `watchdog_state` (status online/offline, since, last_notified, notify_count, last_request_id; RLS on, REVOKE ALL).
  - config keys `watchdog_offline_min` (10), `watchdog_remind_min` (240, 0 = off), `watchdog_max_days` (7;
    accounts silent longer are treated as retired and get no messages).
  - `watchdog_check()` run by pg_cron job **`pm-watchdog` every 2 minutes**: Telegram "MONITOR OFFLINE" once,
    "STILL OFFLINE" reminders, "Monitor back online" with approximate downtime (only if the outage was announced).
    Offline and back-online events are also inserted into `alerts` (dedupe_key `wd:off:<epoch>` / `wd:on:<epoch>`,
    no money figures, so share-link scrubbing is unaffected).
  - Telegram credentials live in **Supabase Vault** (secret names `pm_tg_bot_token`, `pm_tg_chat_id`), sent through
    `pm_telegram_send()` (SECURITY DEFINER, executable by nobody but the owner). pg_net is asynchronous; delivery
    results are in `net._http_response` for about 6 hours.
  - Admin RPCs (service_role only): `watchdog_status()` (settings, whether Telegram is set, cron active, per-account
    state, last test result; never the secrets), `watchdog_test()`, `watchdog_set_telegram(token, chat)`.
- **`admin` edge function**: GET returns `watchdog` (null if 0007 is not applied); new actions `set_watchdog`
  (offline 3-1440 min, remind 0 or 15-10080 min), `set_account_watch`, `set_telegram` (validated, write-only,
  error text never echoes the token), `watchdog_test`.
- **Dashboard Admin panel**: new card "3. Offline watchdog" (status line, timing inputs, test button, Telegram
  form that is write-only, per-account status/last Telegram result/mute switch). Accounts card is now "4".
- Tested: admin actions under Node with a fake client (validation, auth, args passed to the RPCs, token not
  echoed) - pass; existing v1.2/v1.3 harness still passes; Admin card driven in the browser against the mock
  backend (test before setup -> clear error, save Telegram, test -> delivered, mute, timing validation, 375 px
  phone width with no page overflow).
- Tested live after applying 0007: `watchdog_check()` run against a fake account (login 999000001) inside a DO block that
  ends in RAISE, so everything rolled back and nothing was sent. All 7 cases behaved as designed: fresh upload -> online, no
  message; 25 min silent -> offline + 1 crit alert; immediate re-run -> no duplicate; last notice 5 h ago -> reminder;
  upload resumes -> back online + info alert "after about 25 min"; muted -> silent; silent 9 days -> retired, silent.
  Afterwards: no test rows left; `anon`/`authenticated` cannot execute any watchdog function, nobody but the owner can
  execute `pm_telegram_send`; cron runs at 18:14 and 18:16 UTC succeeded. Live `admin` v3 returns 401 + CORS on a bad key.
  Live dashboard loads with no console errors and contains the new card. **Not yet verified: a real Telegram delivery**
  (needs the owner's bot token in Vault, then *Send test message*).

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

| 2026-12-01 18:12 | Migration `offline_watchdog` (= file 0007, MCP version 20261201181216) | Supabase | rolled-back live test of `watchdog_check()` (7 cases) passed; grants checked; cron `pm-watchdog` runs succeeded 18:14 / 18:16 |
| 2026-12-01 18:13 | `admin` v3 (v1.4 code) | Supabase | 401 + CORS on bad key, `OPTIONS` 200 |
| 2026-12-01 18:16 | Dashboard v1.4 preview | Vercel `dpl_CMfTnHMUfzwA7NBzNJyYfGWC6Waz` | all 16 file SHA1s match the repo |
| 2026-12-01 18:17 | Dashboard v1.4 production | Vercel `dpl_792p51DRoN3Y2v5zd24HCGUNeVh1` at ea-portfolio-monitor.vercel.app | served files byte-identical to repo; no console errors. Rollback candidate: `dpl_HcaVPaMbwuGKGJnS2R6X4rvuEeBW` (v1.3) |

| 2026-12-01 18:53 | Migration `strategy_names` (= file 0008, MCP version `20261201185322`) | Supabase | RLS enabled (`service_role` only; `anon`/`authenticated` revoked), PK/FK/CHECK constraints, and security advisor (`INFO` no-policy only) verified |
| 2026-12-01 19:14 | `ingest` v4 (v1.5 code) | Supabase | `verify_jwt = false`, `ACTIVE`; 401 + CORS on invalid token, `OPTIONS` 200 |
| 2026-12-01 19:15 | `dash` v3 (v1.5 code) | Supabase | `verify_jwt = false`, `ACTIVE`; 401 + CORS on invalid key, `OPTIONS` 200; live `GET /dash?range=7d` 200 from dashboard |
| 2026-12-01 19:16 | `admin` v4 (v1.5 code) | Supabase | `verify_jwt = false`, `ACTIVE`; 401 + CORS on invalid key, `OPTIONS` 200 |
| 2026-12-01 19:40 | Dashboard v1.5 preview | Vercel `dpl_Bs1ym8QriHbZYf6hhD2F8hVHtAxy` | all 18 file SHA1s in `list_deployment_files` match local `dashboard/` |
| 2026-12-01 19:40 | Dashboard v1.5 production | Vercel `dpl_5RLmBpTZGpahYHjsZm1dpfRdBit3` at ea-portfolio-monitor.vercel.app | all 17 publicly served HTTP assets SHA1-identical to `dashboard/` (200 OK); security headers verified; live browser load rendered `#acctSw` + 9-strategy naming banner against live API with 0 console/network errors. Rollback candidate: `dpl_792p51DRoN3Y2v5zd24HCGUNeVh1` (v1.4) |

| 2026-12-03 21:20 | Migration `streaks` (= file 0009, MCP version `20261203212052`) | Supabase | `get_streaks(35911237)` returned `{max_win: 27, max_loss: 9, cur_streak: 1, total_trades: 423}`; `service_role` execute grant verified |
| 2026-12-03 21:23 | `dash` v4 (v1.6 code) | Supabase | `verify_jwt = false`, `ACTIVE`; `OPTIONS` 200 + `Access-Control-Allow-Origin: *`, `401` on invalid token |
| 2026-12-03 21:24 | Dashboard v1.6 preview | Vercel `dpl_98KJAoVbeyVPAhRQarVSBHgCKHEN` | superseded before production (missing trailing LF in 2 edited files) |
| 2026-12-03 21:26 | Dashboard v1.6 production | Vercel `dpl_6Ht6ELWXGbnA9rcj4UASw1AfTMhb` at ea-portfolio-monitor.vercel.app | all 18 file SHA1s in `list_deployment_files` match local LF SHA1s; HTTP `/`, `/config.js`, `/styles.css`, `/js/render-overview.js` verified `200` SHA1-identical with security headers. Rollback candidate: `dpl_5RLmBpTZGpahYHjsZm1dpfRdBit3` (v1.5) |

| 2026-12-03 21:33 | `dash` v5 (v1.7 code) | Supabase | `verify_jwt = false`, `ACTIVE`; `OPTIONS` 200 + CORS, `401` on invalid token |
| 2026-12-03 21:34 | `admin` v5 (v1.7 code) | Supabase | `verify_jwt = false`, `ACTIVE`; `OPTIONS` 200 + CORS, `401` on invalid token |
| 2026-12-03 21:34 | Dashboard v1.7 preview | Vercel `dpl_wZN8U8SkvDJ1xMA7eXnVDNx3RU4v` | all 18 file SHA1s in `list_deployment_files` match local LF SHA1s |
| 2026-12-03 21:37 | Dashboard v1.7 production | Vercel `dpl_GTARWAwvgzs1r1T1dTw4RpMWHdha` at ea-portfolio-monitor.vercel.app | all 18 `list_deployment_files` SHA1s and all 18 served HTTP assets verified `200` SHA1-identical with security headers; browser verified login UI (desktop & 375 px phone, 0 console errors). Rollback candidate: `dpl_6Ht6ELWXGbnA9rcj4UASw1AfTMhb` (v1.6) |
| 2026-12-03 21:45 | Migration `trade_summary_metrics` (= file 0010, MCP version `20261203214500`) | Supabase | `get_trade_summary(35911237)` returned `{max_win: 27, max_loss: 9, cur_streak: 1, total_trades: 423, wins: 340, losses: 77, gross_win: 48071.96, gross_loss: 33214.49}`; `service_role` execute grant verified |
| 2026-12-03 21:45 | `dash` v6 (v1.8 code) | Supabase | `verify_jwt = false`, `ACTIVE`; `OPTIONS` 200 + `Access-Control-Allow-Origin: *`, `401` on invalid key |
| 2026-12-03 21:45 | Dashboard v1.8 preview | Vercel `dpl_F9JCHaJYAipyiyWxo4cVJJ5bBRsh` | `READY`; all 18 file SHA1s in `list_deployment_files` match local LF SHA1s |
| 2026-12-03 21:52 | Dashboard v1.8 production | Vercel `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp` at ea-portfolio-monitor.vercel.app | `READY`; all 18 `list_deployment_files` SHA1s and all 18 served HTTP assets (`/`, `/index.html`, `/config.js`, `/styles.css`, `js/*.js`) verified `200` SHA1-identical with security headers. Rollback candidate: `dpl_GTARWAwvgzs1r1T1dTw4RpMWHdha` (v1.7) |
| 2026-12-09 04:01 | Dashboard v1.9 preview | Vercel `dpl_nJ9ELLvFpH6EHABgUNfPt9UX46RF` | `READY`; all 20 `list_deployment_files` SHA1s match local LF SHA1s; `/` & `/js/render-overview.js` returned `200` with all 5 security headers |
| 2026-12-09 04:02 | Dashboard v1.9 production | Vercel `dpl_CxHbp1bknE3Pe8gYHv54LY5hHcjz` at ea-portfolio-monitor.vercel.app | `READY`; all 20 `list_deployment_files` SHA1s and all 19 served HTTP assets (`/`, `/config.js`, `/styles.css`, 16 `js/*.js`) + `/index.html` (`308` -> `/`) verified `200` SHA1-identical with all 5 security headers; browser verified live login UI & `#kAdv` (`1280x800` & `375x812`), 0 console/network errors, no horizontal overflow. Rollback candidate: `dpl_2QESbfHCsjKjEKgcnDAnZCcTcBRp` (v1.8) |

### How to deploy (as done above)
- **Migrations**: Supabase MCP `apply_migration` or the SQL Editor. Avoid `supabase db push`: the remote
  migration history uses MCP version numbers, not the local file names.
- **Edge functions**: Supabase MCP `deploy_edge_function` (or `supabase functions deploy <name> --no-verify-jwt`),
  always with `verify_jwt = false` (the functions check their own tokens). Order: migrations first.
- **Dashboard**: Vercel project `ea-portfolio-monitor` is linked to GitHub `addy-666/ea-portfolio-monitor` (`Root Directory = dashboard`, `Framework = Other`, build command empty, skip-unchanged enabled); pushes to `main` touching `dashboard/` auto-deploy. For manual uploads via the Vercel API/MCP, include the `dashboard/` path prefix on each file entry (matching `Root Directory = dashboard` without overriding `projectSettings.rootDirectory`) to deploy a preview, compare `list_deployment_files` SHA1s with local LF SHA1s, then create the production deployment from the same `{ file, sha, size }` references. Roll back with Vercel's "Promote" on an older deployment.
- **EA**: copy `mt5/PortfolioMonitor.mq5` to the terminal's `MQL5/Experts/`, compile in MetaEditor (F7),
  keep `.ex5` out of git.
