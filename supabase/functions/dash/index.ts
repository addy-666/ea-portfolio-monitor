// Portfolio Monitor - read API for the web dashboard.
// Auth: header x-dash-token, compared (sha256) with config.dash_token_sha256.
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

let hashCache: { v: string; t: number } | null = null;
async function expectedHash(): Promise<string | null> {
  if (hashCache && Date.now() - hashCache.t < 300_000) return hashCache.v;
  const { data } = await sb.from("config").select("value").eq("key", "dash_token_sha256").single();
  if (!data) return null;
  hashCache = { v: data.value, t: Date.now() };
  return data.value;
}
async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const RANGES: Record<string, { days: number; bucket: number }> = {
  "1d": { days: 1, bucket: 120 },
  "7d": { days: 7, bucket: 900 },
  "30d": { days: 30, bucket: 3600 },
  "90d": { days: 90, bucket: 3 * 3600 },
  "365d": { days: 365, bucket: 12 * 3600 },
  "all": { days: 3650, bucket: 86400 },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const tok = req.headers.get("x-dash-token") ?? "";
  const exp = await expectedHash();
  if (!tok || !exp || (await sha256(tok)) !== exp) return json({ error: "unauthorized" }, 401);

  const u = new URL(req.url);
  const range = RANGES[u.searchParams.get("range") ?? "7d"] ?? RANGES["7d"];
  const accounts = (await sb.from("accounts").select("*").order("updated_at", { ascending: false })).data ?? [];
  if (!accounts.length) return json({ accounts: [], live: null });
  const login = Number(u.searchParams.get("login") ?? accounts[0].login);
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

  return json({
    server_time: new Date().toISOString(),
    login, accounts,
    live: live.data,
    equity: eq.data ?? [],
    strategy_curve: sc.data ?? [],
    daily: daily.data ?? [],
    period_stats: stats.data ?? [],
    trades: trades.data ?? [],
    alerts: alerts.data ?? [],
    errors: [eq, sc, daily, stats, trades, alerts].filter((r: any) => r.error).map((r: any) => r.error.message),
  });
});
