// Portfolio Monitor - Master Admin API.
// Auth: header x-dash-token ONLY matching config.dash_token_sha256 (share tokens are rejected).
// Manages per-account ingest tokens, account labels/cleanup, and read-only share links.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-dash-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function randomToken(prefix: string, len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = prefix;
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

let adminHashCache: { v: string; t: number } | null = null;
async function isMasterAdmin(tok: string): Promise<{ ok: boolean; err?: string }> {
  if (!tok) return { ok: false };
  if (!adminHashCache || Date.now() - adminHashCache.t >= 15_000) {
    const { data, error } = await sb.from("config").select("value").eq("key", "dash_token_sha256").maybeSingle();
    if (error) return { ok: false, err: error.message };
    if (!data?.value) return { ok: false };
    adminHashCache = { v: data.value, t: Date.now() };
  }
  return { ok: (await sha256(tok)) === adminHashCache.v };
}

function parseLogin(v: unknown): number | null {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseLoginsArray(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const set = new Set<number>();
  for (const x of v) {
    const n = parseLogin(x);
    if (n === null) return null;
    set.add(n);
  }
  return set.size > 0 ? Array.from(set).sort((a, b) => a - b) : null;
}

/** A share_links row as the admin UI may see it (never the token hash). */
function publicShare(row: any) {
  if (!row) return row;
  const { token_hash: _h, ...rest } = row;
  return { ...rest, show_name: rest.show_name === true };
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const tok = (req.headers.get("x-dash-token") ?? "").trim();
  const auth = await isMasterAdmin(tok);
  if (auth.err) return json({ error: "auth_lookup_failed" }, 500);
  if (!auth.ok) return json({ error: "unauthorized" }, 401);

  if (req.method === "GET") {
    const [accountsRes, tokensRes, sharesRes] = await Promise.all([
      sb
        .from("accounts")
        .select("login, server, company, currency, name, label, srv_offset, updated_at")
        .order("updated_at", { ascending: false }),
      sb
        .from("account_tokens")
        .select("id, login, label, token_prefix, enabled, created_at, last_used_at")
        .order("created_at", { ascending: false }),
      // "*" so the panel keeps working before the show_name migration is applied; hashes are stripped below
      sb
        .from("share_links")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);
    const err = accountsRes.error || tokensRes.error || sharesRes.error;
    if (err) return json({ error: err.message }, 500);
    return json({
      accounts: accountsRes.data ?? [],
      account_tokens: tokensRes.data ?? [],
      share_links: (sharesRes.data ?? []).map(publicShare),
    });
  }

  if (req.method !== "POST") return json({ error: "method" }, 405);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad json" }, 400);
  }

  const action = String(body?.action ?? "");

  if (action === "create_ingest_token") {
    const login = parseLogin(body.login);
    if (login === null) return json({ error: "invalid login" }, 400);
    const label = String(body.label ?? "").trim().slice(0, 80);
    const token = randomToken("pm_ing_", 32);
    const token_prefix = token.slice(0, 14) + "...";
    const token_hash = await sha256(token);
    const { data, error } = await sb
      .from("account_tokens")
      .insert({ login, label, token_prefix, token_hash, enabled: true })
      .select("id, login, label, token_prefix, enabled, created_at, last_used_at")
      .single();
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, token, record: data }, 201);
  }

  if (action === "toggle_ingest_token") {
    const id = String(body.id ?? "");
    if (!UUID_RE.test(id)) return json({ error: "invalid id" }, 400);
    if (typeof body.enabled !== "boolean") return json({ error: "enabled must be boolean" }, 400);
    const { data, error } = await sb
      .from("account_tokens")
      .update({ enabled: body.enabled })
      .eq("id", id)
      .select("id, login, label, token_prefix, enabled, created_at, last_used_at")
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!data) return json({ error: "not found" }, 404);
    return json({ ok: true, record: data });
  }

  if (action === "delete_ingest_token") {
    const id = String(body.id ?? "");
    if (!UUID_RE.test(id)) return json({ error: "invalid id" }, 400);
    const { error } = await sb.from("account_tokens").delete().eq("id", id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (action === "update_account_label") {
    const login = parseLogin(body.login);
    if (login === null) return json({ error: "invalid login" }, 400);
    const label = String(body.label ?? "").trim().slice(0, 80);
    const { data, error } = await sb
      .from("accounts")
      .update({ label: label || null })
      .eq("login", login)
      .select("login, server, company, currency, name, label, srv_offset, updated_at")
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!data) return json({ error: "account not found" }, 404);
    return json({ ok: true, record: data });
  }

  if (action === "delete_account") {
    const login = parseLogin(body.login);
    const confirm = parseLogin(body.confirm_login);
    if (login === null || confirm !== login) {
      return json({ error: "confirm_login must match login" }, 400);
    }
    const { data: shares, error: shErr } = await sb
      .from("share_links")
      .select("id, allowed_logins")
      .contains("allowed_logins", [login]);
    if (shErr) return json({ error: shErr.message }, 500);
    for (const sh of shares ?? []) {
      const remaining = (sh.allowed_logins as number[]).map(Number).filter((x) => x !== login);
      if (remaining.length === 0) {
        const { error: delShErr } = await sb.from("share_links").delete().eq("id", sh.id);
        if (delShErr) return json({ error: delShErr.message }, 500);
      } else {
        const { error: updShErr } = await sb
          .from("share_links")
          .update({ allowed_logins: remaining })
          .eq("id", sh.id);
        if (updShErr) return json({ error: updShErr.message }, 500);
      }
    }
    for (const tbl of ["account_tokens", "alerts", "trades", "strategy_points", "equity_points", "live_state", "accounts"]) {
      const { error } = await sb.from(tbl).delete().eq("login", login);
      if (error) return json({ error: tbl + ": " + error.message }, 500);
    }
    return json({ ok: true });
  }

  if (action === "create_share_link") {
    const allowed_logins = parseLoginsArray(body.allowed_logins);
    if (!allowed_logins) return json({ error: "allowed_logins must be a non-empty array of account logins" }, 400);
    const label = String(body.label ?? "").trim().slice(0, 80);
    const show_balances = Boolean(body.show_balances);
    const show_name = body.show_name === true;
    let expires_at: string | null = null;
    if (body.expires_days !== undefined && body.expires_days !== null && body.expires_days !== "") {
      const days = Number(body.expires_days);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        return json({ error: "expires_days must be between 1 and 3650" }, 400);
      }
      expires_at = new Date(Date.now() + days * 86400_000).toISOString();
    }
    const token = randomToken("pm_shr_", 28);
    const token_prefix = token.slice(0, 14) + "...";
    const token_hash = await sha256(token);
    const row: Record<string, unknown> = { label, token_prefix, token_hash, allowed_logins, show_balances, enabled: true, expires_at };
    if (show_name) row.show_name = true;   // only sent when needed, so creating links works before the migration
    const { data, error } = await sb
      .from("share_links")
      .insert(row)
      .select("*")
      .single();
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, token, record: publicShare(data) }, 201);
  }

  if (action === "update_share_link") {
    const id = String(body.id ?? "");
    if (!UUID_RE.test(id)) return json({ error: "invalid id" }, 400);
    const patch: Record<string, unknown> = {};
    if (body.label !== undefined) patch.label = String(body.label ?? "").trim().slice(0, 80);
    if (body.show_balances !== undefined) {
      if (typeof body.show_balances !== "boolean") return json({ error: "show_balances must be boolean" }, 400);
      patch.show_balances = body.show_balances;
    }
    if (body.show_name !== undefined) {
      if (typeof body.show_name !== "boolean") return json({ error: "show_name must be boolean" }, 400);
      patch.show_name = body.show_name;
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") return json({ error: "enabled must be boolean" }, 400);
      patch.enabled = body.enabled;
    }
    if (body.allowed_logins !== undefined) {
      const allowed = parseLoginsArray(body.allowed_logins);
      if (!allowed) return json({ error: "allowed_logins must be a non-empty array of account logins" }, 400);
      patch.allowed_logins = allowed;
    }
    if (body.expires_days !== undefined) {
      if (body.expires_days === null || body.expires_days === "") {
        patch.expires_at = null;
      } else {
        const days = Number(body.expires_days);
        if (!Number.isFinite(days) || days <= 0 || days > 3650) {
          return json({ error: "expires_days must be between 1 and 3650" }, 400);
        }
        patch.expires_at = new Date(Date.now() + days * 86400_000).toISOString();
      }
    }
    if (Object.keys(patch).length === 0) return json({ error: "nothing to update" }, 400);
    const { data, error } = await sb
      .from("share_links")
      .update(patch)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!data) return json({ error: "not found" }, 404);
    return json({ ok: true, record: publicShare(data) });
  }

  if (action === "delete_share_link") {
    const id = String(body.id ?? "");
    if (!UUID_RE.test(id)) return json({ error: "invalid id" }, 400);
    const { error } = await sb.from("share_links").delete().eq("id", id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  return json({ error: "unknown action" }, 400);
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    console.error("admin unhandled:", e);
    return json({ error: "internal" }, 500);
  }
});
