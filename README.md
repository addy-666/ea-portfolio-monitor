# EA Portfolio Monitor

One MT5 expert advisor that watches **every** EA on a trading account, plus a small cloud backend and a web dashboard.

- **Auto-discovery.** The monitor scans every chart in the terminal and every magic number in the account's open positions and trade history. Add or remove bots and they show up or drop off by themselves; there is no list to maintain.
- **Statistics per strategy and for the account.** Today, previous day, week, month and all-time P&L; best and worst float (today, this week, ever); drawdown (now, max, days since peak); profit factor, win rate, expectancy, Sharpe; loss streaks; MAE/MFE per trade; exposure per symbol; margin level.
- **Telegram.** A status report every hour; instant alerts for orphan positions, an EA removed from its chart, algo trading switched off, broker disconnects, the daily loss limit, account drawdown, a strategy's floating loss, and margin level; daily, weekly and monthly reports.
- **Web dashboard.** Equity, drawdown and daily P&L charts, a sortable strategy table, strategy curves, open positions, closed trades and alerts, for any time range. It works on a phone too.

```
 MT5 terminal (VPS)                          Supabase                       Browser / phone
┌───────────────────────┐   HTTPS (1/min)  ┌──────────────────────┐  HTTPS  ┌──────────────────┐
│ PortfolioMonitor.mq5  │ ───────────────► │ ingest  (edge fn)    │         │ dashboard/       │
│  - chart scan         │  x-ingest-token  │ Postgres (RLS: deny) │ ◄────── │  index.html      │
│  - history + live P&L │                  │ dash    (edge fn)    │ x-dash- │  (static, Vercel)│
│  - SQLite state       │ ───► Telegram    └──────────────────────┘  token  └──────────────────┘
└───────────────────────┘     Bot API
```

## Repository layout

| Path | What it is |
|---|---|
| `mt5/PortfolioMonitor.mq5` | The monitor EA. It's a single file with no includes beyond the MT5 standard library. |
| `supabase/migrations/` | Database schema, query functions and the retention job |
| `supabase/functions/ingest` | Receives snapshots from the EA (token: `x-ingest-token`) |
| `supabase/functions/dash` | Read API for the dashboard (token: `x-dash-token`) |
| `supabase/config.toml` | Supabase CLI config (turns off JWT checks for the two functions, because they check their own tokens) |
| `dashboard/` | Static dashboard: one HTML file, no build step, no dependencies |
| `scripts/new-tokens.sh` | Creates or rotates the two access tokens |
| `scripts/serve-dashboard.sh` | Opens the dashboard on http://localhost:8080 |
| `tools/` | Local mocks for developing the dashboard and functions without a backend |
| `AGENT_CONTEXT.md` | Full engineering hand-over (give this to another AI agent or developer) |

## Running locally (no GitHub / Vercel needed)
- **Code**: this folder is already a git repo. To put it on GitHub later:
  `git remote add origin https://github.com/<you>/ea-portfolio-monitor.git && git push -u origin main`
- **Dashboard**: run `./scripts/serve-dashboard.sh` (macOS has python3 built in) and it opens on
  http://localhost:8080. Double-clicking `dashboard/index.html` also works in Chrome.
- **EA without any backend**: leave *Ingest token* empty. Telegram reports, alerts and the chart panel
  work on their own; only the web dashboard needs Supabase.
- **Fully offline backend** (optional, not recommended for a 24/7 monitor): `supabase start` runs
  Postgres + the functions in Docker on your Mac, but an EA on a VPS cannot reach your Mac without a
  tunnel (ngrok / cloudflared), and the Mac must stay awake.

## Setup on a new machine or account

### 1. Supabase (free tier is plenty)
```bash
npm i -g supabase                       # or: brew install supabase/tap/supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase db push                        # applies supabase/migrations
supabase functions deploy ingest --no-verify-jwt
supabase functions deploy dash   --no-verify-jwt
./scripts/new-tokens.sh                 # prints 2 tokens + an SQL snippet
```
Run the printed SQL in **Supabase → SQL editor**. Keep both tokens. The database stores only their SHA-256 hashes.

If `db push` fails on `pg_cron`, enable the extension under **Database → Extensions → pg_cron** and run it again.

### 2. Dashboard (Vercel, or any static host)
- Set `apiBase` in `dashboard/config.js` to `https://<your-project-ref>.supabase.co/functions/v1`.
- On Vercel: import the repo, set **Root Directory = `dashboard`**, set **Framework = Other**, and leave the build command empty. Every push to `main` redeploys.
- Open the site and enter the **dashboard key**. It is stored only in that browser.
- The page also works if you simply open `index.html` from disk, or host it on GitHub Pages, Netlify or Cloudflare Pages.

### 3. Telegram
1. Message **@BotFather** → `/newbot` → copy the **bot token**.
2. Send your new bot any message, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.
   For a group, add the bot to the group and use the group's (negative) id.

### 4. MT5 (on the VPS)
1. Copy `mt5/PortfolioMonitor.mq5` to `MQL5/Experts/` (File → Open Data Folder), then compile it in MetaEditor (F7).
2. **Tools → Options → Expert Advisors → Allow WebRequest for listed URL**, and add:
   - `https://api.telegram.org`
   - `https://<your-project-ref>.supabase.co`
3. Open **one** extra chart (any symbol, for example EURUSD H1) and attach **PortfolioMonitor**. Fill in:
   - Telegram: *Bot token*, *Chat ID*
   - Web dashboard: *Ingest URL* (`https://<ref>.supabase.co/functions/v1/ingest`) and *Ingest token*
4. Within a few seconds you get "Portfolio monitor started" plus a first status report on Telegram, and the dashboard fills in within a minute.

Only run **one** monitor per account, in the same terminal as the EAs, because the chart scan can only see its own terminal. If an EA trades the same account from another terminal, its positions still count in every statistic, but it shows as *Orphan*/*Stopped*. To watch several accounts, run one monitor in each terminal; the dashboard has an account selector.

## How EAs are identified
- A **strategy** is one magic number. Manual trades (magic 0) are tracked as "Manual trades".
- Each magic number is matched to an EA name automatically, in this order:
  1. the magic trades a symbol on whose chart **exactly one** EA is attached;
  2. if several EAs share that symbol, the EA name appears in the order comment;
  3. it is within ±10 of a magic already matched to one of those EAs (for example pyramid or basket magics).
- If two different EAs trade the same symbol and none of these rules decides, the strategy shows as `? (EA1 / EA2)`. Use the optional input *Name overrides*, for example `9999=ESCOBAR,2001=Satori`.
- Statuses:
  - **Running**: its EA is on a chart.
  - **Orphan**: it has open positions but its EA is gone. This sends a critical alert.
  - **Stopped**: it has history only.
  - **Idle**: an EA is attached but hasn't traded yet.

## Definitions
- **Float** = profit + swap of open positions. **Closed P&L** = profit + swap + commission + fees of deals.
- **Day/week/month** follow broker server time (midnight; weeks start Monday), the same as MT5 history and D1 candles.
- **Today** on the account uses equity: (equity − deposits today) − equity at broker midnight. On the very first run of a day it falls back to closed today + current float.
- **Strategy drawdown** is measured on that strategy's own closed + floating P&L curve, in $, and as a % of the current balance.
- **Account drawdown** is measured on equity with deposits and withdrawals removed, so a withdrawal is not counted as a loss.
- **Best/worst float** are sampled every second while the monitor runs. Values from before the monitor was installed cannot be known.
- **MAE/MFE** are the worst and best unrealised P&L of each position, also sampled every second.

## Performance
- History is read in full only at start-up, at day, week and month rollover, and every 6 h. In between, only **new** deals are processed, so even accounts with 100k+ deals cost almost nothing.
- Live sampling (once a second) loops only over open positions. The chart scan runs every 10 s. The panel redraws only the labels that changed and makes no synchronous chart calls.
- WebRequest blocks only the monitor's own chart thread; every EA in MT5 runs in its own thread, so trading EAs are never slowed down. Timeouts are 5 s for Telegram and 10 s for the dashboard. Failed sends are retried with back-off.
- State, such as best and worst float, peaks and MAE/MFE, is saved every 30 s to a local SQLite file (`Common/Files/PortfolioMonitor_<login>.sqlite`), so restarts lose nothing.
- Database: about 1 row per minute per account, plus 1 row per strategy every 5 minutes. A daily `pg_cron` job thins anything older than 30 days.
- Dashboard: one ~40 KB page with no libraries. It refreshes every 30 s and pauses while the tab is hidden.

## Security
- All tables have RLS **enabled with no policies**, so the public anon key can read nothing. Only the edge functions (service role) access data.
- Both tokens are random, and only their SHA-256 hashes are stored. Rotate them any time with `scripts/new-tokens.sh`.
- The dashboard key lives in the browser's localStorage. Use **Log out** on shared machines.

## Updating
- EA: replace the `.mq5`, compile, and the attached instance restarts by itself. State is kept in SQLite.
- Backend: `supabase db push` and `supabase functions deploy <name>`.
- Dashboard: push to `main` (Vercel redeploys).

## Roadmap
- **Edge-decay engine**: import backtest baselines (trades/month, win rate, PF, max DD, longest DD, max loss streak, worst float, Monte Carlo DD percentiles), then flag each strategy GREEN / AMBER / RED with live-vs-backtest tests (DD breach, DD duration, loss streak, rolling expectancy z-test / CUSUM, win-rate binomial test, grid depth).
- Telegram commands (`/status`, `/strategy <name>`).
