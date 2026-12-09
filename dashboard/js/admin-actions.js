"use strict";
// ------------------------------------------------------------------ Admin modal handlers
$("adminBtn").onclick = () => openAdmin("tokens");
$("mAdminBtn").onclick = () => { $("mobileMore").open = false; openAdmin("tokens"); };
$("adminCloseBtn").onclick = closeAdmin;
$("adminRefreshBtn").onclick = refreshAdmin;
$("adminModal").onclick = e => { if (e.target === $("adminModal")) closeAdmin(); };
$("adminTabs").onclick = e => {
  const b = e.target.closest("button[data-adm-tab]");
  if (b) setAdminTab(b.dataset.admTab);
};

// Password visibility toggles inside Admin
$("adminModal").addEventListener("click", e => {
  const pwBtn = e.target.closest("button[data-pw-toggle]");
  if (!pwBtn) return;
  const inp = $(pwBtn.dataset.pwToggle);
  if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  pwBtn.textContent = show ? "Hide" : "Show";
});

$("admNewKey")?.addEventListener("input", e => {
  const v = e.target.value.trim();
  const el = $("admKeyStrength");
  if (!el) return;
  if (!v) { el.textContent = ""; return; }
  el.textContent = v.length < 10 ? `${v.length}/10 characters minimum` : `${v.length} characters · ready`;
  el.className = "small " + (v.length < 10 ? "neg" : "pos");
});

$("createTokBtn").onclick = async () => {
  showAdminErr("");
  const btn = $("createTokBtn");
  const login = Number($("tokLogin").value.trim());
  const label = $("tokLabel").value.trim();
  if (!Number.isSafeInteger(login) || login <= 0) { showAdminErr("Enter a valid positive MT5 login number."); return; }
  btn.disabled = true;
  try {
    const res = await adminApi("POST", { action: "create_ingest_token", login, label });
    const ingestUrl = S.api.replace(/\/$/, "") + "/ingest";
    showSecretBox(
      `<strong>New Ingest Token for MT5 #${login}</strong> (shown once — only its SHA-256 hash is stored):` +
      `<code id="newTokVal">${esc(res.token)}</code>` +
      `<div>MT5 Ingest URL: <span class="mono">${esc(ingestUrl)}</span></div>` +
      `<div style="margin-top:8px"><button type="button" class="btn sm pri" id="copyNewTokBtn">Copy token</button></div>`
    );
    $("copyNewTokBtn").onclick = () => copyText(res.token, $("copyNewTokBtn"));
    $("tokLabel").value = "";
    toast(`Ingest token created for #${login}`, "ok");
    await refreshAdmin();
  } catch (e) { showAdminErr(e.message); }
  finally { btn.disabled = false; }
};

$("createShrBtn").onclick = async () => {
  showAdminErr("");
  const btn = $("createShrBtn");
  const picked = Array.from(document.querySelectorAll(".shr-acct-cb:checked")).map(x => Number(x.value));
  const man = $("shrManualLogin").value.trim();
  if (man) {
    const m = Number(man);
    if (!Number.isSafeInteger(m) || m <= 0) { showAdminErr("Manual MT5 login must be a positive integer."); return; }
    if (!picked.includes(m)) picked.push(m);
  }
  if (!picked.length) { showAdminErr("Select at least 1 account for the share link."); return; }
  const label = $("shrLabel").value.trim();
  const show_balances = $("shrShowBal").checked;
  const show_name = $("shrShowName").checked;
  const exp = $("shrExp").value.trim();
  btn.disabled = true;
  try {
    const res = await adminApi("POST", { action: "create_share_link", label, allowed_logins: picked, show_balances, show_name, expires_days: exp ? Number(exp) : null });
    const basePage = window.location.origin === "null" ? window.location.href.split("#")[0].split("?")[0] : (window.location.origin + window.location.pathname);
    const shareUrl = `${basePage}#share=${res.token}`;
    showSecretBox(
      `<strong>New Share Link created</strong> (balances ${show_balances ? "shown" : "hidden"}, holder name ${show_name ? "shown" : "hidden"} — enforced server-side) — copy now:` +
      `<code id="newShrVal">${esc(shareUrl)}</code>` +
      `<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">` +
      `<button type="button" class="btn sm pri" id="copyNewShrBtn">Copy share URL</button>` +
      `<a class="btn sm" href="${esc(shareUrl)}" target="_blank" rel="noopener">Open in new tab</a>` +
      `</div>`
    );
    $("copyNewShrBtn").onclick = () => copyText(shareUrl, $("copyNewShrBtn"));
    $("shrLabel").value = ""; $("shrManualLogin").value = ""; $("shrExp").value = "";
    toast("Share link created", "ok");
    await refreshAdmin();
  } catch (e) { showAdminErr(e.message); }
  finally { btn.disabled = false; }
};

async function wdRun(btnId, fn) {
  showAdminErr("");
  const btn = $(btnId);
  btn.disabled = true;
  try { await fn(); await refreshAdmin(); }
  catch (e) { showAdminErr(e.message); }
  finally { btn.disabled = false; }
}
$("wdSaveBtn").onclick = () => wdRun("wdSaveBtn", async () => {
  const off = Number($("wdOff").value), rem = Number($("wdRem").value);
  if (!Number.isInteger(off) || off < 3 || off > 1440) throw new Error("Alert after: enter 3 to 1440 minutes.");
  if (!Number.isInteger(rem) || (rem !== 0 && (rem < 15 || rem > 10080))) throw new Error("Remind every: enter 0 (off) or 15 to 10080 minutes.");
  await adminApi("POST", { action: "set_watchdog", offline_min: off, remind_min: rem });
  toast("Watchdog timing saved", "ok");
  showSecretBox(`Watchdog timing saved: alert after ${off} min, ${rem ? "remind every " + rem + " min" : "no reminders"}.`);
});
$("wdTgBtn").onclick = () => wdRun("wdTgBtn", async () => {
  const bot_token = $("wdTok").value.trim(), chat_id = $("wdChat").value.trim();
  if (!bot_token || !chat_id) throw new Error("Enter both the bot token and the chat id.");
  await adminApi("POST", { action: "set_telegram", bot_token, chat_id });
  $("wdTok").value = ""; $("wdChat").value = "";
  toast("Telegram credentials saved", "ok");
  showSecretBox("Telegram saved (encrypted in Supabase Vault). Use <strong>Send test message</strong> to verify delivery.");
});
$("wdTestBtn").onclick = () => wdRun("wdTestBtn", async () => {
  await adminApi("POST", { action: "watchdog_test" });
  toast("Test Telegram alert queued", "info");
  showSecretBox("Test message queued — check Telegram. The delivery status updates above in a few seconds.");
  setTimeout(() => { if (!$("adminModal").classList.contains("hide")) refreshAdmin(); }, 5000);
});

$("adminModal").addEventListener("click", async e => {
  const btn = e.target.closest("button[data-tok-toggle],button[data-tok-del],button[data-shr-set],button[data-shr-en],button[data-shr-del],button[data-acct-save],button[data-acct-del],button[data-wd-watch]");
  if (!btn || btn.disabled) return;
  showAdminErr("");
  btn.disabled = true;
  try {
    if (btn.dataset.shrSet === "show_balances" || btn.dataset.shrSet === "show_name") {
      await adminApi("POST", { action: "update_share_link", id: btn.dataset.id, [btn.dataset.shrSet]: btn.dataset.v === "1" });
      toast("Share visibility updated", "ok");
    } else if (btn.dataset.wdWatch) {
      await adminApi("POST", { action: "set_account_watch", login: Number(btn.dataset.wdWatch), watch: btn.dataset.v === "1" });
      toast("Watchdog alert preference updated", "ok");
    } else if (btn.dataset.tokToggle) {
      await adminApi("POST", { action: "toggle_ingest_token", id: btn.dataset.tokToggle, enabled: btn.dataset.en === "1" });
      toast("Ingest token updated", "ok");
    } else if (btn.dataset.tokDel) {
      const ok = await confirmDialog({
        title: "Delete ingest token?",
        body: "Any MT5 monitor EA using this token will immediately stop uploading data.",
        okLabel: "Delete token",
        danger: true,
      });
      if (!ok) return;
      await adminApi("POST", { action: "delete_ingest_token", id: btn.dataset.tokDel });
      toast("Ingest token deleted", "ok");
    } else if (btn.dataset.shrEn) {
      await adminApi("POST", { action: "update_share_link", id: btn.dataset.shrEn, enabled: btn.dataset.v === "1" });
      toast("Share link updated", "ok");
    } else if (btn.dataset.shrDel) {
      const ok = await confirmDialog({
        title: "Delete share link?",
        body: "Anyone using this read-only share URL will lose access immediately.",
        okLabel: "Delete link",
        danger: true,
      });
      if (!ok) return;
      await adminApi("POST", { action: "delete_share_link", id: btn.dataset.shrDel });
      toast("Share link deleted", "ok");
    } else if (btn.dataset.acctSave) {
      const login = Number(btn.dataset.acctSave);
      const inp = document.querySelector(`input[data-acct-lbl="${login}"]`);
      await adminApi("POST", { action: "update_account_label", login, label: inp ? inp.value : "" });
      toast(`Saved label for #${login}`, "ok");
      load(true);
    } else if (btn.dataset.acctDel) {
      const login = Number(btn.dataset.acctDel);
      const ok = await confirmDialog({
        title: `Delete account #${login}?`,
        body: `This permanently deletes account <b>#${login}</b> and all its stored trades, equity curves, alerts, and ingest tokens.`,
        okLabel: "Delete permanently",
        danger: true,
        requireText: String(login),
        placeholder: String(login),
      });
      if (!ok) return;
      await adminApi("POST", { action: "delete_account", login, confirm_login: login });
      if (S.login === String(login)) { S.login = ""; store.del(LS.login); }
      toast(`Account #${login} deleted`, "warn");
      load(true);
    }
    await refreshAdmin();
  } catch (err) { showAdminErr(err.message); }
  finally { btn.disabled = false; }
});

async function rotateAdminKey(generate) {
  showAdminErr("");
  const cur = $("admCurKey").value.trim(), nxt = $("admNewKey").value.trim();
  if (!cur) { showAdminErr("Enter your current Master Admin key first."); $("admCurKey").focus(); return; }
  if (!generate && nxt.length < 10) { showAdminErr("New password / key must be at least 10 characters."); $("admNewKey").focus(); return; }
  const b1 = $("admChangeKeyBtn"), b2 = $("admGenKeyBtn");
  b1.disabled = b2.disabled = true;
  try {
    const res = await adminApi("POST", { action: "change_admin_key", current_key: cur, ...(generate ? { generate: true } : { new_key: nxt }) });
    const nextKey = generate ? res.token : nxt;
    S.key = nextKey; store.set(LS.key, nextKey);
    $("admCurKey").value = ""; $("admNewKey").value = "";
    if ($("admKeyStrength")) $("admKeyStrength").textContent = "";
    if (generate) {
      showSecretBox(
        `<strong>New Master Admin key saved</strong> (active now; copy and store safely — only its SHA-256 hash is kept):` +
        `<code>${esc(nextKey)}</code>` +
        `<div style="margin-top:8px"><button type="button" class="btn sm pri" id="copyNewAdminBtn">Copy key</button></div>`
      );
      $("copyNewAdminBtn").onclick = () => copyText(nextKey, $("copyNewAdminBtn"));
    } else {
      showSecretBox("<strong>Master Admin password updated</strong> — active immediately on this browser.");
    }
    toast("Master Admin key updated", "ok");
  } catch (e) { showAdminErr(e.message); }
  finally { b1.disabled = b2.disabled = false; }
}
$("admChangeKeyBtn").onclick = () => rotateAdminKey(false);
$("admGenKeyBtn").onclick = () => rotateAdminKey(true);
$("adminAcctsTbl")?.addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const inp = e.target.closest("input[data-acct-lbl]");
  if (!inp) return;
  e.preventDefault();
  const btn = $("adminAcctsTbl").querySelector(`button[data-acct-save="${inp.dataset.acctLbl}"]`);
  if (btn && !btn.disabled) btn.click();
});
