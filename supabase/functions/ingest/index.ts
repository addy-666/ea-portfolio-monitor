// Portfolio Monitor - ingest endpoint. Receives snapshots from the MT5 PortfolioMonitor EA.
// Auth: header x-ingest-token, matched (sha256) against per-account tokens in public.account_tokens.
// Strict isolation: a token for login A cannot ingest data for login B (returns 403).
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-ingest-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

interface CachedToken {
  id: string;
  login: number;
  enabled: boolean;
  lastUsedMs: number;
  cachedAt: number;
}
const tokenCache = new Map<string, CachedToken>();

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function lookupToken(tokHash: string): Promise<{ row: CachedToken | null; err: string | null }> {
  const now = Date.now();
  const cached = tokenCache.get(tokHash);
  if (cached && now - cached.cachedAt < 15_000) return { row: cached, err: null };

  const { data, error } = await sb
    .from("account_tokens")
    .select("id, login, enabled, last_used_at")
    .eq("token_hash", tokHash)
    .maybeSingle();

  if (error) return { row: null, err: error.message };
  if (!data) {
    tokenCache.delete(tokHash);
    return { row: null, err: null };
  }
  const entry: CachedToken = {
    id: String(data.id),
    login: Number(data.login),
    enabled: Boolean(data.enabled),
    lastUsedMs: data.last_used_at ? Date.parse(data.last_used_at) || 0 : 0,
    cachedAt: now,
  };
  tokenCache.set(tokHash, entry);
  return { row: entry, err: null };
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const validEpoch = (x: unknown): number | null => {
  const n = Number(x);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Dashboard strategy names in the compact form the EA parses: one "magic<TAB>name" per line. */
function formatNames(rows: { magic: unknown; name: unknown }[]): string {
  return rows
    .map((r) => ({ m: Number(r.magic), n: String(r.name ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim() }))
    .filter((r) => Number.isSafeInteger(r.m) && r.m > 0 && r.n !== "")
    .map((r) => r.m + "\t" + r.n)
    .join("\n");
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const tok = (req.headers.get("x-ingest-token") ?? "").trim();
  if (!tok) return json({ error: "unauthorized" }, 401);

  const tokHash = await sha256(tok);
  const { row: tokRow, err: authErr } = await lookupToken(tokHash);
  if (authErr) return json({ error: "auth_lookup_failed" }, 500);
  if (!tokRow || !tokRow.enabled) return json({ error: "unauthorized" }, 401);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad json" }, 400);
  }

  const a = body?.account;
  const login = Number(a?.login);
  if (!Number.isSafeInteger(login) || login <= 0) {
    return json({ error: "missing or invalid account" }, 400);
  }
  if (tokRow.login !== login) {
    return json({ error: "token_account_mismatch" }, 403);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (!tokRow.lastUsedMs || nowMs - tokRow.lastUsedMs > 900_000) {
    tokRow.lastUsedMs = nowMs;
    await sb.from("account_tokens").update({ last_used_at: nowIso }).eq("id", tokRow.id);
  }

  const off = Number.isFinite(Number(a.srv_offset)) ? Math.trunc(Number(a.srv_offset)) : 0; // broker server time - UTC (seconds)
  const utc = (srv: unknown): string | null => {
    const n = validEpoch(srv);
    return n === null ? null : new Date((n - off) * 1000).toISOString();
  };
  const srvDay = (srv: unknown): string | null => {
    const n = validEpoch(srv);
    return n === null ? null : new Date(n * 1000).toISOString().slice(0, 10);
  };

  const errors: string[] = [];
  const chk = (r: { error: any }, what: string) => {
    if (r.error) errors.push(what + ": " + r.error.message);
  };

  chk(
    await sb.from("accounts").upsert(
      {
        login,
        server: a.server ?? null,
        company: a.company ?? null,
        currency: a.currency ?? null,
        name: a.name ?? null,
        srv_offset: off,
        updated_at: nowIso,
      },
      { onConflict: "login" },
    ),
    "accounts",
  );

  const { trades, alerts, ...live } = body;
  chk(await sb.from("live_state").upsert({ login, payload: live, updated_at: nowIso }), "live");

  const rawTs = validEpoch(body.ts);
  const ts = rawTs !== null ? Math.floor(rawTs / 60) * 60 : null;
  const tsIso = ts !== null ? utc(ts) : null;
  if (tsIso && body.acct) {
    chk(
      await sb.from("equity_points").upsert({
        login,
        ts: tsIso,
        balance: num(body.acct.balance),
        equity: num(body.acct.equity),
        flt: num(body.acct.float),
        net_dep: num(body.acct.net_deposits),
      }),
      "equity",
    );
  }

  if (tsIso && body.snap5 && Array.isArray(body.strategies)) {
    const byMagic = new Map<number, any>();
    for (const s of body.strategies) {
      const m = Number(s?.magic);
      if (!Number.isSafeInteger(m)) continue;
      byMagic.set(m, {
        login,
        magic: m,
        ts: tsIso,
        real_all: num(s.real_all),
        flt: num(s.float),
        eq: num((num(s.real_all) ?? 0) + (num(s.float) ?? 0)),
        pos: Number.isFinite(Number(s.pos)) ? Math.trunc(Number(s.pos)) : 0,
      });
    }
    const rows = Array.from(byMagic.values());
    if (rows.length) chk(await sb.from("strategy_points").upsert(rows), "strategy_points");
  }

  let tradesSaved = 0;
  if (Array.isArray(trades) && trades.length) {
    const byPos = new Map<number, any>();
    for (const t of trades) {
      const pid = Number(t?.pos_id);
      if (!Number.isSafeInteger(pid) || pid <= 0) continue;
      const ot = validEpoch(t.open_time);
      const ct = validEpoch(t.close_time);
      byPos.set(pid, {
        login,
        pos_id: pid,
        magic: Number.isSafeInteger(Number(t.magic)) ? Number(t.magic) : null,
        strategy: t.name ?? null,
        symbol: t.symbol ?? null,
        dir: Number.isFinite(Number(t.dir)) ? Math.trunc(Number(t.dir)) : null,
        lots: num(t.lots),
        open_time: utc(t.open_time),
        close_time: utc(t.close_time),
        close_day: srvDay(t.close_time),
        open_px: num(t.open_px),
        close_px: num(t.close_px),
        net: num(t.net),
        mae: num(t.mae),
        mfe: num(t.mfe),
        hold_sec: ot !== null && ct !== null ? Math.max(0, Math.round(ct - ot)) : 0,
      });
    }
    const rows = Array.from(byPos.values());
    if (rows.length) {
      const r = await sb.from("trades").upsert(rows);
      chk(r, "trades");
      if (!r.error) tradesSaved = rows.length;
    }
  }

  if (Array.isArray(alerts) && alerts.length) {
    // The EA re-sends its alert queue until it gets a 200, so alerts are keyed and stored at most once.
    const rows = await Promise.all(alerts.map(async (x: any) => {
      const ts = utc(x?.ts) ?? nowIso;
      const level = String(x?.level ?? "info");
      const text = String(x?.text ?? "");
      return { login, ts, level, text, dedupe_key: await sha256(ts + "|" + level + "|" + text) };
    }));
    if (rows.length) {
      chk(await sb.from("alerts").upsert(rows, { onConflict: "login,dedupe_key", ignoreDuplicates: true }), "alerts");
    }
  }

  // Latest close time stored for this login, in broker-server epoch seconds (0 = no trades stored).
  // The EA compares it with its own upload cursor and re-sends history the backend is missing
  // (account deleted in Admin, or the EA pointed at a new Supabase project).
  let tradesThrough: number | undefined;
  const [last, namesRes] = await Promise.all([
    sb.from("trades").select("close_time").eq("login", login)
      .not("close_time", "is", null).order("close_time", { ascending: false }).limit(1).maybeSingle(),
    sb.from("strategy_names").select("magic, name").eq("login", login).order("magic", { ascending: true }),
  ]);
  if (!last.error) {
    const ms = last.data?.close_time ? Date.parse(last.data.close_time) : NaN;
    tradesThrough = Number.isFinite(ms) ? Math.floor(ms / 1000) + off : 0;
  }

  // Strategy names chosen in the dashboard, as "magic<TAB>name" lines (EA v1.13+ applies them).
  // Left out when the lookup fails (or before migration 0008), so the EA keeps the names it has.
  const names = namesRes.error || !Array.isArray(namesRes.data) ? undefined : formatNames(namesRes.data);

  if (errors.length) return json({ ok: false, errors }, 500);
  return json({ ok: true, trades: tradesSaved, trades_through: tradesThrough, names });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    // Never let an exception escape without a JSON body; the EA logs the HTTP code and retries with back-off
    console.error("ingest unhandled:", e);
    return json({ ok: false, errors: ["internal"] }, 500);
  }
});
