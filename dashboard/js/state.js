"use strict";
// ------------------------------------------------------------------ state & helpers
const LS = {
  api: "pm_api", key: "pm_key", range: "pm_range", theme: "pm_theme", login: "pm_login",
  privBal: "pm_priv_bal", privName: "pm_priv_name", stratCols: "pm_strat_cols",
  view: "pm_view", paused: "pm_paused", anWin: "pm_an_win", dowMetric: "pm_dow_m",
};
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: k => { try { localStorage.removeItem(k); } catch {} },
};
const CFG = window.PM_CONFIG || {};

function readShareParam() {
  try {
    const hp = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const sp = new URLSearchParams(window.location.search);
    const hTok = (hp.get("share") || "").trim();
    const sTok = (sp.get("share") || "").trim();
    if (!hTok && sTok) {
      sp.delete("share");
      const qs = sp.toString();
      try { history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : "") + "#share=" + encodeURIComponent(sTok)); } catch {}
    }
    return hTok || sTok;
  } catch { return ""; }
}
const URL_SHARE = readShareParam();

const VALID_VIEWS = new Set(["overview", "analytics", "strategies", "activity"]);
const initView = store.get(LS.view);

let S = {
  api: store.get(LS.api) || CFG.apiBase || "",
  key: URL_SHARE || store.get(LS.key) || "",
  shareMode: Boolean(URL_SHARE),
  range: store.get(LS.range) || "7d",
  view: VALID_VIEWS.has(initView) ? initView : "overview",
  login: URL_SHARE ? "" : (store.get(LS.login) || ""),
  data: null,
  adminData: null,
  sel: null,
  inspMagic: null,
  hiddenCurves: new Set(),
  sort: { k: "status", d: 1 },
  // Master Admin privacy mode: the server redacts exactly as for a share link (never client-side only)
  priv: { bal: store.get("pm_priv_bal") === "1", name: store.get("pm_priv_name") === "1" },
  filter: { q: "", status: "all" },
  stratCols: store.get("pm_strat_cols") || "overview",
  anWin: store.get(LS.anWin) || "range",
  anWinManual: Boolean(store.get(LS.anWin)),
  dowMetric: store.get(LS.dowMetric) || "total",
  act: { posQ: "", posSide: "all", posStrat: "all", posNoSl: false, trQ: "", trRes: "all", trSide: "all", trStrat: "all", alLvl: "all", alQ: "" },
  showAllTrades: false,
  flash: "",
  timer: null,
  tickTimer: null,
  paused: store.get(LS.paused) === "1",
  nextRefreshAt: 0,
  busy: false,
  abort: null,
};
let reqSeq = 0;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Toast notification helper. */
function toast(msg, kind = "info", ms = 3200) {
  const host = $("toastHost");
  if (!host || !msg) return;
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s";
    setTimeout(() => el.remove(), 220);
  }, ms);
}

/** Accessible in-app confirmation modal replacing browser confirm() / prompt(). */
let activeConfirmResolve = null;
function confirmDialog({ title = "Confirm action", body = "", okLabel = "Confirm", danger = false, requireText = "", placeholder = "" } = {}) {
  return new Promise(resolve => {
    if (activeConfirmResolve) { activeConfirmResolve(false); activeConfirmResolve = null; }
    activeConfirmResolve = resolve;
    const modal = $("confirmModal"), okBtn = $("confOk"), inpWrap = $("confInputWrap"), inp = $("confInput"), err = $("confErr");
    $("confTitle").textContent = title;
    $("confBody").innerHTML = body;
    okBtn.textContent = okLabel;
    okBtn.className = "btn " + (danger ? "danger-fill" : "pri");
    err.textContent = "";
    const needTxt = String(requireText || "");
    inpWrap.classList.toggle("hide", !needTxt);
    if (needTxt) {
      $("confInputLabel").textContent = `Type "${needTxt}" to confirm`;
      inp.value = "";
      inp.placeholder = placeholder || needTxt;
    }
    const finish = val => {
      modal.classList.add("hide");
      activeConfirmResolve = null;
      resolve(val);
    };
    okBtn.onclick = () => {
      if (needTxt && inp.value.trim() !== needTxt) {
        err.textContent = `Please enter "${needTxt}" exactly to proceed.`;
        inp.focus();
        return;
      }
      finish(true);
    };
    $("confCancel").onclick = () => finish(false);
    $("confClose").onclick = () => finish(false);
    modal.onclick = e => { if (e.target === modal) finish(false); };
    inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); okBtn.click(); } };
    modal.classList.remove("hide");
    (needTxt ? inp : okBtn).focus();
  });
}

function closeConfirmDialog() {
  if (activeConfirmResolve) {
    $("confirmModal").classList.add("hide");
    activeConfirmResolve(false);
    activeConfirmResolve = null;
  }
}

/** Download rows as a CSV file (Excel-friendly, UTF-8 BOM). Cells starting with = + - @ are prefixed
 *  with ' so a spreadsheet never evaluates text coming from the EA (CSV injection). */
function downloadCsv(filename, header, rows) {
  const cell = v => {
    if (v == null || (typeof v === "number" && !isFinite(v))) return "";
    let s = typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v);
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = "\uFEFF" + [header, ...rows].map(r => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileStamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

// ------------------------------------------------------------------ formatting
let CUR = "$";
const fmtN = (v, d = 2) => (v == null || !isFinite(v)) ? "-" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v, sign = true, d = 2) => {
  if (v == null || !isFinite(v)) return "-";
  if (Math.abs(v) < 0.005) v = 0;
  const s = CUR + fmtN(Math.abs(v), d);
  return v < 0 ? "-" + s : (sign && v > 0 ? "+" + s : s);
};
const pct = (v, sign = true) => (v == null || !isFinite(v)) ? "-" : ((sign && v > 0.004 ? "+" : "") + Number(v).toFixed(2) + "%");
const cls = v => (v == null || !isFinite(v)) ? "" : (v > 0.005 ? "pos" : (v < -0.005 ? "neg" : ""));
const compact = v => { const a = Math.abs(v); if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, "") + "M"; if (a >= 1e4) return (v / 1e3).toFixed(0) + "K"; if (a >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, "") + "K"; return String(Math.round(v * 100) / 100); };
const dt = (iso, withDate = true) => { if (!iso) return "-"; const d = new Date(iso); return withDate ? d.toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
const fmtUtcDay = day => new Date(day + "T00:00:00Z").toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });
const ago = ms => { const s = Math.max(0, Math.round(ms / 1000)); if (s < 90) return s + "s ago"; if (s < 5400) return Math.round(s / 60) + "m ago"; if (s < 129600) return Math.round(s / 3600) + "h ago"; return Math.round(s / 86400) + "d ago"; };
const holdStr = sec => { sec = Math.max(0, sec | 0); const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

// "? (EA1 / EA2 / ...)" is the monitor's placeholder for a magic number it could not match to one EA
const stratLabel = (name, magic) => /^\? \(/.test(name || "") ? `#${magic} (not identified)` : (name || `Magic ${magic}`);

// colour follows the entity (magic number), never its rank
const SLOTS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8"];
let colorMap = new Map();
function assignColors(strats) {
  const magics = (strats || []).map(s => s.magic).sort((a, b) => a - b);
  magics.forEach(m => { if (!colorMap.has(m)) colorMap.set(m, colorMap.size < 8 ? SLOTS[colorMap.size] : "--other"); });
}
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const colorOf = m => cssVar(colorMap.get(m) || "--other");
