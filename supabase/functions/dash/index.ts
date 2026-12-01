// Portfolio Monitor - read API for the web dashboard.
// Auth: header x-dash-token, compared (sha256) with:
//   1) config.dash_token_sha256 (Master Admin key: full access to all accounts)
//   2) share_links.token_hash    (Read-only share link: scoped to allowed_logins + server-side show_balances toggle)
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-dash-token",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

let adminHashCache: { v: string; t: number } | null = null;
async function getAdminHash(): Promise<{ hash: string | null; err: string | null }> {
  if (adminHashCache && Date.now() - adminHashCache.t < 15_000) return { hash: adminHashCache.v, err: null };
  const { data, error } = await sb.from("config").select("value").eq("key", "dash_token_sha256").maybeSingle();
  if (error) return { hash: null, err: error.message };
  if (!data?.value) return { hash: null, err: null };
  adminHashCache = { v: data.value, t: Date.now() };
  return { hash: data.value, err: null };
}

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

type AuthMode =
  | { role: "admin"; hideBalances: boolean; hideName: boolean }
  | { role: "share"; shareId: string; label: string; allowedLogins: number[]; hideBalances: boolean; hideName: boolean };

async function authenticate(tok: string): Promise<{ auth: AuthMode | null; status: number; error?: string }> {
  if (!tok) return { auth: null, status: 401, error: "unauthorized" };
  const tokHash = await sha256(tok);

  const { hash: adminHash, err: adminErr } = await getAdminHash();
  if (adminErr) return { auth: null, status: 500, error: "auth_lookup_failed" };
  if (adminHash && tokHash === adminHash) return { auth: { role: "admin", hideBalances: false, hideName: false }, status: 200 };

  // select("*") keeps share links working whether or not the show_name migration has been applied yet
  const { data: share, error: shareErr } = await sb
    .from("share_links")
    .select("*")
    .eq("token_hash", tokHash)
    .maybeSingle();

  if (shareErr) return { auth: null, status: 500, error: "auth_lookup_failed" };
  if (!share || !share.enabled) return { auth: null, status: 401, error: "unauthorized" };
  if (share.expires_at && Date.parse(share.expires_at) <= Date.now()) {
    return { auth: null, status: 401, error: "share_link_expired" };
  }
  const allowedLogins = Array.isArray(share.allowed_logins)
    ? share.allowed_logins.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0)
    : [];
  if (!allowedLogins.length) return { auth: null, status: 401, error: "unauthorized" };

  const lastUsedMs = share.last_used_at ? Date.parse(share.last_used_at) || 0 : 0;
  if (!lastUsedMs || Date.now() - lastUsedMs > 900_000) {
    await sb.from("share_links").update({ last_used_at: new Date().toISOString() }).eq("id", share.id);
  }

  return {
    auth: {
      role: "share",
      shareId: String(share.id),
      label: String(share.label || "Shared view"),
      allowedLogins,
      hideBalances: !share.show_balances,
      hideName: share.show_name !== true,
    },
    status: 200,
  };
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const pctOf = (v: unknown, base: number): number | null => {
  const n = num(v);
  return n !== null && base > 0 ? (n / base) * 100 : null;
};

function scrubAlertText(text: string): string {
  return text
    .replace(/[+-]?(?:[A-Z]{3}\s+)?\$[\d,]+(?:\.\d+)?/g, "[hidden]")
    // The EA formats non-USD money as "<CODE> 1,234.56" (any account currency: EUR, USC, INR, ...)
    .replace(/[+-]?\b[A-Z]{3}\s+\d[\d,]*\.\d{2}\b/g, "[hidden]")
    .replace(/[+-]?(?:USD|EUR|GBP|AUD|CAD|CHF|NZD|JPY|SGD|HKD|USC|EUC)\s+[\d,]+(?:\.\d+)?/gi, "[hidden]")
    .replace(/\b\d+(?:\.\d+)?\s*lots?\b/gi, "[hidden] lots");
}

/** Cumulative net deposits per equity row: forward-filled, and rows from before the column
 *  existed take the first known value, so cash flows are never counted as P&L. 0 if unknown. */
function fillNetDep(rows: any[]): number[] {
  const out: (number | null)[] = [];
  let last: number | null = null;
  for (const r of rows) {
    const v = num(r?.net_dep);
    if (v !== null) last = v;
    out.push(last);
  }
  const first = out.find((v) => v !== null) ?? 0;
  return out.map((v) => (v === null ? first : v));
}

/** Removes the account holder's name (share links unless show_name is on; admin privacy mode). */
function stripHolderName<T extends Record<string, unknown>>(o: T): T {
  const { name: _name, ...rest } = o;
  return rest as T;
}

function redactResponse(
  liveRow: { payload: any; updated_at: string } | null,
  eqRows: any[],
  scRows: any[],
  dailyRows: any[],
  statsRows: any[],
  tradeRows: any[],
  alertRows: any[],
) {
  const rawPayload = liveRow?.payload ?? null;
  const rawAcct = rawPayload?.acct ?? null;
  const acctBal = num(rawAcct?.balance) ?? num(eqRows[eqRows.length - 1]?.balance) ?? 0;
  const dayStartEq = num(rawAcct?.day_start_equity) ?? 0;

  let redactedLive = liveRow;
  if (liveRow && rawPayload) {
    const p = { ...rawPayload };
    if (rawAcct) {
      p.acct = {
        ...rawAcct,
        float_pct: pctOf(rawAcct.float, acctBal),
        real_day_pct: dayStartEq > 0 ? pctOf(rawAcct.real_day, dayStartEq) : pctOf(rawAcct.real_day, acctBal),
        real_prev_day_pct: pctOf(rawAcct.real_prev_day, acctBal),
        real_week_pct: pctOf(rawAcct.real_week, acctBal),
        real_month_pct: pctOf(rawAcct.real_month, acctBal),
        balance: null,
        equity: null,
        margin: null,
        free_margin: null,
        float: null,
        day_pnl: null,
        day_start_equity: null,
        day_max_dd: null,
        real_day: null,
        real_prev_day: null,
        real_week: null,
        real_month: null,
        dd_now: null,
        dd_max: null,
        net_deposits: null,
        fees_all: null,
      };
    }
    if (Array.isArray(p.strategies)) {
      p.strategies = p.strategies.map((s: any) => ({
        ...s,
        float_pct: pctOf(s.float, acctBal),
        real_day_pct: pctOf(s.real_day, acctBal),
        real_prev_day_pct: pctOf(s.real_prev_day, acctBal),
        real_week_pct: pctOf(s.real_week, acctBal),
        real_month_pct: pctOf(s.real_month, acctBal),
        real_all_pct: pctOf(s.real_all, acctBal),
        best_day_pct: pctOf(s.best_day, acctBal),
        worst_day_pct: pctOf(s.worst_day, acctBal),
        worst_all_pct: pctOf(s.worst_all, acctBal),
        expectancy_pct: pctOf(s.expectancy, acctBal),
        lots_buy: null,
        lots_sell: null,
        float: null,
        best_day: null,
        worst_day: null,
        best_week: null,
        worst_week: null,
        best_all: null,
        worst_all: null,
        max_lots_day: null,
        max_lots: null,
        real_day: null,
        real_prev_day: null,
        real_week: null,
        real_month: null,
        real_all: null,
        commission: null,
        swap: null,
        avg_win: null,
        avg_loss: null,
        expectancy: null,
        peak: null,
        cur_dd: null,
        max_dd: null,
        avg_mae: null,
        worst_mae: null,
        avg_mfe: null,
      }));
    }
    if (Array.isArray(p.exposure)) {
      p.exposure = p.exposure.map((e: any) => {
        const b = num(e.buy) ?? 0;
        const sl = num(e.sell) ?? 0;
        const bias = b > 0 && sl > 0 && Math.abs(b - sl) < 1e-8 ? "HEDGED" : b >= sl ? "LONG" : "SHORT";
        return {
          ...e,
          bias,
          hedged: b > 0 && sl > 0,
          float_pct: pctOf(e.float, acctBal),
          buy: null,
          sell: null,
          float: null,
        };
      });
    }
    if (Array.isArray(p.positions)) {
      p.positions = p.positions.map((pos: any) => ({
        ...pos,
        pl_pct: pctOf(pos.pl, acctBal),
        lots: null,
        pl: null,
        mae: null,
        mfe: null,
      }));
    }
    redactedLive = { ...liveRow, payload: p };
  }

  // Returns and drawdown with deposits/withdrawals removed (same definition as the EA's account DD)
  const baseEq = eqRows.length ? (num(eqRows[0].equity) || num(eqRows[0].balance) || 0) : 0;
  const netDep = fillNetDep(eqRows);
  const nd0 = netDep.length ? netDep[0] : 0;
  let runPeak = -Infinity;
  const equity = eqRows.map((pt: any, i: number) => {
    const eqVal = num(pt.equity) ?? 0;
    const balVal = num(pt.balance);
    const flow = netDep[i] - nd0;
    const adj = eqVal - netDep[i];
    const lowAdj = Math.min(num(pt.adj_min) ?? (num(pt.eq_min) ?? eqVal) - netDep[i], adj);
    runPeak = Math.max(runPeak, adj);
    const ddBase = runPeak + netDep[i];
    return {
      ts: pt.ts,
      eq_ret_pct: baseEq > 0 && pt.equity != null ? ((eqVal - flow - baseEq) / baseEq) * 100 : null,
      bal_ret_pct: baseEq > 0 && balVal !== null ? ((balVal - flow - baseEq) / baseEq) * 100 : null,
      dd_pct: ddBase > 0 ? ((lowAdj - runPeak) / ddBase) * 100 : 0,
      balance: null,
      equity: null,
      eq_min: null,
      flt: null,
      net_dep: null,
      adj_min: null,
    };
  });

  const firstCurveEq = new Map<number, number>();
  for (const r of scRows) {
    const m = Number(r.magic);
    if (!firstCurveEq.has(m) && num(r.eq) !== null) firstCurveEq.set(m, Number(r.eq));
  }
  const strategy_curve = scRows.map((r: any) => {
    const m = Number(r.magic);
    const b0 = firstCurveEq.get(m);
    const eqVal = num(r.eq);
    return {
      magic: r.magic,
      ts: r.ts,
      eq_pct: acctBal > 0 && eqVal !== null && b0 !== undefined ? ((eqVal - b0) / acctBal) * 100 : null,
      real_all: null,
      flt: null,
      eq: null,
      eq_min: null,
    };
  });

  const daily = dailyRows.map((r: any) => ({
    ...r,
    net_pct: pctOf(r.net, acctBal),
    net: null,
  }));

  const period_stats = statsRows.map((r: any) => {
    const gw = num(r.gross_win) ?? 0;
    const gl = num(r.gross_loss) ?? 0;
    return {
      ...r,
      pf: gl > 0 ? gw / gl : gw > 0 ? 999 : 0,
      net_pct: pctOf(r.net, acctBal),
      gross_win: null,
      gross_loss: null,
      net: null,
      avg_mae: null,
      worst_mae: null,
      best: null,
      worst: null,
      lots: null,
    };
  });

  const trades = tradeRows.map((t: any) => {
    const n = num(t.net);
    return {
      ...t,
      result: n === null ? "flat" : n > 0 ? "win" : n < 0 ? "loss" : "flat",
      net_pct: pctOf(n, acctBal),
      lots: null,
      net: null,
      mae: null,
      mfe: null,
    };
  });

  const alerts = alertRows.map((a: any) => ({
    ...a,
    text: scrubAlertText(String(a.text ?? "")),
  }));

  return { live: redactedLive, equity, strategy_curve, daily, period_stats, trades, alerts };
}

const RANGES: Record<string, { days: number; bucket: number }> = {
  "1d": { days: 1, bucket: 120 },
  "7d": { days: 7, bucket: 900 },
  "30d": { days: 30, bucket: 3600 },
  "90d": { days: 90, bucket: 3 * 3600 },
  "365d": { days: 365, bucket: 12 * 3600 },
  "all": { days: 3650, bucket: 86400 },
};

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "method" }, 405);

  const tok = (req.headers.get("x-dash-token") ?? "").trim();
  const authRes = await authenticate(tok);
  if (!authRes.auth) return json({ error: authRes.error ?? "unauthorized" }, authRes.status);
  const authMode = authRes.auth;
  const isShare = authMode.role === "share";

  const u = new URL(req.url);
  // Master Admin privacy mode (e.g. screen sharing): ask for the same server-side redaction a share link gets.
  // Share links cannot loosen their own settings with these parameters - they only ever tighten.
  if (u.searchParams.get("redact") === "1") authMode.hideBalances = true;
  if (u.searchParams.get("hide_name") === "1") authMode.hideName = true;
  const range = RANGES[u.searchParams.get("range") ?? "7d"] ?? RANGES["7d"];
  const rawLogin = u.searchParams.get("login")?.trim() ?? "";
  let requestedLogin: number | null = null;
  if (rawLogin !== "") {
    if (!/^\d+$/.test(rawLogin)) return json({ error: "invalid login" }, 400);
    requestedLogin = Number(rawLogin);
    if (!Number.isSafeInteger(requestedLogin) || requestedLogin <= 0) {
      return json({ error: "invalid login" }, 400);
    }
  }

  if (authMode.role === "share" && requestedLogin !== null && !authMode.allowedLogins.includes(requestedLogin)) {
    return json({ error: "forbidden" }, 403);
  }

  let acctQuery = sb
    .from("accounts")
    .select("login, server, company, currency, name, label, srv_offset, updated_at")
    .order("updated_at", { ascending: false });
  if (authMode.role === "share") {
    acctQuery = acctQuery.in("login", authMode.allowedLogins);
  }
  const accountsRes = await acctQuery;
  if (accountsRes.error) {
    console.error("dash accounts query:", accountsRes.error.message);
    return json({ error: isShare ? "query_failed" : accountsRes.error.message }, 500);
  }
  const accounts = (accountsRes.data ?? []).map((a: any) => (authMode.hideName ? stripHolderName(a) : a));

  const authMeta = {
    role: authMode.role,
    label: isShare ? authMode.label : "Master Admin",
    hide_balances: authMode.hideBalances,
    hide_name: authMode.hideName,
  };

  if (!accounts.length) {
    return json({
      server_time: new Date().toISOString(),
      auth: authMeta,
      login: requestedLogin,
      accounts: [],
      live: null,
      equity: [],
      strategy_curve: [],
      daily: [],
      period_stats: [],
      trades: [],
      alerts: [],
      errors: [],
    });
  }

  let login: number;
  if (requestedLogin !== null) {
    const exists = accounts.some((a: any) => Number(a.login) === requestedLogin);
    if (!exists) {
      if (authMode.role === "admin") return json({ error: "account not found" }, 404);
      // Share link allows this login, but no snapshot has been ingested for it yet
      return json({
        server_time: new Date().toISOString(),
        auth: authMeta,
        login: requestedLogin,
        accounts,
        live: null,
        equity: [],
        strategy_curve: [],
        daily: [],
        period_stats: [],
        trades: [],
        alerts: [],
        errors: [],
      });
    }
    login = requestedLogin;
  } else {
    login = Number(accounts[0].login);
  }

  const since = new Date(Date.now() - range.days * 86400_000).toISOString();
  const dailySince = new Date(Date.now() - Math.max(range.days, 120) * 86400_000).toISOString().slice(0, 10);

  const [live, eq, sc, daily, stats, trades, alerts] = await Promise.all([
    sb.from("live_state").select("payload, updated_at").eq("login", login).maybeSingle(),
    sb.rpc("get_equity", { p_login: login, p_since: since, p_bucket: range.bucket }),
    sb.rpc("get_strategy_curve", { p_login: login, p_since: since, p_bucket: Math.max(range.bucket, 300) }),
    sb.rpc("get_daily", { p_login: login, p_since: dailySince }),
    sb.rpc("get_period_stats", { p_login: login, p_since: since }),
    sb.from("trades").select("*").eq("login", login).gte("close_time", since)
      .order("close_time", { ascending: false }).limit(1000),
    sb.from("alerts").select("ts, level, text").eq("login", login).order("ts", { ascending: false }).limit(150),
  ]);

  const failed = [live, eq, sc, daily, stats, trades, alerts].filter((r: any) => r.error);
  failed.forEach((r: any) => console.error("dash query:", r.error.message));
  // Share viewers get a generic notice; database messages stay server-side
  const errors = isShare
    ? (failed.length ? ["Some data could not be loaded right now."] : [])
    : failed.map((r: any) => r.error.message);

  let out = {
    live: live.data ?? null,
    equity: eq.data ?? [],
    strategy_curve: sc.data ?? [],
    daily: daily.data ?? [],
    period_stats: stats.data ?? [],
    trades: trades.data ?? [],
    alerts: alerts.data ?? [],
  };

  if (authMode.hideName && out.live?.payload?.account) {
    out.live = { ...out.live, payload: { ...out.live.payload, account: stripHolderName(out.live.payload.account) } };
  }

  if (authMode.hideBalances) {
    out = redactResponse(
      out.live,
      out.equity,
      out.strategy_curve,
      out.daily,
      out.period_stats,
      out.trades,
      out.alerts,
    );
  }

  return json({
    server_time: new Date().toISOString(),
    auth: authMeta,
    login,
    accounts,
    ...out,
    errors,
  });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    // Never let an exception escape without CORS headers (the browser would only see a CORS error)
    console.error("dash unhandled:", e);
    return json({ error: "internal" }, 500);
  }
});
