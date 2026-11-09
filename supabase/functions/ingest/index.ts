// Portfolio Monitor - ingest endpoint. Receives snapshots from the MT5 PortfolioMonitor EA.
// Auth: header x-ingest-token, compared (sha256) with config.ingest_token_sha256.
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

let hashCache: { v: string; t: number } | null = null;
async function expectedHash(): Promise<string | null> {
  if (hashCache && Date.now() - hashCache.t < 300_000) return hashCache.v;
  const { data } = await sb.from("config").select("value").eq("key", "ingest_token_sha256").single();
  if (!data) return null;
  hashCache = { v: data.value, t: Date.now() };
  return data.value;
}
async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const num = (x: unknown) => (typeof x === "number" && isFinite(x) ? x : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const tok = req.headers.get("x-ingest-token") ?? "";
  const exp = await expectedHash();
  if (!tok || !exp || (await sha256(tok)) !== exp) return json({ error: "unauthorized" }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const a = body?.account;
  if (!a?.login) return json({ error: "missing account" }, 400);

  const login = Number(a.login);
  const off = Number(a.srv_offset ?? 0);                 // broker server time - UTC (seconds)
  const utc = (srv: number) => new Date((srv - off) * 1000).toISOString();
  const srvDay = (srv: number) => new Date(srv * 1000).toISOString().slice(0, 10); // broker calendar day
  const errors: string[] = [];
  const chk = (r: { error: any }, what: string) => { if (r.error) errors.push(`${what}: ${r.error.message}`); };

  chk(await sb.from("accounts").upsert({
    login, server: a.server, company: a.company, currency: a.currency, name: a.name,
    srv_offset: off, updated_at: new Date().toISOString(),
  }), "accounts");

  const { trades, alerts, ...live } = body;
  chk(await sb.from("live_state").upsert({ login, payload: live, updated_at: new Date().toISOString() }), "live");

  const ts = body.ts ? Math.floor(Number(body.ts) / 60) * 60 : null;
  if (ts && body.acct) {
    chk(await sb.from("equity_points").upsert({
      login, ts: utc(ts), balance: num(body.acct.balance), equity: num(body.acct.equity), flt: num(body.acct.float),
    }), "equity");
  }
  if (ts && body.snap5 && Array.isArray(body.strategies)) {
    const rows = body.strategies.map((s: any) => ({
      login, magic: s.magic, ts: utc(ts), real_all: num(s.real_all), flt: num(s.float),
      eq: num((s.real_all ?? 0) + (s.float ?? 0)), pos: s.pos ?? 0,
    }));
    if (rows.length) chk(await sb.from("strategy_points").upsert(rows), "strategy_points");
  }
  let tradesSaved = 0;
  if (Array.isArray(trades) && trades.length) {
    const rows = trades.map((t: any) => ({
      login, pos_id: t.pos_id, magic: t.magic, strategy: t.name, symbol: t.symbol, dir: t.dir, lots: num(t.lots),
      open_time: utc(t.open_time), close_time: utc(t.close_time), close_day: srvDay(t.close_time),
      open_px: num(t.open_px), close_px: num(t.close_px), net: num(t.net), mae: num(t.mae), mfe: num(t.mfe),
      hold_sec: Math.max(0, Math.round(t.close_time - t.open_time)),
    }));
    const r = await sb.from("trades").upsert(rows);
    chk(r, "trades");
    if (!r.error) tradesSaved = rows.length;
  }
  if (Array.isArray(alerts) && alerts.length) {
    chk(await sb.from("alerts").insert(alerts.map((x: any) => ({
      login, ts: x.ts ? utc(x.ts) : new Date().toISOString(), level: x.level, text: x.text,
    }))), "alerts");
  }
  if (errors.length) return json({ ok: false, errors }, 500);
  return json({ ok: true, trades: tradesSaved });
});
