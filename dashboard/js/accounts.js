"use strict";
// ------------------------------------------------------------------ account switcher
// The current account sits under the title as a button; it opens a list of every account with its
// live state, equity and today's P&L (only % when balances are hidden). The Master Admin also sees
// accounts that have an ingest token but no upload yet, and a shortcut to add one.

const ACCT_STALE_MS = 180e3;
const acctTitle = a => a.label || a.company || a.server || `#${a.login}`;
const acctCur = a => (!a.currency || a.currency === "USD") ? "$" : a.currency + " ";

function acctState(a) {
  const s = a.summary;
  if (!s || !s.updated_at) return { c: "var(--muted)", t: "No data yet" };
  const age = Date.now() - Date.parse(s.updated_at);
  if (age > ACCT_STALE_MS) return { c: "var(--critical)", t: "No update for " + ago(age).replace(" ago", "") };
  if (s.connected === false) return { c: "var(--warning)", t: "Broker disconnected · " + ago(age) };
  if (s.algo_enabled === false) return { c: "var(--warning)", t: "Algo trading off · " + ago(age) };
  return { c: "var(--good)", t: "Live · " + ago(age) };
}

function renderAccountSwitcher(d) {
  const accts = d.accounts || [];
  const isAdmin = d.auth?.role === "admin";
  const cur = accts.find(a => String(a.login) === String(d.login));
  const holder = d.live?.payload?.account?.name || cur?.name || "";
  $("acctName").textContent = cur ? acctTitle(cur) : (d.login != null ? `#${d.login}` : "No account yet");
  $("acctLine").innerHTML = [
    d.login != null ? `#${esc(d.login)}` : "",
    holder ? `<b>${esc(holder)}</b>` : "",
    cur && cur.label ? esc(cur.company || cur.server || "") : "",
  ].filter(Boolean).join(" · ");
  $("acctDot").style.background = cur ? acctState(cur).c : "var(--muted)";
  // a share link for a single account has nothing to switch to
  const single = !isAdmin && accts.length < 2;
  $("acctSw").classList.toggle("single", single);
  if (single) $("acctSw").open = false;
  $("acctBtn").title = single ? "" : "Switch account";
  if ($("acctSw").open) renderAccountList();
}

function renderAccountList() {
  const d = S.data;
  if (!d) return;
  const accts = d.accounts || [], pend = d.auth?.role === "admin" ? (d.pending_accounts || []) : [];
  const hide = Boolean(d.auth?.hide_balances);
  $("acctQ").classList.toggle("hide", accts.length + pend.length <= 6);
  const q = $("acctQ").value.trim().toLowerCase();
  const match = a => !q || `${a.login} ${a.label || ""} ${a.company || ""} ${a.server || ""} ${a.name || ""}`.toLowerCase().includes(q);
  const rows = accts.filter(match), prow = pend.filter(match);
  $("acctCount").textContent = accts.length === 1 ? "1 account" : `${accts.length} accounts`;

  const sgn = (v, a) => (v < 0 ? "-" : v > 0 ? "+" : "") + acctCur(a) + fmtN(Math.abs(v), 2);
  const html = rows.map(a => {
    const s = a.summary || {}, st = acctState(a), on = String(a.login) === String(d.login);
    const today = s.day_pnl_pct != null
      ? `<span class="${cls(s.day_pnl_pct)}">${!hide && s.day_pnl != null ? sgn(s.day_pnl, a) + " · " : ""}${pct(s.day_pnl_pct)}</span><span class="muted"> today</span>`
      : "";
    const eq = !hide && s.equity != null ? `<b>${acctCur(a)}${fmtN(s.equity, 0)}</b>` : "";
    const sub = [`#${a.login}`, a.label ? (a.company || "") : "", a.server || ""].filter(Boolean).map(esc).join(" · ");
    return `<button type="button" class="acct-row${on ? " on" : ""}" role="option" aria-selected="${on}" data-login="${a.login}">
      <span class="dot" style="background:${st.c}"></span>
      <span class="acct-txt"><b>${esc(acctTitle(a))}</b><span class="acct-sub">${sub}</span><span class="acct-st">${esc(st.t)}</span></span>
      <span class="acct-num">${eq}<span>${today}</span></span>
      <span class="acct-check" aria-hidden="true">${on ? "&#10003;" : ""}</span>
    </button>`;
  }).join("") + prow.map(p => `<div class="acct-row pending" title="Appears here after its first upload">
      <span class="dot" style="background:var(--muted)"></span>
      <span class="acct-txt"><b>${esc(p.label || "#" + p.login)}</b><span class="acct-sub">#${p.login}</span><span class="acct-st">Token created · waiting for the first upload from the monitor EA</span></span>
      <span class="acct-num"></span><span class="acct-check"></span>
    </div>`).join("");
  $("acctList").innerHTML = html || `<div class="empty">${q ? "No account matches" : "No accounts yet"}</div>`;
  $("acctFoot").innerHTML = d.auth?.role === "admin"
    ? `<button type="button" class="btn sm" id="acctAdd">+ Add an MT5 account</button><span class="muted small">Labels, tokens and share links: Admin</span>`
    : "";
}

function switchAccount(login) {
  $("acctSw").open = false;
  if (!login || String(login) === String(S.data?.login)) return;
  S.login = String(login);
  if (!S.shareMode) store.set(LS.login, S.login);
  S.sel = null; colorMap = new Map(); S.showAllTrades = false;
  const a = (S.data?.accounts || []).find(x => String(x.login) === S.login);
  if (a) { $("acctName").textContent = acctTitle(a); $("acctLine").textContent = `#${a.login} · loading...`; }
  load(true);
}

$("acctSw").addEventListener("toggle", () => {
  if (!$("acctSw").open) return;
  if ($("acctSw").classList.contains("single")) { $("acctSw").open = false; return; }
  renderAccountList();
  const target = $("acctQ").classList.contains("hide") ? $("acctList").querySelector(".acct-row.on") || $("acctList").querySelector("button.acct-row") : $("acctQ");
  if (target) target.focus();
});
$("acctList").addEventListener("click", e => {
  const row = e.target.closest("button.acct-row");
  if (row) switchAccount(row.dataset.login);
});
$("acctQ").addEventListener("input", renderAccountList);
$("acctFoot").addEventListener("click", async e => {
  if (!e.target.closest("#acctAdd")) return;
  $("acctSw").open = false;
  await openAdmin("tokens");
  showSecretBox(
    "<strong>Add an MT5 account</strong><ol class=\"steps\">" +
    "<li>Enter the account's MT5 login below and press <b>Create ingest token</b>.</li>" +
    "<li>In the terminal running that account, attach <b>PortfolioMonitor</b> to one chart and paste the token into <b>Ingest token</b>.</li>" +
    "<li>After its first upload (about a minute) it appears in the account switcher under the title. Until then it is listed there as waiting.</li></ol>");
  $("tokLogin").value = "";
  $("tokLogin").focus();
});
// keyboard: arrows move through the list, Escape closes (handled globally)
$("acctPop").addEventListener("keydown", e => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = [...$("acctPop").querySelectorAll("#acctQ:not(.hide), button.acct-row")];
  if (!items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement);
  const n = e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
  items[n].focus();
});
