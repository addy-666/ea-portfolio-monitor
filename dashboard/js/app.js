"use strict";
// ------------------------------------------------------------------ wiring
function setRangeButtons() { document.querySelectorAll("#ranges button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.r === S.range))); }
function setColButtons() { document.querySelectorAll("#stratCols button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.cols === S.stratCols))); }
function syncApiBox() {
  const def = CFG.apiBase || "";
  const cur = $("kApi").value.trim() || S.api;
  const custom = Boolean(def && cur && cur !== def);
  $("kApiReset").classList.toggle("hide", !custom);
  $("kApiHint").textContent = custom ? "· custom server" : (cur ? "" : "· enter URL");
}
function start() {
  $("login").classList.add("hide"); $("app").classList.remove("hide");
  setRangeButtons(); setColButtons(); load(true);
  clearInterval(S.timer); S.timer = setInterval(() => load(false), (CFG.refreshSeconds || 30) * 1000);
}
function logout(msg) {
  clearInterval(S.timer);
  if (S.abort) { try { S.abort.abort(); } catch {} S.abort = null; }
  S.busy = false;
  reqSeq++;
  closeAdmin();
  closeNameModal();
  $("acctSw").open = false;
  if (S.shareMode) {
    S.shareMode = false;
    if (!msg) {
      try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch {}
      const savedKey = store.get(LS.key) || "";
      if (savedKey && S.api) {
        S.key = savedKey;
        S.login = store.get(LS.login) || "";
        S.sel = null; colorMap = new Map();
        start();
        return;
      }
    }
    S.key = "";
    S.login = "";
  } else {
    store.del(LS.key);
    S.key = "";
  }
  S.data = null; S.adminData = null; S.sel = null; colorMap = new Map();
  setStatus("");
  $("app").classList.add("hide"); $("login").classList.remove("hide");
  $("kApi").value = S.api; $("kKey").value = ""; $("kKey").type = "password";
  $("kEye").textContent = "Show"; $("kEye").setAttribute("aria-pressed", "false");
  $("kCaps").classList.add("hide"); $("kErr").textContent = msg || "";
  $("kAdv").open = !S.api; syncApiBox();
}
$("kEye").onclick = () => {
  const show = $("kKey").type === "password";
  $("kKey").type = show ? "text" : "password";
  $("kEye").textContent = show ? "Hide" : "Show";
  $("kEye").setAttribute("aria-pressed", String(show));
  $("kKey").focus();
};
$("kKey").addEventListener("keyup", e => { $("kCaps").classList.toggle("hide", !e.getModifierState?.("CapsLock")); });
$("kKey").addEventListener("keydown", e => { if (e.getModifierState) $("kCaps").classList.toggle("hide", !e.getModifierState("CapsLock")); });
$("kApi").addEventListener("input", syncApiBox);
$("kApiReset").onclick = () => { $("kApi").value = CFG.apiBase || ""; store.del(LS.api); syncApiBox(); };
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  if ($("kGo").disabled) return;
  const apiUrl = ($("kApi").value.trim() || CFG.apiBase || "").trim();
  const keyVal = $("kKey").value.trim();
  $("kErr").textContent = "";
  if (!apiUrl) { $("kErr").textContent = "Enter the API base URL in Connection settings."; $("kAdv").open = true; $("kApi").focus(); return; }
  if (!keyVal) { $("kErr").textContent = "Enter your access key or password."; $("kKey").focus(); return; }
  S.api = apiUrl; S.key = keyVal; S.shareMode = false;
  S.sel = null; colorMap = new Map(); S.adminData = null;
  S.login = store.get(LS.login) || "";
  $("kGo").disabled = true; $("kGo").textContent = "Opening...";
  try {
    const d = await api({ range: "1d" });
    if (S.api === (CFG.apiBase || "")) store.del(LS.api); else store.set(LS.api, S.api);
    store.set(LS.key, S.key);
    try { if (window.location.hash.includes("share=")) history.replaceState(null, "", window.location.pathname + window.location.search); } catch {}
    S.data = d;
    start();
  } catch (err) {
    S.key = "";
    if (!err.auth) $("kAdv").open = true;
    $("kErr").textContent = err.auth ? "That key was not accepted." : "Could not reach the API: " + err.message;
  } finally {
    $("kGo").disabled = false; $("kGo").textContent = "Open dashboard";
  }
});
$("ranges").onclick = e => { const r = e.target.dataset.r; if (!r) return; S.range = r; store.set(LS.range, r); setRangeButtons(); load(true); };
$("stratCols").onclick = e => {
  const b = e.target.closest("button[data-cols]"); if (!b) return;
  S.stratCols = b.dataset.cols; store.set(LS.stratCols, S.stratCols); setColButtons();
  if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances));
};
$("logoutBtn").onclick = () => logout("");
$("themeBtn").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const nxt = cur === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = nxt; store.set(LS.theme, nxt); if (S.data) render();
};
$("stratTbl").onclick = e => {
  const nb = e.target.closest("[data-name-magic]");
  if (nb) { openNameModal(Number(nb.dataset.nameMagic)); return; }   // rename button, not a row selection
  const th = e.target.closest("th");
  if (th && th.dataset.k) { S.sort = { k: th.dataset.k, d: S.sort.k === th.dataset.k ? -S.sort.d : (th.classList.contains("l") ? 1 : -1) }; renderStrategies(Boolean(S.data?.auth?.hide_balances)); return; }
  const tr = e.target.closest("tr[data-m]");
  if (tr) { const m = Number(tr.dataset.m); S.sel = S.sel === m ? null : m; const hide = Boolean(S.data?.auth?.hide_balances); renderStrategies(hide); renderCurves(hide); renderTrades(hide); renderPositions(hide); }
};

$("refreshBtn").onclick = () => load(true);
const setPriv = (k, ls, v) => { S.priv[k] = v; store.set(ls, v ? "1" : "0"); S.sel = null; load(true); };
$("privBal").onchange = e => setPriv("bal", LS.privBal, e.target.checked);
$("privName").onchange = e => setPriv("name", LS.privName, e.target.checked);
let qT; $("stratQ").oninput = e => { clearTimeout(qT); qT = setTimeout(() => { S.filter.q = e.target.value; if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances)); }, 120); };
$("stratStatus").onchange = e => { S.filter.status = e.target.value; if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances)); };
$("stratCsv").onclick = exportStrategies;
$("posCsv").onclick = exportPositions;
$("trCsv").onclick = exportTrades;
$("trMore").onclick = () => { S.showAllTrades = !S.showAllTrades; if (S.data) renderTrades(Boolean(S.data.auth?.hide_balances)); };
// close the privacy menu / account switcher when clicking elsewhere
document.addEventListener("click", e => {
  for (const id of ["privMenu", "acctSw"]) { const m = $(id); if (m.open && !m.contains(e.target)) m.open = false; }
});
$("banners").addEventListener("click", e => {
  if (!e.target.closest("#showUnk")) return;
  S.filter.status = "unidentified"; $("stratStatus").value = "unidentified";
  S.filter.q = ""; $("stratQ").value = "";
  renderStrategies(Boolean(S.data?.auth?.hide_balances));
  $("stratTbl").closest(".card").scrollIntoView({ behavior: "smooth", block: "start" });
});

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!$("nameModal").classList.contains("hide")) { closeNameModal(); return; }
  if (!$("adminModal").classList.contains("hide")) closeAdmin();
  if ($("acctSw").open) { $("acctSw").open = false; $("acctBtn").focus(); }
  $("privMenu").open = false;
});
window.addEventListener("hashchange", () => {
  const sh = readShareParam();
  if (sh && sh !== S.key) {
    closeAdmin(); S.adminData = null;   // never leave the Master Admin panel open in a share view
    S.key = sh; S.shareMode = true; S.login = ""; S.sel = null; colorMap = new Map();
    if (S.api) start();
  } else if (!sh && S.shareMode) {
    logout("");
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && S.key && !$("app").classList.contains("hide")) load(true);
});
let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => S.data && render(), 150); });

const th0 = store.get(LS.theme); if (th0) document.documentElement.dataset.theme = th0;
if (S.key && S.api) start(); else logout(S.shareMode && !S.api ? "Missing API base URL" : "");
