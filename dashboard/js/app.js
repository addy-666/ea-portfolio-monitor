"use strict";
// ------------------------------------------------------------------ wiring & workspace routing
function setRangeButtons() {
  document.querySelectorAll("#ranges button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.r === S.range)));
}
function setColButtons() {
  document.querySelectorAll("#stratCols button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.cols === S.stratCols)));
}
function setView(view, shouldRender = true) {
  if (!VALID_VIEWS.has(view)) view = "overview";
  S.view = view;
  store.set(LS.view, view);
  document.querySelectorAll("#viewTabs [data-view]").forEach(b => {
    b.setAttribute("aria-selected", String(b.dataset.view === view));
  });
  document.querySelectorAll(".view-panel[data-view-panel]").forEach(p => {
    p.classList.toggle("hide", p.dataset.viewPanel !== view);
  });
  if (shouldRender && S.data) {
    render();
    try { window.scrollTo(0, 0); } catch {}
  }
}
function syncApiBox() {
  const def = CFG.apiBase || "";
  const cur = $("kApi").value.trim() || S.api;
  const custom = Boolean(def && cur && cur !== def);
  $("kApiReset").classList.toggle("hide", !custom);
  $("kApiHint").textContent = custom ? "· custom server" : (cur ? "" : "· enter URL");
}

function start() {
  $("login").classList.add("hide");
  $("app").classList.remove("hide");
  setRangeButtons();
  setColButtons();
  setView(S.view, false);
  resetCountdown();
  load(true);
  clearInterval(S.timer);
  clearInterval(S.tickTimer);
  S.timer = setInterval(() => load(false), (CFG.refreshSeconds || 30) * 1000);
  S.tickTimer = setInterval(updateCountdownUi, 1000);
}

function logout(msg) {
  clearInterval(S.timer);
  clearInterval(S.tickTimer);
  if (S.abort) { try { S.abort.abort(); } catch {} S.abort = null; }
  S.busy = false;
  reqSeq++;
  closeAdmin();
  closeNameModal();
  closeAcctLabelModal();
  closeInspector();
  closeConfirmDialog();
  $("acctSw").open = false;
  $("privMenu").open = false;
  $("mobileMore").open = false;

  if (S.shareMode) {
    S.shareMode = false;
    if (!msg) {
      try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch {}
      const savedKey = store.get(LS.key) || "";
      if (savedKey && S.api) {
        S.key = savedKey;
        S.login = store.get(LS.login) || "";
        S.sel = null;
        S.hiddenCurves.clear();
        colorMap = new Map();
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
  S.data = null;
  S.adminData = null;
  S.sel = null;
  S.hiddenCurves.clear();
  colorMap = new Map();
  setStatus("");
  $("app").classList.add("hide");
  $("login").classList.remove("hide");
  $("kApi").value = S.api;
  $("kKey").value = "";
  $("kKey").type = "password";
  $("kEye").textContent = "Show";
  $("kEye").setAttribute("aria-pressed", "false");
  $("kCaps").classList.add("hide");
  $("kErr").textContent = msg || "";
  $("kAdv").open = !S.api;
  syncApiBox();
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
  S.sel = null; S.hiddenCurves.clear(); colorMap = new Map(); S.adminData = null;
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
    $("kGo").disabled = false; $("kGo").textContent = "Open Control Panel";
  }
});

// Workspace navigation
$("viewTabs").onclick = e => {
  const b = e.target.closest("button[data-view]");
  if (b) setView(b.dataset.view, true);
};

// Range & Strategy Controls
$("ranges").onclick = e => {
  const b = e.target.closest("button[data-r]");
  if (!b) return;
  S.range = b.dataset.r;
  store.set(LS.range, S.range);
  if (!S.anWinManual) S.anWin = (S.range === "1d" || S.range === "7d") ? "loaded" : "range";
  setRangeButtons();
  load(true);
};
$("stratCols").onclick = e => {
  const b = e.target.closest("button[data-cols]");
  if (!b) return;
  S.stratCols = b.dataset.cols;
  store.set(LS.stratCols, S.stratCols);
  setColButtons();
  if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances));
};

// Analytics controls
$("anStratSel").onchange = e => {
  S.sel = e.target.value === "all" ? null : Number(e.target.value);
  render();
};
$("anWindow").onclick = e => {
  const b = e.target.closest("button[data-win]");
  if (!b) return;
  S.anWin = b.dataset.win;
  S.anWinManual = true;
  store.set(LS.anWin, S.anWin);
  if (S.data?.live) renderAnalytics(S.data, Boolean(S.data.auth?.hide_balances));
};
$("dowMetric").onclick = e => {
  const b = e.target.closest("button[data-m]");
  if (!b) return;
  S.dowMetric = b.dataset.m;
  store.set(LS.dowMetric, S.dowMetric);
  if (S.data?.live) renderAnalytics(S.data, Boolean(S.data.auth?.hide_balances));
};

// Theme, Logout, Privacy, Refresh/Pause
const toggleTheme = () => {
  const cur = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const nxt = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = nxt;
  store.set(LS.theme, nxt);
  if (S.data) render();
  toast(nxt === "light" ? "Light theme enabled" : "Dark terminal theme enabled", "info", 1800);
};
$("themeBtn").onclick = toggleTheme;
$("mThemeBtn").onclick = () => { $("mobileMore").open = false; toggleTheme(); };
$("logoutBtn").onclick = () => logout("");
$("mLogoutBtn").onclick = () => { $("mobileMore").open = false; logout(""); };

$("refreshBtn").onclick = () => load(true);
$("pauseBtn").onclick = () => {
  S.paused = !S.paused;
  store.set(LS.paused, S.paused ? "1" : "0");
  if (!S.paused) resetCountdown();
  updateCountdownUi();
  if (S.data) render();
  toast(S.paused ? "Auto-refresh paused" : "Auto-refresh resumed", "info", 2000);
};

const setPriv = (k, ls, v) => { S.priv[k] = v; store.set(ls, v ? "1" : "0"); S.sel = null; load(true); };
$("privBal").onchange = e => setPriv("bal", LS.privBal, e.target.checked);
$("privName").onchange = e => setPriv("name", LS.privName, e.target.checked);
$("mPrivBal").onchange = e => setPriv("bal", LS.privBal, e.target.checked);
$("mPrivName").onchange = e => setPriv("name", LS.privName, e.target.checked);

// Strategies table interactions -> Strategy Inspector Drawer
$("stratTbl").onclick = e => {
  const nb = e.target.closest("[data-name-magic]");
  if (nb) { openNameModal(Number(nb.dataset.nameMagic)); return; }
  const th = e.target.closest("th");
  if (th && th.dataset.k) {
    S.sort = { k: th.dataset.k, d: S.sort.k === th.dataset.k ? -S.sort.d : (th.classList.contains("l") ? 1 : -1) };
    renderStrategies(Boolean(S.data?.auth?.hide_balances));
    return;
  }
  const tr = e.target.closest("tr[data-m]");
  if (tr) openInspector(Number(tr.dataset.m));
};

// Inspector Drawer close
$("inspCloseBtn").onclick = closeInspector;
$("inspBg").onclick = e => { if (e.target === $("inspBg")) closeInspector(); };

// Strategies search & filter
let qT;
$("stratQ").oninput = e => { clearTimeout(qT); qT = setTimeout(() => { S.filter.q = e.target.value; if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances)); }, 120); };
$("stratStatus").onchange = e => { S.filter.status = e.target.value; if (S.data?.live) renderStrategies(Boolean(S.data.auth?.hide_balances)); };
$("stratCsv").onclick = exportStrategies;

// Activity filters & exports
let actQT;
const debouncedAct = fn => { clearTimeout(actQT); actQT = setTimeout(() => S.data?.live && fn(), 110); };
$("posQ").oninput = e => { S.act.posQ = e.target.value; debouncedAct(() => renderPositions(Boolean(S.data.auth?.hide_balances))); };
$("posSide").onchange = e => { S.act.posSide = e.target.value; if (S.data?.live) renderPositions(Boolean(S.data.auth?.hide_balances)); };
$("posStrat").onchange = e => { S.act.posStrat = e.target.value; if (e.target.value !== "all") S.sel = null; if (S.data?.live) renderPositions(Boolean(S.data.auth?.hide_balances)); };
$("posNoSl").onclick = () => { S.act.posNoSl = !S.act.posNoSl; if (S.data?.live) renderPositions(Boolean(S.data.auth?.hide_balances)); };
$("posCsv").onclick = exportPositions;

$("trQ").oninput = e => { S.act.trQ = e.target.value; debouncedAct(() => renderTrades(Boolean(S.data.auth?.hide_balances))); };
$("trRes").onchange = e => { S.act.trRes = e.target.value; if (S.data?.live) renderTrades(Boolean(S.data.auth?.hide_balances)); };
$("trSide").onchange = e => { S.act.trSide = e.target.value; if (S.data?.live) renderTrades(Boolean(S.data.auth?.hide_balances)); };
$("trStrat").onchange = e => { S.act.trStrat = e.target.value; if (e.target.value !== "all") S.sel = null; if (S.data?.live) renderTrades(Boolean(S.data.auth?.hide_balances)); };
$("trMore").onclick = () => { S.showAllTrades = !S.showAllTrades; if (S.data) renderTrades(Boolean(S.data.auth?.hide_balances)); };
$("trCsv").onclick = exportTrades;

$("alLevel").onclick = e => { const b = e.target.closest("button[data-lvl]"); if (!b) return; S.act.alLvl = b.dataset.lvl; if (S.data) renderAlerts(); };
$("alQ").oninput = e => { S.act.alQ = e.target.value; debouncedAct(() => renderAlerts()); };

// Close popups when clicking elsewhere
document.addEventListener("click", e => {
  for (const id of ["privMenu", "acctSw", "mobileMore"]) {
    const m = $(id);
    if (m && m.open && !m.contains(e.target)) m.open = false;
  }
});

// Banner action: jump to Strategies tab & show unidentified
$("banners").addEventListener("click", e => {
  if (!e.target.closest("#showUnk")) return;
  S.filter.status = "unidentified";
  $("stratStatus").value = "unidentified";
  S.filter.q = "";
  $("stratQ").value = "";
  setView("strategies", true);
});

// Keyboard shortcuts
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (!$("confirmModal").classList.contains("hide")) { closeConfirmDialog(); return; }
    if (!$("acctModal").classList.contains("hide")) { closeAcctLabelModal(); return; }
    if (!$("nameModal").classList.contains("hide")) { closeNameModal(); return; }
    if (!$("inspBg").classList.contains("hide")) { closeInspector(); return; }
    if (!$("adminModal").classList.contains("hide")) { closeAdmin(); return; }
    if ($("acctSw").open) { $("acctSw").open = false; $("acctBtn").focus(); }
    $("privMenu").open = false;
    $("mobileMore").open = false;
    return;
  }
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return;
  if ($("app").classList.contains("hide")) return;
  if (e.key === "/" && !e.metaKey && !e.ctrlKey) {
    const target = S.view === "strategies" ? $("stratQ") : (S.view === "activity" ? $("posQ") : null);
    if (target) { e.preventDefault(); target.focus(); }
  } else if ((e.key === "r" || e.key === "R") && !e.metaKey && !e.ctrlKey && !e.altKey) {
    load(true);
  }
});

window.addEventListener("hashchange", () => {
  const sh = readShareParam();
  if (sh && sh !== S.key) {
    closeAdmin();
    closeAcctLabelModal();
    closeInspector();
    closeConfirmDialog();
    S.adminData = null;
    S.key = sh; S.shareMode = true; S.login = ""; S.sel = null; S.hiddenCurves.clear(); colorMap = new Map();
    if (S.api) start();
  } else if (!sh && S.shareMode) {
    logout("");
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && S.key && !$("app").classList.contains("hide") && !S.paused) load(true);
});

let rz;
window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => S.data && render(), 150); });

// Apply saved theme (dark-first default when unset)
const th0 = store.get(LS.theme);
if (th0) document.documentElement.dataset.theme = th0;
if (!S.anWinManual) S.anWin = (S.range === "1d" || S.range === "7d") ? "loaded" : "range";

if (S.key && S.api) start(); else logout(S.shareMode && !S.api ? "Missing API base URL" : "");
