# AGENT_CONTEXT.md - EA Portfolio Monitor

> **Read this first if you are an AI agent picking up this project.** It is the complete hand-over:
> what the system is, why it was built this way, how every part works, the exact data contracts,
> the current deployment state, what is unverified, and what comes next.
> `README.md` is the human setup guide. This file is the engineering context.

Last updated: 2026-11-09 (v1.0, initial build).

---

## 1. Purpose and the owner's requirements

The owner runs **many MT5 expert advisors (EAs) on one Vantage live account** (MetaTrader 5, hedging account) on a **Windows VPS (Webyne)**. They work as a solo "quant fund manager" and wanted one professional tool to:

1. **Track and monitor every EA's performance** and build statistics: per-strategy and account-level daily/weekly/monthly P&L, daily max, best float, worst float, account drawdown, "everything vital".
2. **Send a Telegram message every hour** with every bot's current status and position details at strategy level, plus alerts.
3. **Discover EAs automatically.** No manual list: bots added to or removed from charts must be picked up by themselves.
4. **Detect edge decay / failure mode.** For example, live drawdown going past a limit derived from the backtest means "stop the strategy". This is **deferred to phase 2** (the "edge-decay engine"); the owner will supply backtest reports first. See §12.
5. **Web dashboard** reading the same data, usable on a phone.
6. **Portable codebase**, kept under git, deployable to any Supabase/Vercel account, following best practices.
7. **Light and resource-friendly.** It must never slow the trading EAs or the terminal.

Owner preferences to respect:
- Present trading or backtest results in terms of a **~$50,000 account** (dollar figures on $50k, with lot size and %).
- Time zone **IST (UTC+05:30)**. Telegram reports show IST time. P&L days follow **broker server midnight** (chosen by the owner).
- The owner's EAs include: ESCOBAR (BTCUSD, magic 9999), SatoriReplica / Satori MultiTrader (XAUUSD grid/DCA), VenusGridReplica / Dark Venus (XAUUSD grid), SpikeFadeEA (NAS100), SMC SCALPGAWD, HabibiHedgePyramid, ORB EAs and others. Several are **grid/basket EAs**, so worst floating P&L and basket depth matter more than per-trade stats.

---

## 2. Architecture

```
 MT5 terminal on Windows VPS                       Supabase (Postgres + Edge Functions)        Browser
┌──────────────────────────────┐  POST JSON 1/min  ┌─────────────────────────────────────┐ GET  ┌────────────────────┐
│ mt5/PortfolioMonitor.mq5     │ ────────────────► │ functions/ingest  (x-ingest-token)  │      │ dashboard/index.html│
│ (attached to ONE spare chart)│                   │ tables (RLS on, no policies)        │◄──── │ static, no deps     │
│  • chart scan → EA names     │                   │ SQL fns get_equity/... (svc role)   │      │ key in localStorage │
│  • deal history → stats      │                   │ functions/dash    (x-dash-token)    │ ───► │                     │
│  • live positions 1/sec      │                   └─────────────────────────────────────┘      └────────────────────┘
│  • SQLite state (Common/Files)│ ──► Telegram Bot API (sendMessage, HTML parse mode)
│  • chart panel               │
└──────────────────────────────┘
```

Design decisions and the reasons for them:
- **A monitor EA, not an external script.** Only MQL5 inside the terminal can see chart attachments (`CHART_EXPERT_NAME`), and it gets real-time positions with zero setup.
- **One EA per account.** MT5 shows all positions of the logged-in account, so one instance sees everything. The chart scan only sees its own terminal, so all EAs should run in the same terminal as the monitor.
- **Supabase Edge Functions as the only data access path.** All tables have RLS enabled **with no policies**, so the anon/public key reads nothing. The functions use the service role and authenticate callers with **random tokens whose SHA-256 hashes** live in `public.config`. This avoids Supabase Auth setup and keeps the dashboard a pure static page.
- **Static dashboard with hand-rolled SVG charts** (no Chart.js and no framework) keeps it ~40 KB with no build step, so it can be hosted anywhere or opened from disk.
- **Incremental history processing.** It is the main performance safeguard (see §8).

---

## 3. Repository map

| Path | Purpose |
|---|---|
| `mt5/PortfolioMonitor.mq5` | The monitor EA. Single file (~1,750 lines); only include is `<Generic\HashMap.mqh>` (MT5 standard library). |
| `supabase/migrations/20261109000001_init.sql` | Tables, indexes, RLS, the query functions `get_equity`, `get_strategy_curve`, `get_daily`, `get_period_stats` (execute granted to `service_role` only). |
| `supabase/migrations/20261109000002_retention.sql` | `prune_old_points()` plus a daily `pg_cron` job. **Not yet applied to the live project** (see §11). |
| `supabase/functions/ingest/index.ts` | Receives EA snapshots. |
| `supabase/functions/dash/index.ts` | Read API for the dashboard. |
| `supabase/config.toml` | Supabase CLI config (`verify_jwt = false` for both functions; they check their own tokens). |
| `dashboard/index.html` | Entire dashboard (HTML + CSS + JS in one file). |
| `dashboard/config.js` | Default `apiBase` and `refreshSeconds`. |
| `dashboard/vercel.json` | Static hosting headers (noindex, nosniff, no-referrer, DENY framing). |
| `scripts/new-tokens.sh` | Generates the ingest token and dashboard key, and prints the SQL to store their hashes. |
| `scripts/serve-dashboard.sh` | Serves the dashboard on http://localhost:8080 with the system python3. |
| `tools/mock_dash_api.py` | Mock `dash` API plus static server with realistic fake data, for dashboard development (key `test`). |
| `tools/mock_postgrest.py` | Minimal PostgREST stand-in to run the `ingest` function locally under Deno (token `tok123`). |
| `tools/sample_ingest_payload.json` | Example EA payload (contract reference). |
| `AGENT_CONTEXT.md` | This file - full engineering hand-over for AI agents / developers. |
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
| Dashboard | `InpDashUrl` | `https://wqihbfdkezdnyauwyprk.supabase.co/functions/v1/ingest` | Change it when moving to another Supabase project. |
| | `InpDashToken` | "" | Ingest token. Empty means no push. |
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
`INPUTS` → `STRATEGY RECORD` (struct `SStrat`) → `GLOBALS` → `SMALL HELPERS` (time, formatting, JSON, emoji) → `STRATEGY REGISTRY` (`EnsureStrategy`, `SName`, `PF`, `WinRate`, `ParseOverrides`) → `DATABASE` (SQLite: `DbOpen`, `LoadState`, `SaveState`, `KvGet/KvSet`) → `OPEN POSITIONS` (`CollectPositions`, `UpdateExc`) → `HISTORY (incremental)` (`ApplyDeal`, `AddClosed`, `FullRebuild`, `IncrementalUpdate`, `ComputeSharpe`, `MergePeaks`) → `CHART SCAN + LINKING` (`ScanCharts`, `LinkStrategies`, `UpdateStatus`, `EaIsLinked`) → `TELEGRAM` (`QueueTg`, `TgSend`, `ProcessTg`) → `ALERTS` (`Notify`, `CheckAlerts`) → `ROLLOVER` (`CheckRollover`, `ResetDay`) → `SAMPLING` (`Sample`) → `REPORTS` (`BuildStatus`, `StrategyBlock`, `PositionLines`, `BuildPeriod`, `ProcessDeals`) → `DASHBOARD PUSH` (`StrategyJson`, `BuildPayload`, `Push`) → `CHART PANEL` (`Cell`, `DropCell`, `DrawPanel`, `OnChartEvent`) → `EVENT HANDLERS` (`OnInit`, `OnDeinit`, `OnTimer`, `OnTradeTransaction`).

### 4.3 Core data model
- **Strategy = one magic number.** `SStrat g_S[]` is indexed through `CHashMap<long,int> g_sIdx`. Magic 0 is "Manual trades".
- `SStrat` fields:
  - Identity: `magic, name, link, cands, symbols(";A;B;"), lastComment, status, attached, orphanAlerted`
  - Live: `pos, lotsB, lotsS, flt`
  - Float extremes: `bestDay/worstDay/bestWeek/worstWeek/bestAll/worstAll`, `maxPosDay/All`, `maxLotsDay/All`
  - Realized: `rDay, rPrevDay, rWeek, rMonth, rAll, comm, swp`
  - Trade stats: `trades, wins, losses, consecL, maxConsecL, grossW, grossL, sumHold, sumMae, worstMae, sumMfe, nExc, sharpe`
  - Drawdown: `peak, peakTime, maxDD, curDD`
  - History scratch: `hcum, hpeak, hdd, hpeakTime`
  - `Init()` and `ResetHist()` reset the fields; `ResetHist` clears only the history-derived ones.
- **Deals array** `g_dTime/g_dNet/g_dS` is time-ordered. `g_dS = -1` marks account-level fees/charges. It is used for period reports and Sharpe.
- **Positions from history** `g_pId/g_pS/g_pSym/g_pDir/g_pOpen/g_pClose/g_pIn/g_pOut/g_pInPx/g_pOutPx/g_pNet/g_pDone`, looked up via `g_pIdx`. A position's strategy comes from the **magic of its first (IN) deal**, so a manual close of an EA trade (close deal magic 0) is still credited to the EA.
- **Closed list** `g_closed[]` holds position indices appended **in close-time order** (deals are processed in time order). Trade stats and streaks are computed in `AddClosed`. The dashboard trade cursor uses binary search on it.
- **Open positions** are snapshotted every second into `g_o*` arrays. `g_posSig` is a signature (ids plus volumes) used to detect any open/close/partial change.
- **MAE/MFE** per position id: `g_xId/g_xMagic/g_xMae/g_xMfe/g_xDirty`, sampled every second and persisted in SQLite `pos_exc`.

### 4.4 Event flow
- `OnInit`:
  1. Load state from SQLite and reset day/week/month extremes if the keys changed while offline.
  2. Run `CollectPositions`, then `FullRebuild`.
  3. Initialise day-start equity. Fallback when unknown: `balance − closedToday − depositsToday`, which treats current float as today's.
  4. Run `ScanCharts`, `Sample`, then `ScanCharts` again.
  5. Set `g_initDone=true`, a 60 s quiet period for attach/remove notices, and the report slot.
  6. Send the "started" message plus a first status report, then start a 1 s timer.
- `OnTimer` (every 1 s):
  1. Every 6 h run `FullRebuild`; otherwise run `ComputeSharpe` once an hour.
  2. Run `Sample()`.
  3. Every 10 s run `ScanCharts()`.
  4. Process pending close messages.
  5. Send the hourly report when the clock slot changes.
  6. `ProcessTg()` sends at most one message per second; `Push()` runs at its own interval.
  7. Every 30 s run `SaveState()`; every 2 s run `DrawPanel()`.
- `Sample()`:
  1. `CheckRollover`: on a day, week or month change it runs `FullRebuild` and queues the period report **before** resetting.
  2. `CollectPositions`. If the signature changed, run `IncrementalUpdate()` and **freeze peak/DD updates for 3 s** (`g_ddHoldUntil`). This avoids a false drawdown spike when a position disappears before its closing deal appears in history.
  3. Aggregate per strategy and per symbol, update float extremes, strategy equity (`rAll + flt`) peak and DD, account DD and day stats.
  4. `CheckAlerts`.
- `OnTradeTransaction`: on `TRADE_TRANSACTION_DEAL_ADD`, set `g_dirty` and optionally queue the deal ticket for close messages.

### 4.5 EA discovery and naming (`ScanCharts` + `LinkStrategies`)
- Charts are walked with `ChartFirst/ChartNext`; `ChartGetString(id, CHART_EXPERT_NAME)` gives the attached EA name. The monitor's own chart is skipped.
- Diffing against the previous scan raises "EA attached" (info) and "EA REMOVED" (warn) notices, silenced for the first 60 s after start.
- MQL5 **cannot read another EA's magic number**, so names are inferred. For an unlinked magic, the candidates are the distinct EA names attached to charts whose symbol the magic has traded. Then:
  1. Exactly 1 candidate: link by `symbol`.
  2. Several candidates: link by `comment` if the normalised last entry comment contains or is contained in exactly one candidate name.
  3. Otherwise link by `magic` if the magic is within ±10 of a magic already linked to one of the candidates (pyramid/basket magics).
  4. Otherwise it stays unresolved: `link="?"`, `cands="A / B"`, displayed as `? (A / B)`.
- `InpNameOverrides` always wins (`link="config"`).
- Links are **sticky** (persisted). An unresolved link is retried on every scan.
- Status:
  - `MANUAL` (magic 0)
  - `RUNNING` (linked EA attached on one of its symbols; a non-`symbol` link may also match on any chart of that name, for multi-symbol EAs)
  - `RUNNING?` (unresolved but some EA is on its symbol)
  - `ORPHAN` (has open positions but no EA): a critical alert, sent once per episode
  - `STOPPED`
- Attached EAs with no linked magic are reported as "Attached, no trades yet" (Idle).

### 4.6 Definitions used in calculations
- **Float** = `POSITION_PROFIT + POSITION_SWAP`.
- **Deal net** = `PROFIT + SWAP + COMMISSION + FEE`. Entry-deal commissions count in realized P&L.
- **Cash flows** are deal types `BALANCE`, `CREDIT` and `BONUS`, and are excluded from P&L. Other non-trade deal types (charges, commissions, interest…) count as account fees.
- **Periods** use broker server time from `TimeTradeServer()`. Day = server midnight. Week starts Monday 00:00. Month starts on day 1.
- **Account "Today"** = `(equity − depositsToday) − dayStartEquity`, where day-start equity is captured at rollover.
- **Account DD** uses deposit-adjusted equity: `adj = equity − netDeposits`. `ddPct = (peakAdj − adj)/(peakAdj + netDeposits)`. History is seeded from the balance curve.
- **Strategy DD** is on `rAll + flt`. The % is relative to the **current balance**. Peaks are seeded from the realized curve in history, then refined by 1 s samples (persisted).
- **Sharpe** uses the daily net P&L series (weekdays, plus weekend days that had deals), `mean/std·√252`, with at least 10 days.
- **PF** = grossWin/grossLoss (999 when there are no losses). **Expectancy** = net/trades. **Win rate** = wins/trades. Breakeven trades count as trades but not as wins or losses.

### 4.7 Persistence (SQLite in the terminal's **Common/Files**, `PortfolioMonitor_<login>.sqlite`)
- `kv(k,v)`: `day_key, week_key, month_key, day_start_eq, day_peak_adj, day_max_dd, day_max_dd_pct, peak_adj, max_dd_adj, max_dd_pct, trade_cursor, dll_alerted`.
- `strat(...)`: per magic, the name/link/symbols, float extremes, max positions and lots, and peak/peak_time/max_dd.
- `pos_exc(pos_id, magic, mae, mfe)`.
- `eq_snap(ts, balance, equity, flt)`: written every 5 min, a local equity log that is not used yet.

### 4.8 Telegram
- Uses `WebRequest POST https://api.telegram.org/bot<token>/sendMessage` with a JSON body, `parse_mode=HTML` and a 5 s timeout. Emoji are built from code points (`U()` creates surrogate pairs), so the source stays ASCII.
- Queue: at most 200 messages; messages are split at a newline when longer than 3,800 chars.
- Send results: HTTP 400 means resend once as plain text with tags stripped. 401/403/404 means drop the message (config error). Other failures retry every 20 s, up to 30 tries. Error 4014 means the URL is not whitelisted; the EA prints instructions and backs off 120 s.
- Message types:
  - **Status report** (hourly): account block (equity, balance, float, ML, day/week/month, DD, exposure, terminal warnings), then per-strategy blocks sorted running → orphan → manual → stopped, with the biggest float loss first, then idle EAs.
  - **Period reports**: daily, weekly and monthly, ranked by realized P&L. The daily report is skipped on weekend days with no deals.
  - **Alerts** (`Notify(level,key,text,cooldown)`, levels `crit`/`warn`/`info`):
    - disconnected for more than 60 s, and reconnected
    - algo trading off/on
    - margin level
    - daily loss limit
    - account DD
    - strategy float
    - orphan positions
    - EA attached/removed
    - new magic detected
    - magic matched to a name
  - **"Monitor stopped"** on remove, chart close, terminal close or account change.

### 4.9 Performance safeguards (an owner requirement)
- History: a **full** `HistorySelect(0, now)` pass only at init, rollover and every 6 h. Otherwise `IncrementalUpdate()` selects from `lastDealTime − 60 s` and applies only tickets above `g_hLastTicket`.
- Arrays grow geometrically (`GrowDeals/GrowPos`), never one by one.
- The panel caches each label's text+colour+x in `CHashMap<string,string> g_cell`. It only calls `ObjectSet*` (asynchronous) on change, never `ObjectFind/ObjectGet` (synchronous), and calls `ChartRedraw` only when something changed. `OnChartEvent(CHARTEVENT_OBJECT_DELETE)` invalidates the cache if the user deletes a label.
- Each MT5 EA has its own thread, so the blocking `WebRequest` only stalls the monitor. Timeouts are 5 s for Telegram and 10 s for the dashboard, with back-off on failure.
- `OnTick` is empty; everything is timer-driven, which also works on weekends and with no ticks.

---

## 5. Data contract: EA → `ingest`

`POST <InpDashUrl>`, headers `Content-Type: application/json`, `x-ingest-token: <token>`. All times are **broker-server epoch seconds** (server wall clock treated as UTC); `account.srv_offset` (seconds, rounded to 15 min) converts them: `utc = t − srv_offset`.

```jsonc
{
  "v": 1, "ts": <server epoch>, "snap5": <true once per 5-min slot>, "utc": <real UTC epoch>,
  "account": { "login", "server", "company", "currency", "name", "srv_offset", "leverage", "tz_offset_min" },
  "acct": { "balance", "equity", "margin", "free_margin", "margin_level", "float",
            "day_pnl", "day_pnl_pct", "day_start_equity", "day_max_dd", "day_max_dd_pct",
            "real_day", "real_prev_day", "real_week", "real_month",
            "dd_now", "dd_now_pct", "dd_max", "dd_max_pct", "net_deposits", "fees_all",
            "connected", "algo_enabled", "day_key", "week_key", "month_key" },
  "strategies": [ { "magic", "name", "ea", "link", "cands", "status", "symbols", "attached",
                    "pos", "lots_buy", "lots_sell", "float",
                    "best_day", "worst_day", "best_week", "worst_week", "best_all", "worst_all",
                    "max_pos_day", "max_lots_day", "max_pos", "max_lots",
                    "real_day", "real_prev_day", "real_week", "real_month", "real_all", "commission", "swap",
                    "trades", "wins", "losses", "win_rate", "pf", "avg_win", "avg_loss", "expectancy", "sharpe",
                    "peak", "cur_dd", "cur_dd_pct", "max_dd", "max_dd_pct", "days_since_peak",
                    "consec_loss", "max_consec_loss", "avg_hold_min", "avg_mae", "worst_mae", "avg_mfe",
                    "first_deal", "last_deal", "first_seen" } ],
  "exposure":  [ { "symbol", "buy", "sell", "float" } ],
  "attached":  [ { "chart", "name", "symbol", "tf", "linked" } ],
  "positions": [ { "ticket", "magic", "symbol", "type", "lots", "open_px", "sl", "tp", "open_time", "pl", "mae", "mfe", "comment" } ],
  "trades":    [ { "pos_id", "magic", "name", "symbol", "dir", "lots", "open_time", "close_time", "open_px", "close_px", "net", "mae", "mfe" } ],
  "alerts":    [ { "ts", "level", "text" } ]
}
```
- `trades` is a **batch of up to 300 closed positions** with `close_time ≥ trade_cursor` (the cursor is persisted in kv). On HTTP 200 the cursor advances to the max `close_time` in the batch. Trades at exactly the cursor second are resent, which is harmless because of the upsert. On first run the whole history backfills at 300 trades per 3 s.
- `alerts` are cleared from the EA queue after a 200 response.
- Response: `{"ok":true,"trades":n}`, or 401 / 400 / `500 {"ok":false,"errors":[...]}`.

## 6. Database (Supabase Postgres, schema `public`)

| Table | Key | Written by ingest | Notes |
|---|---|---|---|
| `config(key,value)` | key | - | `ingest_token_sha256`, `dash_token_sha256` |
| `accounts` | login | upsert each push | `srv_offset`, `company`, `server`, … |
| `live_state(login, payload jsonb, updated_at)` | login | upsert each push | Full payload minus trades and alerts. The dashboard's live source. |
| `equity_points(login, ts, balance, equity, flt)` | (login, ts) | upsert, ts truncated to the minute | 1/min |
| `strategy_points(login, magic, ts, real_all, flt, eq, pos)` | (login, magic, ts) | when `snap5` | 1 per 5 min per strategy |
| `trades(login, pos_id, magic, strategy, symbol, dir, lots, open_time, close_time, close_day, open_px, close_px, net, mae, mfe, hold_sec)` | (login, pos_id) | upsert | `close_day` = broker calendar day |
| `alerts(id, login, ts, level, text)` | id | insert | |

SQL functions (granted to `service_role` only):
- `get_equity(login, since, bucket_s)`: last balance/equity/float per bucket plus `eq_min`.
- `get_strategy_curve(login, since, bucket_s)`: last `real_all/flt/eq` per magic and bucket, plus `eq_min`.
- `get_daily(login, since_date)`: per broker day and magic: net, n, wins.
- `get_period_stats(login, since)`: per magic over closed trades: n, wins, losses, gross win/loss, net, avg hold, avg/worst MAE, best/worst, lots.
- `prune_old_points()` (retention migration): equity points thinned to 15-min after 30 days, strategy points to hourly after 30 days, alerts deleted after 180 days, run daily by `pg_cron` at 03:17 UTC.

## 7. Dashboard API: `GET <apiBase>/dash?range=1d|7d|30d|90d|365d|all&login=<optional>`

Header `x-dash-token`. Bucket sizes per range: 120 s, 900 s, 1 h, 3 h, 12 h, 1 d (strategy curve bucket is at least 300 s). The daily series covers at least 120 days. Up to 1,000 trades and 150 alerts are returned.

Returns `{ server_time, login, accounts[], live{payload, updated_at}, equity[], strategy_curve[], daily[], period_stats[], trades[], alerts[], errors[] }`. When no account exists yet it returns `{accounts:[], live:null}`.

### Dashboard UI (`dashboard/index.html`)
- **Login**: API base plus dashboard key, stored in `localStorage` (`pm_api`, `pm_key`; also `pm_range`, `pm_theme`, `pm_login`). A 401 logs the user out.
- **Header**: account selector (hidden with one account), Live/Stale chip (stale when more than 180 s old), broker connection and algo trading chips, range buttons, theme toggle, logout.
- **Banners**: stale data, disconnected, algo off, orphan strategies.
- **KPI tiles**:
  - Equity
  - Floating P&L
  - Today
  - Week (closed)
  - Month (closed)
  - DD now
  - Max DD
  - Margin level
- **Charts** (hand-rolled SVG, crosshair and tooltip on hover):
  - Account equity: equity and balance, two series, one axis.
  - Drawdown: underwater %, computed client-side from bucket minima versus the running peak within the range.
  - Daily closed P&L: signed bars.
  - Strategy P&L curves: change since the start of the range.
- **Tables**:
  - Strategies table: sortable, about 26 columns of live and range stats. Click a row to filter the curve, positions and trades to that strategy.
  - Open positions, sorted worst first.
  - Closed trades: up to 400 rows shown.
  - Alerts feed.
  - Exposure.
  - EAs on charts.
- **Styling**: the dataviz reference palette. Categorical colours follow the entity (by magic, in sorted order, 8 slots, then gray). P&L sign uses diverging blue (+) and red (−), and the text always carries a +/− sign. Status colours (good/warning/critical) are used only for states. Light and dark mode are selected via `prefers-color-scheme` or the toggle.
- Refreshes every `refreshSeconds` (30), paused while the tab is hidden; re-renders on resize (debounced).

---

## 8. Security model
- No table is readable with the anon key: RLS is on and there are no policies. The functions use the service role internally.
- Token check: `sha256(header) === config.<name>_sha256`. The hash is cached for 5 min in the function instance, so a rotated token takes up to 5 min to apply.
- `scripts/new-tokens.sh` rotates the tokens. **Real tokens are never committed** (`.gitignore` covers `tokens.json` and `.env*`).
- The dashboard key lives in browser localStorage. `vercel.json` sets `noindex` and frame denial.

## 9. Current deployment state (as of 2026-11-09)
- **Supabase**:
  - Organisation "Deep's Org" (`gemeitdfrssebdflsvvu`), project **`ea-portfolio-monitor`**, ref **`wqihbfdkezdnyauwyprk`**, region `ap-south-1`, free tier.
  - Applied: the init schema and the `period_stats_fn` (equivalent to `20261109000001_init.sql`). The token hashes are inserted.
  - Edge functions `ingest` (v2) and `dash` (v2) are deployed with `verify_jwt=false` and `npm:@supabase/supabase-js@2` imports.
  - API base: `https://wqihbfdkezdnyauwyprk.supabase.co/functions/v1`.
  - **Not applied:** `20261109000002_retention.sql`. The Supabase MCP asked for a confirmation and timed out.
- **Tokens**: one ingest token and one dashboard key were generated and given to the owner in chat (not stored in the repo). Rotate with the script if needed.
- **Dashboard**: not hosted yet. The owner runs it locally with `scripts/serve-dashboard.sh`. Planned: Vercel project with Root Directory `dashboard`, connected to GitHub so pushes redeploy.
- **GitHub**: not created yet. The repo exists locally with commits. The owner's GitHub accounts include `techdeepsm` and `HoN3YP0T`. Suggested repo name: `techdeepsm/ea-portfolio-monitor` (private).
- **EA**: delivered to the owner, not yet run on the VPS.
- The owner's other, unrelated Supabase project `owlshift` (paused) belongs to their agency. Do not mix data into it.

## 10. Verification status - be honest about this
| Part | Status |
|---|---|
| `ingest` function | Type-checked with Deno and **run end-to-end locally** against `tools/mock_postgrest.py`: auth rejects bad tokens; correct upserts into every table; server-time → UTC conversion correct. |
| `dash` function | Type-checked with Deno. Not run against real data yet. |
| SQL | Applied successfully on the live project. |
| Dashboard | Rendered in headless Chrome against `tools/mock_dash_api.py`: desktop, mobile (390 px), light and dark, tooltips, row selection and login error checked. |
| **EA** | **Never compiled.** MetaEditor was not available in the build environment. It was reviewed line by line, with brackets balanced and every call resolving to a defined function or a standard-library/CHashMap method. **Expect a first compile pass in MetaEditor to surface minor errors or warnings**; fix them before anything else. |
| End-to-end live | Not yet: it needs the EA running on the VPS with WebRequest URLs whitelisted. Then check the Supabase function logs and tables. |

Things worth double-checking at first compile and run:
- `ChartGetString(id, CHART_EXPERT_NAME)` returns names for all charts, including charts loaded after the monitor started.
- `ArrayInitialize` on `datetime[]` with the literal `0`; `MathMax` overload ambiguity; `DatabaseColumn*` signatures.
- The `TextGetSize`-measured char width (`g_cw`) aligning the panel columns on high-DPI VPS displays. Adjust `InpFontSize` or the width table in `DrawPanel` if needed.
- Telegram HTML: any EA name containing `<`, `>` or `&` is escaped (`HtmlEsc`); 400 responses fall back to plain text.
- Netting accounts: `DEAL_ENTRY_INOUT` is treated as a close, which is approximate. Vantage MT5 is hedging, so it is fine.

## 11. Known limitations and open items
- **Retention migration not yet applied** (needs the owner's approval in the Supabase MCP or `supabase db push`).
- Best/worst float, MAE/MFE and float-inclusive DD exist only from the moment the monitor first runs. Earlier history has realized-curve DD only. MAE/MFE for older trades could be rebuilt from M1 bars if ever needed.
- Name inference fails only when two different EAs trade the same symbol with unrelated magics and no name in the comment; use `InpNameOverrides`.
- EAs running in a *different* terminal on the same account are counted in all statistics but show as Orphan/Stopped, because the chart scan is per-terminal.
- Strategy DD % is relative to the current balance, not to a per-strategy allocation. Per-strategy capital allocation is not modelled.
- The dashboard drawdown chart is computed within the selected range only, from bucketed data.
- Not implemented yet: Telegram commands (`/status`, `/strategy`), a dead-man's switch (an external heartbeat such as healthchecks.io to catch a dead VPS), CSV export.

## 12. Next phase - edge-decay / failure-mode engine (designed, not built)
The owner will provide **MT5 backtest reports (HTML/XML) per strategy**. Plan:
1. **Offline (Python)**: parse each report into a trade list. Compute the baseline, scaled to the owner's ~$50k account (show lot size and %):
   - trades/month, win rate, avg win/loss, PF, expectancy and its stdev
   - max DD in $ and %, longest DD duration (underwater days), max consecutive losses
   - worst float / deepest grid level, max hold time
   - a **Monte Carlo** DD distribution (trade-order reshuffle, thousands of runs): 95th and 99th percentile DD, and the 95th percentile underwater duration
2. Store the baselines in a new table `strategy_baselines(magic, …)`, or ship them to the EA as a CSV in Common/Files that it loads.
3. **Live checks**, giving a GREEN / AMBER / RED status per strategy (thresholds configurable):
   | Check | AMBER | RED |
   |---|---|---|
   | Live DD vs backtest | > backtest max DD | > MC 99th percentile, or about 1.5× backtest max |
   | Time in DD | > 75% of longest backtest DD period | > longest backtest DD period |
   | Loss streak | = backtest max | > backtest max |
   | Rolling expectancy (last 30-50 trades) | z < −1.5 vs baseline | z < −2 (or a CUSUM / sequential test for gradual drift) |
   | Win rate | binomial p < 0.10 | p < 0.05 |
   | Grid depth / worst float | > backtest worst float | > 1.3× backtest worst float, or a grid level the backtest never reached |
   | Behaviour | Trade frequency ±50% of expected | No trades in 3× the normal gap; lot size above the expected max; spread at entry wider than the backtest |
4. Telegram: a health badge on each strategy line and an instant alert on any status change. Dashboard: a health column plus a "live vs backtest" panel per strategy.
5. Optional automatic action per strategy: a stop flag (GlobalVariable or file) that the owner's **own** EAs check before opening trades (about 5 lines each). For third-party EAs (Satori, Dark Venus) the monitor can only close positions, never detach them. **Keep auto-closing grids off by default.** Closing a basket at its deepest point is the owner's decision.

## 13. How to work on this codebase
- **EA changes**: keep it a single file. Keep helpers in their section. Never add synchronous chart calls inside the per-second path. Keep the history incremental (`ApplyDeal` must stay O(1) per deal). Persist any new "since monitor start" statistic in SQLite `strat`/`kv` (add columns with `ALTER TABLE` guarded by try or `IF NOT EXISTS` logic, since existing users already have the table).
- **Payload changes**: add fields freely (`live_state.payload` is jsonb and the dashboard reads them defensively). For new history tables, add a migration, an ingest write and a `dash` read.
- **Dashboard**: no dependencies. Test with `python3 tools/mock_dash_api.py` (update the mock data for new fields). Follow the colour rules in §7.
- **Functions**: `deno check supabase/functions/*/index.ts`; run ingest locally with `tools/mock_postgrest.py` (see the file header). Deploy with `supabase functions deploy <name> --no-verify-jwt`.
- **Migrations**: new numbered files in `supabase/migrations/`; never edit applied ones.
- **Commits**: conventional, descriptive messages. Never commit tokens.
