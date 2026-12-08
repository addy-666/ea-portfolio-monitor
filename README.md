# EA Portfolio Monitor

One MT5 expert advisor that watches **every** EA on a trading account, plus a multi-account Supabase backend and a web dashboard with Master Admin management and read-only share links.

- **Auto-discovery.** The monitor scans every chart in the terminal and every magic number in the account's open positions and trade history. Add or remove bots and they show up or drop off by themselves; there is no list to maintain.
- **Statistics per strategy and for the account.** Today, previous day, week, month and all-time P&L; best and worst float (today, this week, ever); drawdown (now, max, days since peak); profit factor, win rate, expectancy, Sharpe; loss streaks; MAE/MFE per trade; exposure per symbol; margin level.
- **Telegram.** A status report every hour; instant alerts for orphan positions, an EA removed from its chart, algo trading switched off, broker disconnects, the daily loss limit, account drawdown, a strategy's floating loss, and margin level; daily, weekly and monthly reports.
- **Name strategies from the dashboard.** When several EAs trade the same symbol the monitor cannot tell which magic number is which; press **Name it** next to the strategy and pick its EA. The name is used on the dashboard (past trades too), in share links, and by the monitor in Telegram and on its chart panel (monitor v1.13+).
- **Several MT5 accounts.** Click the account name under the title to switch: each account shows whether it is live, its equity and today's P&L. **+ Add an MT5 account** there walks you through it.
- **Offline watchdog.** A job inside Supabase checks every 2 minutes that each account is still uploading. If the VPS, the terminal or the monitor EA dies, it sends a Telegram alert itself (with reminders while it stays down, and a message when it is back). Set it up in the dashboard under Admin > Offline watchdog.
- **Web dashboard.** Equity, drawdown and daily P&L charts, a sortable and searchable strategy table, strategy curves, open positions, closed trades and alerts, for any time range, with CSV export. Supports multiple MT5 accounts, per-account ingest tokens, and read-only share links where you switch balances/lots and the account holder name on or off per link (enforced server-side). A **Privacy** menu applies the same hiding to your own screen. Works on a phone too.

```
 MT5 terminal (VPS)                          Supabase                        Browser / phone
┌───────────────────────┐   HTTPS (1/min)  ┌───────────────────────┐  HTTPS  ┌──────────────────────┐
│ PortfolioMonitor.mq5  │ ───────────────► │ ingest  (edge fn)     │         │ dashboard/index.html │
│  - chart scan         │  x-ingest-token  │ Postgres (RLS: deny)  │ ◄────── │  - Master Admin UI   │
│  - history + live P&L │  (per account)   │ dash    (edge fn)     │ x-dash- │  - Read-only #share= │
│  - SQLite state       │ ───► Telegram    │ admin   (edge fn)     │  token  │  (static, Vercel)    │
└───────────────────────┘     Bot API      └───────────────────────┘         └──────────────────────┘
```

## Repository layout

| Path | What it is |
|---|---|
| `mt5/PortfolioMonitor.mq5` | The monitor EA. Single file with no includes beyond the MT5 standard library. |
| `supabase/migrations/` | Database schema, query functions, multi-account token/share tables, and retention job |
| `supabase/functions/ingest` | Receives snapshots from the EA (per-account `x-ingest-token`, login-isolated) |
| `supabase/functions/dash` | Read API for the dashboard (Master Admin key or read-only `share_links` token) |
| `supabase/functions/admin` | Master Admin API to manage per-account ingest tokens, share links, and account labels |
| `supabase/config.toml` | Supabase CLI config (`verify_jwt = false` for the three functions; they check their own tokens) |
| `dashboard/` | Static dashboard: plain HTML/CSS/JS (`index.html`, `styles.css`, `js/`), no build step, no dependencies |
| `scripts/new-tokens.sh` | Generates or rotates the Master Admin dashboard key (and optionally an account ingest token) |
| `scripts/serve-dashboard.sh` | Opens the dashboard on http://localhost:8080 |
| `scripts/update-mt5-terminals.bat` | Compiles `mt5/*.mq5` once (when needed) and copies `.mq5` + `.ex5` to all detected Windows MT5 terminals |
| `tools/` | Local mocks for developing the dashboard and functions without a backend |
| `AGENT_CONTEXT.md` | Full engineering hand-over (give this to another AI agent or developer) |
| `CHANGELOG.md` | History of every change and deployment, and what is live vs. only in the repo |

## Running locally (no GitHub / Vercel needed)
- **Code**: this folder is already a git repo. To put it on GitHub later:
  `git remote add origin https://github.com/<you>/ea-portfolio-monitor.git && git push -u origin main`
- **Dashboard**: run `./scripts/serve-dashboard.sh` (macOS/Linux) or `python -m http.server 8080 --bind 127.0.0.1` inside `dashboard/` on Windows, and open http://localhost:8080.
- **EA without any backend**: leave *Ingest token* empty. Telegram reports, alerts and the chart panel work on their own; only the web dashboard needs Supabase.
- **Fully offline backend** (optional, not recommended for a 24/7 monitor): `supabase start` runs Postgres + the functions in Docker locally, but an EA on a VPS cannot reach a local machine without a tunnel (`ngrok` / `cloudflared`).

## Setup on a new machine or account

### 1. Supabase (free tier is plenty)
```bash
npm i -g supabase                       # or: brew install supabase/tap/supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase db push                        # applies supabase/migrations
supabase functions deploy ingest --no-verify-jwt
supabase functions deploy dash   --no-verify-jwt
supabase functions deploy admin  --no-verify-jwt
./scripts/new-tokens.sh                 # prints the Master Admin key + SQL
```
Run the printed SQL in **Supabase → SQL Editor** to store `dash_token_sha256` in `public.config`. Keep the Master Admin key safe — the database stores only its SHA-256 hash.

If `db push` fails on `pg_cron`, enable the extension under **Database → Extensions → pg_cron** and run it again.

### 2. Dashboard (Vercel, or any static host)
- `dashboard/config.js` is configured for the current project (`https://nliyfpizsvrypakkiart.supabase.co/functions/v1`). Update `apiBase` if deploying to a different Supabase project.
- On Vercel: import the repo, set **Root Directory = `dashboard`**, set **Framework = Other**, and leave the build command empty. Every push to `main` redeploys.
- Open the site and enter your **Master Admin key** (stored only in that browser's `localStorage`).
- Click **Admin** in the header to:
  1. Generate a **per-account `x-ingest-token`** for each MT5 login (`pm_ing_...`).
  2. Create **read-only share links** (`#share=pm_shr_...`) scoped to selected accounts, optional expiration, and two server-side switches you can change at any time: *Balances / lots* (off = only `%` returns are shared) and *Holder name*.
  3. Set friendly account labels or delete old accounts.

### 3. Telegram
1. Message **@BotFather** → `/newbot` → copy the **bot token**.
2. Send your new bot any message, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.
   For a group, add the bot to the group and use the group's (negative) id.

### 4. MT5 (on the VPS)
1. Run `scripts\update-mt5-terminals.bat` on Windows (double-click or CLI) to compile `mt5/PortfolioMonitor.mq5` and copy `.mq5` + `.ex5` into every detected MT5 terminal (`%APPDATA%\MetaQuotes\Terminal\*\MQL5\Experts\` + portable folders), **or** copy `mt5/PortfolioMonitor.mq5` manually to `MQL5/Experts/` (`File → Open Data Folder`) and compile in MetaEditor (`F7`).
2. **Tools → Options → Expert Advisors → Allow WebRequest for listed URL**, and add:
   - `https://api.telegram.org`
   - `https://nliyfpizsvrypakkiart.supabase.co` (or your own `https://<project-ref>.supabase.co`)
3. Open **one** extra chart (any symbol, for example `EURUSD H1`) and attach **PortfolioMonitor**. Fill in:
   - Telegram: *Bot token*, *Chat ID*
   - Web dashboard: *Ingest URL* (`https://nliyfpizsvrypakkiart.supabase.co/functions/v1/ingest`) and that account's **Ingest token** from the dashboard Admin panel
4. Within a few seconds you get "Portfolio monitor started" plus a first status report on Telegram, and the dashboard fills in within a minute.

Only run **one** monitor per account, in the same terminal as the EAs, because the chart scan can only see its own terminal. If an EA trades the same account from another terminal, its positions still count in every statistic, but it shows as *Orphan*/*Stopped*. To watch several accounts, run one monitor in each terminal with that account's own `x-ingest-token`; the dashboard has an account selector.

## How EAs are identified
- A **strategy** is one magic number. Manual trades (magic 0) are tracked as "Manual trades".
- Each magic number is matched to an EA name automatically, in this order:
  1. the magic trades a symbol on whose chart **exactly one** EA is attached;
  2. if several EAs share that symbol, the EA name appears in the order comment;
  3. it is within ±10 of a magic already matched to one of those EAs (for example pyramid or basket magics).
- If two different EAs trade the same symbol and none of these rules decides, the strategy shows as `? (EA1 / EA2)`. Use the optional input *Name overrides*, for example `9999=ESCOBAR,2001=Satori`.
- **Single EA with multiple magic numbers (sub-strategies):** use *Magic groups* (`InpMagicGroups`, v1.14+) to consolidate a magic range or list into one combined strategy (including combined float, drawdown, PF, Sharpe, Telegram blocks, and curves), e.g. `2078-2096=Leo` or `100-118=Leo@ChartEAName` (add `@ChartEAName` if the `.ex5` file name on the chart differs from the display name).
- Statuses:
  - **Running**: its EA is on a chart.
  - **Orphan**: it has open positions but its EA is gone. This sends a critical alert.
  - **Stopped**: it has history only.
  - **Idle**: an EA is attached but hasn't traded yet.

## Definitions
- **Float** = profit + swap of open positions. **Closed P&L** = profit + swap + commission + fees of deals.
- **Day/week/month** follow broker server time (midnight; weeks start Monday), the same as MT5 history and D1 candles.
- **Today** on the account uses equity: `(equity − deposits today) − equity at broker midnight`. On the very first run of a day it falls back to closed today + current float.
- **Strategy drawdown** is measured on that strategy's own closed + floating P&L curve, in `$`, and as a `%` of the current balance.
- **Account drawdown** is measured on equity with deposits and withdrawals removed, so a withdrawal is not counted as a loss. The dashboard's drawdown chart and the `%` returns on share links use the same adjustment.
- **Best/worst float** are sampled every second while the monitor runs. Values from before the monitor was installed cannot be known.
- **MAE/MFE** are the worst and best unrealised P&L of each position, also sampled every second.

## Performance
- History is read in full only at start-up, at day, week and month rollover, and every 6 h. In between, only **new** deals are processed, so even accounts with 100k+ deals cost almost nothing.
- Live sampling (once a second) loops only over open positions. The chart scan runs every 10 s. The panel redraws only the labels that changed and makes no synchronous chart calls.
- WebRequest blocks only the monitor's own chart thread; every EA in MT5 runs in its own thread, so trading EAs are never slowed down. Timeouts are 5 s for Telegram and 10 s for the dashboard. Failed sends are retried with back-off.
- State, such as best and worst float, peaks and MAE/MFE, is saved every 30 s to a local SQLite file (`Common/Files/PortfolioMonitor_<login>.sqlite`), so restarts lose nothing.
- Database: about 1 row per minute per account, plus 1 row per strategy every 5 minutes. A daily `pg_cron` job thins anything older than 30 days.
- Dashboard: a single dependency-free page. It refreshes every 30 s and pauses while the tab is hidden.

## Security
- All tables have RLS **enabled with no policies**, and `anon`/`authenticated` table privileges are revoked, so the public anon key can read nothing. Only the edge functions (service role) access data.
- **Master Admin key** (`config.dash_token_sha256`): grants full read access (`dash`) and token/share management (`admin`).
- **Per-account ingest tokens** (`account_tokens`): each `x-ingest-token` is bound to a specific MT5 `login`; pushing for another login returns `403 token_account_mismatch`.
- **Offline watchdog Telegram credentials** are stored encrypted in Supabase Vault (`pm_tg_bot_token`, `pm_tg_chat_id`), written from the Admin panel and never returned by any endpoint; only the database owner can run the function that reads them.
- **Read-only share links** (`share_links`): scoped to `allowed_logins`, optional expiration, and rejected on `/admin`. The account holder's name is only sent when that link's *Holder name* switch is on (`show_name`, off by default). When `show_balances = false`, dollar balances, equity, and lot sizes are stripped **server-side** in `dash` before the JSON response leaves Supabase.
- Plaintext tokens are never committed to git or stored in the database (only SHA-256 hashes + short prefixes). Use **Log out** on shared machines.

## Updating
- EA: pull/update `mt5/PortfolioMonitor.mq5` and run `scripts\update-mt5-terminals.bat` (or replace & compile manually in MetaEditor); attached instances reload while keeping SQLite state.
- Backend: `supabase db push` and `supabase functions deploy <name> --no-verify-jwt`.
- Dashboard: push to `main` (Vercel redeploys).

## Roadmap
- **Edge-decay engine**: import backtest baselines (trades/month, win rate, PF, max DD, longest DD, max loss streak, worst float, Monte Carlo DD percentiles), then flag each strategy GREEN / AMBER / RED with live-vs-backtest tests (DD breach, DD duration, loss streak, rolling expectancy z-test / CUSUM, win-rate binomial test, grid depth).
- Telegram commands (`/status`, `/strategy <name>`).
