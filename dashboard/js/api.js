"use strict";
// ------------------------------------------------------------------ API
const REQ_TIMEOUT_MS = 20000;

/** fetch with a hard timeout, so a hung connection can never freeze the auto-refresh loop. */
async function fetchT(url, opts = {}, outer) {
  const ctrl = new AbortController();
  const onOuter = () => ctrl.abort();
  if (outer) { if (outer.aborted) ctrl.abort(); else outer.addEventListener("abort", onOuter, { once: true }); }
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; ctrl.abort(); }, REQ_TIMEOUT_MS);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    if (timedOut) throw new Error("request timed out after " + REQ_TIMEOUT_MS / 1000 + "s");
    if (e.name === "AbortError") throw e;
    throw new Error("network error - check your connection or the API base URL");
  } finally {
    clearTimeout(t);
    if (outer) outer.removeEventListener("abort", onOuter);
  }
}

async function api(params, signal) {
  const u = new URL(S.api.replace(/\/$/, "") + "/dash");
  Object.entries(params).forEach(([k, v]) => v !== "" && v != null && u.searchParams.set(k, v));
  if (!S.shareMode) {
    if (S.priv.bal) u.searchParams.set("redact", "1");
    if (S.priv.name) u.searchParams.set("hide_name", "1");
  }
  const r = await fetchT(u, { headers: { "x-dash-token": S.key }, cache: "no-store" }, signal);
  if (r.status === 401) throw Object.assign(new Error(S.shareMode ? "This share link is invalid, disabled, or expired." : "Wrong access key"), { auth: true });
  if (r.status === 403) throw Object.assign(new Error("Account not accessible under this share link."), { forbidden: true });
  if (r.status === 404) throw Object.assign(new Error("Account not found"), { notFound: true });
  if (!r.ok) {
    const b = await r.json().catch(() => ({}));
    throw new Error("API error " + r.status + (b.error ? " (" + b.error + ")" : ""));
  }
  const d = await r.json().catch(() => null);
  if (!d || typeof d !== "object") throw new Error("unexpected response from the API");
  return d;
}

async function adminApi(method = "GET", body = null) {
  const u = S.api.replace(/\/$/, "") + "/admin";
  const opts = { method, headers: { "x-dash-token": S.key }, cache: "no-store" };
  if (body !== null) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetchT(u, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ("Admin API error " + r.status));
  return d;
}

async function load(force, retried = false) {
  if (!force && (S.busy || document.hidden)) return;
  if (force && S.abort) { try { S.abort.abort(); } catch {} }
  const seq = ++reqSeq;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  S.abort = ctrl;
  S.busy = true;
  $("refreshBtn")?.classList.add("spin");
  try {
    const d = await api({ range: S.range, login: S.login }, ctrl?.signal);
    if (seq !== reqSeq) return;
    S.data = d;
    S.lastOk = Date.now();
    try {
      render();
    } catch (e) {
      // A malformed payload must not leave a half-drawn page without saying so
      console.error(e);
      setStatus("Display error: " + e.message + " - showing what could be drawn", true);
      return;
    }
    // a one-off confirmation (e.g. after naming a strategy) shows once, then clears with the next refresh
    setStatus(S.flash || "");
    S.flash = "";
  } catch (e) {
    if (e.name === "AbortError" || seq !== reqSeq) return;
    if (e.auth) { logout(e.message); return; }
    if (!retried && (e.forbidden || (e.notFound && S.login))) {
      S.login = "";
      if (!S.shareMode) store.del(LS.login);
      return load(true, true);
    }
    const since = S.lastOk ? " · last good data " + ago(Date.now() - S.lastOk) : "";
    setStatus("Refresh failed: " + e.message + since + " · retrying automatically", true);
  } finally {
    if (seq === reqSeq) { S.busy = false; S.abort = null; $("refreshBtn")?.classList.remove("spin"); }
  }
}

/** One status line under the header for refresh problems (the old data stays on screen). */
function setStatus(msg, isErr) {
  const el = $("statusBar");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("hide", !msg);
  el.classList.toggle("err", Boolean(isErr));
}
