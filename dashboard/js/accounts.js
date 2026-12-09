"use strict";
// ------------------------------------------------------------------ account switcher + portfolio strip + label rename
const ACCT_STALE_MS = 180e3;
const acctTitle = a => a.label || a.company || a.server || `#${a.login}`;
const acctCur = a => (!a.currency || a.currency === "USD") ? "$" : a.currency + " ";
let acctRenameLogin = null;

function acctState(a) {
  const s = a.summary;
  if (!s || !s.updated_at) return { c: "var(--muted)", t: "No data yet", live: false };
  const age = Date.now() - Date.parse(s.updated_at);
  if (age > ACCT_STALE_MS) return { c: "var(--critical)", t: "No update for " + ago(age).replace(" ago", ""), live: false };
  if (s.connected === false) return { c: "var(--warning)", t: "Broker disconnected · " + ago(age), live: false };
  if (s.algo_enabled === false) return { c: "var(--warning)", t: "Algo trading off · " + ago(age), live: false };
  return { c: "var(--good)", t: "Live · " + ago(age), live: true };
}

function renderAccountSwitcher(d) {
  const accts = d.accounts || [];
  const isAdmin = d.auth?.role === "admin";
  const cur = accts.find(a => String(a.login) === String(d.login));
  const holder = d.live?.payload?.account?.name || cur?.name || "";
  const st = cur ? acctState(cur) : { c: "var(--muted)", live: false };

  $("acctName").textContent = cur ? acctTitle(cur) : (d.login != null ? `#${d.login}` : "No account yet");
  $("acctLine").innerHTML = [
    d.login != null ? `#${esc(d.login)}` : "",
    holder ? `<b>${esc(holder)}</b>` : "",
    cur && cur.label ? esc(cur.company || cur.server || "") : "",
  ].filter(Boolean).join(" · ");
  $("acctDot").style.background = st.c;
  $("acctDot").classList.toggle("pulse", Boolean(st.live));

  const canRename = Boolean(isAdmin && cur);
  $("acctRenameBtn").classList.toggle("hide", !canRename);
  if (canRename) $("acctRenameBtn").onclick = () => openAcctLabelModal(cur.login);

  const single = !isAdmin && accts.length < 2;
  $("acctSw").classList.toggle("single", single);
  if (single) $("acctSw").open = false;
  $("acctBtn").title = single ? "" : "Switch account";
  if ($("acctSw").open) renderAccountList();
}

function renderAccountList() {
  const d = S.data;
  if (!d) return;
  const isAdmin = d.auth?.role === "admin";
  const accts = d.accounts || [], pend = isAdmin ? (d.pending_accounts || []) : [];
  const hide = Boolean(d.auth?.hide_balances);
  $("acctQ").classList.toggle("hide", accts.length + pend.length <= 6);
  const q = $("acctQ").value.trim().toLowerCase();
  const match = a => !q || `${a.login} ${a.label || ""} ${a.company || ""} ${a.server || ""} ${a.name || ""}`.toLowerCase().includes(q);
  const rows = accts.filter(match), prow = pend.filter(match);
  $("acctCount").textContent = accts.length === 1 ? "1 account" : `${accts.length} accounts`;

  // Multi-account portfolio aggregate summary (only when >= 2 accounts)
  const portEl = $("acctPortSummary");
  if (accts.length >= 2) {
    const liveCount = accts.filter(a => acctState(a).live).length;
    const currencies = new Set(accts.map(a => a.currency || "USD"));
    if (!hide && currencies.size === 1) {
      const curSym = acctCur(accts[0]);
      const totEq = accts.reduce((sum, a) => sum + (a.summary?.equity || 0), 0);
      const totDay = accts.reduce((sum, a) => sum + (a.summary?.day_pnl || 0), 0);
      const dayTxt = (totDay < 0 ? "-" : totDay > 0 ? "+" : "") + curSym + fmtN(Math.abs(totDay), 2);
      portEl.innerHTML = `<span>Portfolio (${liveCount}/${accts.length} live)</span><span>Eq <b>${curSym}${fmtN(totEq, 0)}</b> · Today <b class="${cls(totDay)}">${dayTxt}</b></span>`;
    } else {
      portEl.innerHTML = `<span>Portfolio (${liveCount}/${accts.length} live)</span><span class="muted">${hide ? "Balances hidden" : "Mixed currencies"}</span>`;
    }
    portEl.classList.remove("hide");
  } else {
    portEl.classList.add("hide");
  }

  const sgn = (v, a) => (v < 0 ? "-" : v > 0 ? "+" : "") + acctCur(a) + fmtN(Math.abs(v), 2);
  const editSvg = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const html = rows.map(a => {
    const s = a.summary || {}, st = acctState(a), on = String(a.login) === String(d.login);
    const today = s.day_pnl_pct != null
      ? `<span class="${cls(s.day_pnl_pct)}">${!hide && s.day_pnl != null ? sgn(s.day_pnl, a) + " · " : ""}${pct(s.day_pnl_pct)}</span><span class="muted"> today</span>`
      : "";
    const eq = !hide && s.equity != null ? `<b>${acctCur(a)}${fmtN(s.equity, 0)}</b>` : "";
    const sub = [`#${a.login}`, a.label ? (a.company || "") : "", a.server || ""].filter(Boolean).map(esc).join(" · ");
    const editBtn = isAdmin
      ? `<button type="button" class="acct-row-edit" data-acct-rename="${a.login}" title="Rename account label" aria-label="Rename label for #${a.login}">${editSvg}</button>`
      : "";
    return `<div class="acct-item">
      <button type="button" class="acct-row${on ? " on" : ""}" role="option" aria-selected="${on}" data-login="${a.login}">
        <span class="dot" style="background:${st.c}"></span>
        <span class="acct-txt"><b>${esc(acctTitle(a))}</b><span class="acct-sub">${sub}</span><span class="acct-st">${esc(st.t)}</span></span>
        <span class="acct-num">${eq}<span>${today}</span></span>
        <span class="acct-check" aria-hidden="true">${on ? "&#10003;" : ""}</span>
      </button>${editBtn}
    </div>`;
  }).join("") + prow.map(p => `<div class="acct-row pending" title="Appears here after its first upload">
      <span class="dot" style="background:var(--muted)"></span>
      <span class="acct-txt"><b>${esc(p.label || "#" + p.login)}</b><span class="acct-sub">#${p.login}</span><span class="acct-st">Token created · waiting for first upload</span></span>
      <span class="acct-num"></span><span class="acct-check"></span>
    </div>`).join("");
  $("acctList").innerHTML = html || `<div class="empty">${q ? "No account matches" : "No accounts yet"}</div>`;
  $("acctFoot").innerHTML = isAdmin
    ? `<button type="button" class="btn sm" id="acctAdd">+ Add an MT5 account</button><span class="muted small">Labels, tokens &amp; shares: Admin</span>`
    : "";
}

function switchAccount(login) {
  $("acctSw").open = false;
  if (!login || String(login) === String(S.data?.login)) return;
  S.login = String(login);
  if (!S.shareMode) store.set(LS.login, S.login);
  S.sel = null;
  S.hiddenCurves.clear();
  closeInspector();
  colorMap = new Map();
  S.showAllTrades = false;
  const a = (S.data?.accounts || []).find(x => String(x.login) === S.login);
  if (a) { $("acctName").textContent = acctTitle(a); $("acctLine").textContent = `#${a.login} · loading...`; }
  load(true);
}

function openAcctLabelModal(login) {
  const d = S.data;
  if (!d || d.auth?.role !== "admin") return;
  const a = (d.accounts || []).find(x => Number(x.login) === Number(login));
  if (!a) return;
  acctRenameLogin = Number(a.login);
  $("acctSw").open = false;
  $("acctModalTitle").textContent = `Rename account #${a.login}`;
  $("acctModalSub").textContent = [a.company, a.server].filter(Boolean).join(" · ") || `MT5 login #${a.login}`;
  $("acctLabelInp").value = a.label || "";
  $("acctLabelClear").classList.toggle("hide", !a.label);
  $("acctModalErr").textContent = "";
  $("acctModalErr").classList.add("hide");
  $("acctModal").classList.remove("hide");
  $("acctLabelInp").focus();
  $("acctLabelInp").select();
}

function closeAcctLabelModal() {
  $("acctModal").classList.add("hide");
  acctRenameLogin = null;
}

async function saveAcctLabel(label) {
  if (acctRenameLogin == null) return;
  const login = acctRenameLogin;
  const clean = String(label ?? "").trim().slice(0, 80);
  const b1 = $("acctLabelSave"), b2 = $("acctLabelClear");
  b1.disabled = b2.disabled = true;
  $("acctModalErr").classList.add("hide");
  try {
    await adminApi("POST", { action: "update_account_label", login, label: clean });
    closeAcctLabelModal();
    S.flash = clean ? `Account #${login} renamed to "${clean}".` : `Cleared custom label for #${login}.`;
    await load(true);
    if (!$("adminModal").classList.contains("hide")) await refreshAdmin();
  } catch (e) {
    $("acctModalErr").textContent = e.message;
    $("acctModalErr").classList.remove("hide");
  } finally {
    b1.disabled = b2.disabled = false;
  }
}

$("acctLabelSave").onclick = () => saveAcctLabel($("acctLabelInp").value);
$("acctLabelClear").onclick = () => saveAcctLabel("");
$("acctModalClose").onclick = closeAcctLabelModal;
$("acctModal").addEventListener("click", e => { if (e.target === $("acctModal")) closeAcctLabelModal(); });
$("acctLabelInp").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("acctLabelSave").click(); } });

$("acctSw").addEventListener("toggle", () => {
  if (!$("acctSw").open) return;
  if ($("acctSw").classList.contains("single")) { $("acctSw").open = false; return; }
  renderAccountList();
  const target = $("acctQ").classList.contains("hide") ? $("acctList").querySelector(".acct-row.on") || $("acctList").querySelector("button.acct-row") : $("acctQ");
  if (target) target.focus();
});
$("acctList").addEventListener("click", e => {
  const edit = e.target.closest("button[data-acct-rename]");
  if (edit) { openAcctLabelModal(Number(edit.dataset.acctRename)); return; }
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
    "<li>After its first upload (~1 min) it appears in the account switcher. Until then it is listed as waiting.</li></ol>");
  $("tokLogin").value = "";
  $("tokLogin").focus();
});
$("acctPop").addEventListener("keydown", e => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = [...$("acctPop").querySelectorAll("#acctQ:not(.hide), button.acct-row")];
  if (!items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement);
  const n = e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
  items[n].focus();
});
