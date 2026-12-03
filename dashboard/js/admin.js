"use strict";
// ------------------------------------------------------------------ Master Admin Panel
function showAdminErr(msg) {
  const el = $("adminErr");
  el.textContent = msg || "";
  el.classList.toggle("hide", !msg);
}
function showSecretBox(html) {
  const el = $("adminSecretBox");
  el.innerHTML = html || "";
  el.classList.toggle("hide", !html);
}
function copyText(txt, btn) {
  const done = () => { if (btn) { const old = btn.textContent; btn.textContent = "Copied!"; setTimeout(() => btn.textContent = old, 1500); } };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(txt).then(done).catch(() => fallbackCopy(txt, done));
  } else fallbackCopy(txt, done);
}
function fallbackCopy(txt, done) {
  try {
    const ta = document.createElement("textarea");
    ta.value = txt; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta); ta.select();
    if (document.execCommand("copy")) done();
    document.body.removeChild(ta);
  } catch {}
}

function setAdminTab(tab = "tokens") {
  document.querySelectorAll("#adminTabs [data-adm-tab]").forEach(b => {
    b.setAttribute("aria-selected", String(b.dataset.admTab === tab));
  });
  document.querySelectorAll("#adminModal [data-adm-panel]").forEach(p => {
    p.classList.toggle("hide", p.dataset.admPanel !== tab);
  });
}

async function openAdmin(tab = "tokens") {
  $("adminModal").classList.remove("hide");
  showAdminErr("");
  showSecretBox("");
  $("admCurKey").value = "";
  $("admNewKey").value = "";
  setAdminTab(tab);
  await refreshAdmin();
}
function closeAdmin() {
  $("adminModal").classList.add("hide");
  if ($("admCurKey")) $("admCurKey").value = "";
  if ($("admNewKey")) $("admNewKey").value = "";
}

async function refreshAdmin() {
  try {
    S.adminData = await adminApi("GET");
    renderAdmin();
  } catch (e) {
    showAdminErr(e.message);
  }
}

function renderAdmin() {
  const ad = S.adminData;
  if (!ad) return;
  const accts = ad.accounts || [], toks = ad.account_tokens || [], shrs = ad.share_links || [];

  // Pre-fill login input if accounts exist and input is empty
  if (!$("tokLogin").value && accts.length) $("tokLogin").value = accts[0].login;

  // Token table
  $("adminTokensTbl").innerHTML = toks.length ? `<table><thead><tr><th class="l nosort">Login</th><th class="l nosort">Label</th><th class="l nosort">Prefix</th><th class="l nosort">Status</th><th class="l nosort">Last used</th><th class="nosort">Actions</th></tr></thead><tbody>` +
    toks.map(t => `<tr>
      <td class="l mono">${t.login}</td>
      <td class="l">${esc(t.label || "-")}</td>
      <td class="l mono small">${esc(t.token_prefix)}</td>
      <td class="l"><span class="st"><span class="dot" style="background:${t.enabled ? "var(--good)" : "var(--critical)"}"></span>${t.enabled ? "Active" : "Disabled"}</span></td>
      <td class="l muted">${t.last_used_at ? dt(t.last_used_at) : "Never"}</td>
      <td>
        <button class="btn sm" data-tok-toggle="${t.id}" data-en="${t.enabled ? "0" : "1"}">${t.enabled ? "Disable" : "Enable"}</button>
        <button class="btn sm danger" data-tok-del="${t.id}">Delete</button>
      </td>
    </tr>`).join("") + "</tbody></table>"
    : '<div class="empty">No ingest tokens created yet. Enter your MT5 login above to generate one.</div>';

  // Account checkboxes for new share link
  const allLogins = [...new Set([...accts.map(a => Number(a.login)), ...toks.map(t => Number(t.login))])].sort((a, b) => a - b);
  const acctMap = new Map(accts.map(a => [Number(a.login), a]));
  $("shrAccts").innerHTML = allLogins.length ? allLogins.map(l => {
    const a = acctMap.get(l);
    const desc = a?.label || a?.company || "";
    return `<label class="chk"><input type="checkbox" class="shr-acct-cb" value="${l}" checked> #${l}${desc ? " · " + esc(desc) : ""}</label>`;
  }).join("") : '<span class="muted small">No accounts yet — enter an MT5 login below.</span>';

  // Share links table
  const nowMs = Date.now();
  // on/off switch for a share-link visibility setting (data-shr-set = field, data-v = new value)
  const sw = (sh, field, on, what) =>
    `<button class="switch${on ? " on" : ""}" role="switch" aria-checked="${on}" data-shr-set="${field}" data-id="${sh.id}" data-v="${on ? "0" : "1"}"
       title="${on ? "Visible to viewers - click to hide" : "Hidden from viewers - click to show"} ${what}"><span class="knob"></span><span class="lbl">${on ? "Shown" : "Hidden"}</span></button>`;
  $("adminSharesTbl").innerHTML = shrs.length ? `<table><thead><tr><th class="l nosort">Label</th><th class="l nosort">Prefix</th><th class="l nosort">Accounts</th><th class="l nosort">Balances / lots</th><th class="l nosort">Holder name</th><th class="l nosort">Status</th><th class="l nosort">Expires</th><th class="nosort">Actions</th></tr></thead><tbody>` +
    shrs.map(sh => {
      const expd = sh.expires_at && Date.parse(sh.expires_at) <= nowMs;
      const stTxt = !sh.enabled ? "Disabled" : (expd ? "Expired" : "Active");
      const stClr = !sh.enabled || expd ? "var(--critical)" : "var(--good)";
      return `<tr>
        <td class="l">${esc(sh.label || "(untitled)")}</td>
        <td class="l mono small">${esc(sh.token_prefix)}</td>
        <td class="l mono small">${(sh.allowed_logins || []).map(x => "#" + x).join(", ")}</td>
        <td class="l">${sw(sh, "show_balances", Boolean(sh.show_balances), "balances, equity and lots")}</td>
        <td class="l">${sw(sh, "show_name", sh.show_name === true, "the account holder name")}</td>
        <td class="l"><span class="st"><span class="dot" style="background:${stClr}"></span>${stTxt}</span></td>
        <td class="l muted">${sh.expires_at ? dt(sh.expires_at) : "Never"}</td>
        <td>
          <button class="btn sm" data-shr-en="${sh.id}" data-v="${sh.enabled ? "0" : "1"}">${sh.enabled ? "Disable" : "Enable"}</button>
          <button class="btn sm danger" data-shr-del="${sh.id}">Delete</button>
        </td>
      </tr>`;
    }).join("") + "</tbody></table>"
    : '<div class="empty">No share links yet.</div>';

  renderWatchdog(ad.watchdog, accts);

  // Accounts table
  $("adminAcctsTbl").innerHTML = accts.length ? `<table><thead><tr><th class="l nosort">Login</th><th class="l nosort">Friendly Label</th><th class="l nosort">Broker</th><th class="l nosort">Last push</th><th class="nosort">Actions</th></tr></thead><tbody>` +
    accts.map(a => `<tr>
      <td class="l mono">#${a.login}</td>
      <td class="l"><input type="text" data-acct-lbl="${a.login}" value="${esc(a.label || "")}" placeholder="Optional label" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;background:var(--page);width:180px"></td>
      <td class="l muted">${esc(a.company || a.server || "-")}</td>
      <td class="l muted">${a.updated_at ? dt(a.updated_at) : "-"}</td>
      <td>
        <button class="btn sm" data-acct-save="${a.login}">Save label</button>
        <button class="btn sm danger" data-acct-del="${a.login}">Delete</button>
      </td>
    </tr>`).join("") + "</tbody></table>"
    : '<div class="empty">No MT5 accounts have pushed data yet.</div>';
}


// ------------------------------------------------------------------ Offline watchdog card
function renderWatchdog(wd, accts) {
  const dot = c => `<span class="dot" style="background:${c}"></span>`;
  const ctl = ["wdOff", "wdRem", "wdSaveBtn", "wdTestBtn", "wdTok", "wdChat", "wdTgBtn"];
  if (!wd) {
    $("wdState").innerHTML = `<span class="st">${dot("var(--warning)")}Not installed yet - apply migration 0007 (offline watchdog) on Supabase.</span>`;
    $("wdTbl").innerHTML = "";
    ctl.forEach(id => $(id).disabled = true);
    return;
  }
  ctl.forEach(id => $(id).disabled = false);
  if (document.activeElement !== $("wdOff")) $("wdOff").value = wd.offline_min;
  if (document.activeElement !== $("wdRem")) $("wdRem").value = wd.remind_min;

  const tgTxt = wd.telegram_configured ? "Telegram set up" : "Telegram not set up - alerts only appear on the dashboard";
  let test = "";
  if (wd.last_test) {
    const t = wd.last_test;
    test = t.status_code === 200 ? `${dot("var(--good)")}Last test delivered ${dt(t.at)}`
         : `${dot("var(--critical)")}Last test failed${t.status_code ? " (HTTP " + t.status_code + ")" : ""}${t.error ? ": " + esc(String(t.error).slice(0, 160)) : ""}`;
  }
  $("wdState").innerHTML = [
    `<span class="st">${dot(wd.telegram_configured ? "var(--good)" : "var(--warning)")}${tgTxt}</span>`,
    `<span class="st">${dot(wd.cron_active ? "var(--good)" : "var(--critical)")}${wd.cron_active ? "Check runs every 2 min" : "Scheduled check is not running"}</span>`,
    `<span class="st">Last check ${wd.last_run ? ago(Date.now() - Date.parse(wd.last_run)) : "never"}</span>`,
    test ? `<span class="st">${test}</span>` : "",
  ].filter(Boolean).join("");
  $("wdTgBox").open = !wd.telegram_configured;

  const lbl = new Map((accts || []).map(a => [Number(a.login), a.label || a.company || ""]));
  const rows = wd.accounts || [];
  $("wdTbl").innerHTML = rows.length ? `<table><thead><tr><th class="l nosort">Account</th><th class="l nosort">Last upload</th><th class="l nosort">Status</th><th class="l nosort">Last Telegram</th><th class="l nosort">Alerts</th></tr></thead><tbody>` +
    rows.map(r => {
      let st;
      if (!r.last_upload) st = `<span class="muted">No upload yet</span>`;
      else if (r.status === "offline") st = `<span class="st">${dot("var(--critical)")}Offline since ${dt(r.since)}</span>`;
      else if (r.status === "online") st = `<span class="st">${dot("var(--good)")}Online</span>`;
      else st = `<span class="muted">Not checked yet</span>`;
      const tg = r.last_tg_status == null ? "-" : (r.last_tg_status === 200 ? "Delivered" : `<span style="color:var(--critical)">HTTP ${Number(r.last_tg_status)}</span>`);
      const on = r.watch !== false;
      const name = lbl.get(Number(r.login));
      return `<tr>
        <td class="l"><span class="mono">#${r.login}</span>${name ? ` <span class="muted">· ${esc(name)}</span>` : ""}</td>
        <td class="l muted">${r.last_upload ? dt(r.last_upload) + " · " + ago(Date.now() - Date.parse(r.last_upload)) : "-"}</td>
        <td class="l">${st}</td>
        <td class="l muted">${tg}</td>
        <td class="l"><button class="switch${on ? " on" : ""}" role="switch" aria-checked="${on}" data-wd-watch="${r.login}" data-v="${on ? "0" : "1"}"
            title="${on ? "Watched - click to mute this account" : "Muted - click to watch this account"}"><span class="knob"></span><span class="lbl">${on ? "On" : "Muted"}</span></button></td>
      </tr>`;
    }).join("") + "</tbody></table>"
    : '<div class="empty">No accounts yet.</div>';
}
