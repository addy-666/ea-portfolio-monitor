"use strict";
// ------------------------------------------------------------------ render overview & shell
const STATUS = {
  RUNNING:   { c: "var(--good)",     t: "Running",     l: "Running - its EA is attached to a chart" },
  "RUNNING?":{ c: "var(--warning)",  t: "Unconfirmed", l: "Running, but the monitor could not tell which EA owns this magic number - use Name it" },
  ORPHAN:    { c: "var(--critical)", t: "Orphan",      l: "Orphan - open positions but its EA is not attached to any chart" },
  MANUAL:    { c: "var(--muted)",    t: "Manual",      l: "Manual trades (magic 0)" },
  STOPPED:   { c: "var(--axis)",     t: "Stopped",     l: "Stopped - history only" },
};
const RANK = { RUNNING: 0, "RUNNING?": 1, ORPHAN: 2, MANUAL: 3, STOPPED: 4 };

/** Account win rate, profit factor, and win/loss streaks: prefers server summary (d.streaks) and falls back to loaded trades. */
function tradeKpis(d, hide) {
  let st = d.streaks && typeof d.streaks.max_win === "number" && d.streaks.win_rate != null ? d.streaks : null;
  if (!st) {
    const tr = [...(d.trades || [])].sort((a, b) => Date.parse(a.close_time || "") - Date.parse(b.close_time || "") || (a.pos_id || 0) - (b.pos_id || 0));
    let mw = 0, ml = 0, run = 0, last = 0, w = 0, l = 0, gw = 0, gl = 0, anyNet = false;
    for (const t of tr) {
      const s = t.net != null ? (t.net > 0 ? 1 : t.net < 0 ? -1 : 0) : (t.result === "win" ? 1 : t.result === "loss" ? -1 : 0);
      if (t.net != null) anyNet = true;
      if (!s) continue;
      if (s > 0) { w++; if (t.net != null) gw += t.net; }
      else { l++; if (t.net != null) gl += -t.net; }
      run = s === last ? run + 1 : 1;
      last = s;
      if (s > 0 && run > mw) mw = run;
      if (s < 0 && run > ml) ml = run;
    }
    const tot = tr.length;
    const pf = anyNet || (w + l === 0) ? (gl > 0 ? gw / gl : gw > 0 ? 999 : 0) : null;
    const payoff = anyNet && w > 0 && l > 0 && gl > 0 ? (gw / w) / (gl / l) : null;
    st = {
      max_win: mw, max_loss: ml, cur_streak: last * run, total_trades: tot,
      wins: w, losses: l, gross_win: hide || !anyNet ? null : gw, gross_loss: hide || !anyNet ? null : gl,
      win_rate: tot > 0 ? (w / tot) * 100 : 0, profit_factor: pf, payoff,
    };
  }
  const tot = Number(st.total_trades) || 0, wins = Number(st.wins) || 0, losses = Number(st.losses) || 0;
  const flat = Math.max(0, tot - wins - losses);
  const wrVal = tot > 0 && st.win_rate != null ? Number(st.win_rate).toFixed(1) + "%" : "-";
  const wrSub = tot > 0 ? `${fmtN(wins, 0)}W · ${fmtN(losses, 0)}L${flat ? " · " + fmtN(flat, 0) + " flat" : " · " + fmtN(tot, 0) + " trades"}` : "No closed trades yet";
  const wrEx = wins + losses > 0 ? (wins / (wins + losses) * 100).toFixed(1) : "0.0";
  const wrTip = tot > 0 ? `${wins} wins of ${tot} closed trades (${wrEx}% excluding break-even)` : "";

  const pfNum = st.profit_factor != null && isFinite(st.profit_factor) ? Number(st.profit_factor) : null;
  const pfVal = tot > 0 && pfNum != null ? (pfNum >= 999 ? "∞" : pfNum.toFixed(2)) : "-";
  const pfCls = tot > 0 && pfNum != null ? (pfNum >= 1 ? "pos" : "neg") : "";
  const payoffTxt = st.payoff != null && isFinite(st.payoff) ? `Avg W:L ${Number(st.payoff).toFixed(2)}` : "";
  const pfSub = tot === 0 ? "No closed trades yet"
    : (!hide && st.gross_win != null && st.gross_loss != null)
      ? `Win ${money(st.gross_win, false)} · Loss ${money(-st.gross_loss)}`
      : (payoffTxt || `${fmtN(tot, 0)} trades`);
  const pfTip = payoffTxt ? `Gross profit / gross loss (${payoffTxt})` : "Gross profit / gross loss";

  const mw = Number(st.max_win) || 0, ml = Number(st.max_loss) || 0, cur = Number(st.cur_streak) || 0;
  const hasAny = tot > 0 || mw > 0 || ml > 0;
  const stVal = hasAny ? `<span class="pos">${mw}W</span> <span class="muted">/</span> <span class="neg">${ml}L</span>` : "-";
  const nowTxt = cur > 0 ? `Now ${cur} win${cur === 1 ? "" : "s"}` : cur < 0 ? `Now ${Math.abs(cur)} loss${Math.abs(cur) === 1 ? "" : "es"}` : "No active streak";
  const stSub = tot > 0 ? `${nowTxt} · ${fmtN(tot, 0)} trades` : "No closed trades yet";
  const stTip = hasAny ? `Max win streak: ${mw} · Max loss streak: ${ml} · ${nowTxt}` : "";
  return { wrVal, wrSub, wrTip, pfVal, pfCls, pfSub, pfTip, stVal, stSub, stTip };
}

function renderHealthStrip(A, acc, hide) {
  const hs = $("healthStrip");
  if (!hs) return;
  if (hide) {
    const ml = A.margin_level != null && isFinite(A.margin_level) ? Number(A.margin_level).toFixed(1) + "%" : "-";
    hs.innerHTML = [
      `<div class="hs-item"><span class="lbl">Margin Level</span><b>${ml}</b></div>`,
      `<div class="hs-item"><span class="lbl">Leverage</span><b>1:${acc.leverage || "-"}</b></div>`,
      `<div class="hs-item"><span class="lbl">Server</span><b>${esc(acc.server || "-")}</b></div>`,
      `<div class="hs-item muted"><span>Balance &amp; lot amounts hidden</span></div>`,
    ].join("");
    hs.classList.remove("hide");
    return;
  }

  const eq = Number(A.equity) || 0;
  const margin = Number(A.margin) || 0;
  const free = A.free_margin != null ? Number(A.free_margin) : Math.max(0, eq - margin);
  const utilPct = eq > 0 ? Math.min(100, (margin / eq) * 100) : 0;
  const utilColor = utilPct > 50 ? "var(--critical)" : utilPct > 25 ? "var(--warning)" : "var(--good)";
  const mlNum = A.margin_level != null && isFinite(A.margin_level) ? Number(A.margin_level) : 0;
  const mlTxt = mlNum > 0 ? fmtN(mlNum, 1) + "%" : (margin === 0 ? "∞" : "-");
  const mlCls = mlNum > 0 && mlNum < 300 ? "neg" : (mlNum > 0 ? "pos" : "");

  hs.innerHTML = [
    `<div class="hs-item"><span class="lbl">Margin Used</span><b>${money(margin, false)}</b></div>`,
    `<div class="hs-item"><span class="lbl">Free Margin</span><b>${money(free, false)}</b></div>`,
    `<div class="hs-gauge-wrap" title="Margin utilization (${utilPct.toFixed(1)}% of equity)">` +
      `<span class="lbl">Util</span><div class="hs-gauge"><i style="width:${utilPct.toFixed(1)}%;background:${utilColor}"></i></div>` +
      `<b class="mono">${utilPct.toFixed(1)}%</b></div>`,
    `<div class="hs-item"><span class="lbl">Margin Level</span><b class="${mlCls}">${mlTxt}</b></div>`,
    `<div class="hs-item"><span class="lbl">Leverage</span><b>1:${acc.leverage || "-"}</b></div>`,
    A.net_deposits != null ? `<div class="hs-item"><span class="lbl">Net Deposits</span><b>${money(A.net_deposits, false)}</b></div>` : "",
  ].filter(Boolean).join("");
  hs.classList.remove("hide");
}

function renderSelBanner(L) {
  const bar = $("selBar");
  if (!bar) return;
  if (S.sel == null) {
    bar.classList.add("hide");
    bar.innerHTML = "";
    return;
  }
  const s = (L?.strategies || []).find(x => Number(x.magic) === S.sel);
  const name = s ? stratLabel(s.name, s.magic) : `Magic #${S.sel}`;
  bar.innerHTML = `
    <div>Filtering Analytics, Curves, Positions &amp; Trades to <b>${esc(name)}</b> <span class="mono muted">#${S.sel}</span></div>
    <div class="sel-bar-actions">
      <button type="button" class="btn sm" id="selInspectBtn">Open Inspector</button>
      <button type="button" class="btn sm" id="selClearBtn">Clear filter</button>
    </div>`;
  bar.classList.remove("hide");
  $("selClearBtn").onclick = () => { S.sel = null; render(); };
  $("selInspectBtn").onclick = () => openInspector(S.sel);
}

function syncMobileChips() {
  const mc = $("mobileChips");
  if (!mc) return;
  const ids = ["liveChip", "connChip", "algoChip", "shareChip", "redactChip"];
  mc.innerHTML = ids
    .map(id => $(id))
    .filter(el => el && !el.classList.contains("hide") && el.innerHTML.trim())
    .map(el => `<span class="${el.className}">${el.innerHTML}</span>`)
    .join("");
}

function render() {
  const d = S.data;
  if (!d) return;
  const auth = d.auth || { role: "admin", hide_balances: false };
  const isAdmin = auth.role === "admin";
  const hide = Boolean(auth.hide_balances);

  $("adminBtn").classList.toggle("hide", !isAdmin);
  $("mAdminBtn").classList.toggle("hide", !isAdmin);
  $("privMenu").classList.toggle("hide", !isAdmin);
  $("mPrivBox").classList.toggle("hide", !isAdmin);

  $("privBal").checked = S.priv.bal;
  $("privName").checked = S.priv.name;
  $("mPrivBal").checked = S.priv.bal;
  $("mPrivName").checked = S.priv.name;
  $("privLbl").textContent = isAdmin && (S.priv.bal || S.priv.name) ? "Privacy · On" : "Privacy";

  $("shareChip").classList.toggle("hide", isAdmin);
  if (!isAdmin) $("shareChip").textContent = "Read-only · " + (auth.label || "Shared");

  const hiddenBits = [hide ? "Balances" : "", auth.hide_name ? "Name" : ""].filter(Boolean);
  $("redactChip").classList.toggle("hide", !hiddenBits.length);
  $("redactChip").textContent = hiddenBits.join(" & ") + " hidden";

  const outTxt = S.shareMode ? "Exit share" : "Log out";
  $("logoutBtn").textContent = outTxt;
  $("mLogoutBtn").textContent = outTxt;

  renderAccountSwitcher(d);

  if (!d.live) {
    if (d.login != null) S.login = String(d.login);
    $("liveChip").innerHTML = `<span class="dot" style="background:var(--muted)"></span>Waiting for EA`;
    $("connChip").innerHTML = ""; $("connChip").classList.add("hide");
    $("algoChip").innerHTML = ""; $("algoChip").classList.add("hide");
    $("heroHeader").innerHTML = '<div class="hero-main"><div class="hero-kicker">Account Equity</div><div class="hero-val muted">-</div><div class="hero-sub">Waiting for first snapshot from monitor EA...</div></div>';
    $("heroEdge").innerHTML = "";
    $("healthStrip").classList.add("hide");
    renderSelBanner(null);

    const msgs = [isAdmin
      ? "No data received yet. Create a per-account ingest token in Admin (if not done yet), paste it into PortfolioMonitor.mq5, and wait about a minute."
      : "No data received for this account yet."];
    if (Array.isArray(d.errors) && d.errors.length) msgs.push("Backend query notice: " + esc(d.errors.join("; ")));
    $("banners").innerHTML = `<div class="banner warn">${msgs.map(x => `<div>${x}</div>`).join("")}</div>`;
    $("eqTitle").textContent = hide ? "Account return (%)" : "Account equity";
    $("eqSub").textContent = hide ? "Equity & balance % change in range" : "Equity & balance over range";
    $("expSub").textContent = hide ? "Open directional exposure (lots & $ hidden)" : "Open lots across all strategies";
    $("dailySub").textContent = "Per broker day, all strategies";
    $("stratSub").innerHTML = `Live figures from the monitor${hide ? " (% of balance; lots &amp; $ hidden)" : ""}. Click any row to open the Strategy Inspector.`;
    $("curveTitle").textContent = "Strategy P&L curves";
    $("curveSub").textContent = hide ? "Change in closed + floating P&L (% of balance) since start of range" : "Change in closed + floating P&L since the start of the range";
    ["eqLegend","curveLegend","exposure","attached","stratTbl","posTbl","posCards","trTbl","trCards","alerts","dowKpis","dowDiverging","wkKpis","wkTbl","contribChart","posSummary","trSummary"].forEach(id => { if ($(id)) $(id).innerHTML = ""; });
    ["posSub","trSub","foot","stratCount"].forEach(id => { if ($(id)) $(id).textContent = ""; });
    ["eqChart","ddChart","dailyChart","curveChart","wkChart"].forEach(id => { if ($(id)) $(id).innerHTML = '<div class="empty">No data yet</div>'; });
    $("tabStratBadge").classList.add("hide");
    $("tabActBadge").classList.add("hide");
    syncMobileChips();
    return;
  }

  $("connChip").classList.remove("hide");
  $("algoChip").classList.remove("hide");
  const L = d.live.payload || {}, A = L.acct || {}, acc = L.account || {};
  CUR = (acc.currency === "USD" || !acc.currency) ? "$" : acc.currency + " ";
  S.login = String(d.login);
  assignColors(L.strategies);

  const age = Date.now() - new Date(d.live.updated_at).getTime(), stale = age > 180e3;
  $("liveChip").innerHTML = `<span class="dot ${stale ? "" : "pulse"}" style="background:${stale ? "var(--critical)" : "var(--good)"}"></span>${stale ? "Stale" : "Live"} · ${ago(age)}`;
  $("connChip").innerHTML = `<span class="dot" style="background:${A.connected ? "var(--good)" : "var(--critical)"}"></span>${A.connected ? "Broker OK" : "Disconnected"}`;
  $("algoChip").innerHTML = `<span class="dot" style="background:${A.algo_enabled ? "var(--good)" : "var(--critical)"}"></span>Algo ${A.algo_enabled ? "On" : "Off"}`;
  syncMobileChips();

  // Tab badges
  const strats = L.strategies || [];
  const unkCount = isAdmin ? strats.filter(unidentified).length : 0;
  const orphanCount = strats.filter(s => s.status === "ORPHAN").length;
  const openPosCount = (L.positions || []).length;
  const critAlertCount = (d.alerts || []).filter(a => a.level === "crit").length;

  const sBadge = $("tabStratBadge");
  sBadge.textContent = strats.length;
  sBadge.classList.toggle("hide", !strats.length);
  sBadge.classList.toggle("crit", orphanCount > 0);

  const aBadge = $("tabActBadge");
  aBadge.textContent = openPosCount > 0 ? openPosCount : (critAlertCount > 0 ? `!${critAlertCount}` : "");
  aBadge.classList.toggle("hide", openPosCount === 0 && critAlertCount === 0);
  aBadge.classList.toggle("crit", critAlertCount > 0 || orphanCount > 0);

  const b = [];
  if (stale) b.push(`No update for ${ago(age).replace(" ago", "")} - the terminal, VPS or monitor EA may be down.`);
  if (!A.connected) b.push("Terminal is disconnected from the broker server.");
  if (!A.algo_enabled) b.push("Algo Trading is switched off - no EA can trade.");
  if (Array.isArray(d.errors) && d.errors.length) b.push("Backend query notice: " + esc(d.errors.join("; ")));
  strats.filter(s => s.status === "ORPHAN").forEach(s => {
    const fltTxt = hide ? pct(s.float_pct) : money(s.float);
    b.push(`Orphan positions: ${esc(s.name)} (#${s.magic}) has ${s.pos} open position(s), float ${fltTxt}, but its EA is not attached to a chart.`);
  });
  const unkTxt = unkCount
    ? `<div class="banner info banner-act"><div>${unkCount} strateg${unkCount === 1 ? "y is" : "ies are"} not identified: several EAs trade the same symbol, so the monitor cannot tell which EA uses ${unkCount === 1 ? "that magic number" : "those magic numbers"}. Choose the EA with <b>Name it</b> in Strategies.</div>` +
      `<button type="button" class="btn sm" id="showUnk">Show ${unkCount === 1 ? "it" : "them"}</button></div>`
    : "";
  $("banners").innerHTML = (b.length ? `<div class="banner">${b.map(x => `<div>${x}</div>`).join("")}</div>` : "") + unkTxt;

  renderSelBanner(L);

  const st = tradeKpis(d, hide);
  const eq = (d.equity || []).map(p => ({ t: new Date(p.ts).getTime(), ...p }));
  const acctRow = (d.accounts || []).find(a => String(a.login) === String(acc.login));
  const acctTitleTxt = acctRow ? acctTitle(acctRow) : `#${acc.login}`;

  const pill = (l, v, s, c = "", tip = "") =>
    `<div class="hero-pill"${tip ? ` title="${esc(tip)}"` : ""}><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="s">${s}</div></div>`;
  const edge = (l, v, s, c = "", tip = "") =>
    `<div class="hero-edge-item"${tip ? ` title="${esc(tip)}"` : ""}><div class="v ${c}">${v}</div><div class="l">${l}</div><div class="s">${s}</div></div>`;

  if (!hide) {
    const fltPct = A.balance ? (A.float / A.balance) * 100 : 0;
    const ddMaxTxt = money(-(A.dd_max ?? 0));
    const dayMaxTxt = money(-(A.day_max_dd ?? 0));
    const closedCountTxt = st.wrSub.includes("No closed") ? "0" : fmtN(Number(d.streaks?.total_trades ?? (d.trades || []).length), 0);

    $("heroHeader").innerHTML = `
      <div class="hero-main">
        <div class="hero-kicker">Account Equity · ${esc(acctTitleTxt)} <span class="mono">#${esc(acc.login)}</span></div>
        <div class="hero-val-row">
          <span class="hero-val">${money(A.equity, false)}</span>
          <span class="hero-today ${cls(A.day_pnl)}">${money(A.day_pnl)} (${pct(A.day_pnl_pct)}) today</span>
        </div>
        <div class="hero-sub">
          Balance ${money(A.balance, false)} · Floating <span class="${cls(A.float)}">${money(A.float)} (${pct(fltPct)})</span> · Closed today <span class="${cls(A.real_day)}">${money(A.real_day)}</span>
        </div>
      </div>
      <div class="hero-periods">
        ${pill("This week", money(A.real_week), "Yest " + money(A.real_prev_day), cls(A.real_week))}
        ${pill("This month", money(A.real_month), "Fees " + money(A.fees_all), cls(A.real_month))}
        ${pill("DD now", pct(-(A.dd_now_pct ?? 0), false), money(-(A.dd_now ?? 0)) + " peak", (A.dd_now_pct ?? 0) > 0.01 ? "neg" : "")}
      </div>`;

    $("heroEdge").innerHTML = [
      edge("Closed trades", closedCountTxt, "All stored history"),
      edge("Win rate", st.wrVal, st.wrSub, "", st.wrTip),
      edge("Profit factor", st.pfVal, st.pfSub, st.pfCls, st.pfTip),
      edge("Max drawdown", pct(-(A.dd_max_pct ?? 0), false), `${ddMaxTxt} · today ${dayMaxTxt}`, (A.dd_max_pct ?? 0) > 0.01 ? "neg" : "",
        `Worst % drop (${pct(-(A.dd_max_pct ?? 0), false)}) and currency drop (${ddMaxTxt}) across account history`),
      edge("Win / loss streaks", st.stVal, st.stSub, "", st.stTip),
    ].join("");
  } else {
    const eqRet = eq.length && eq[eq.length - 1].eq_ret_pct != null ? eq[eq.length - 1].eq_ret_pct : null;
    const closedCountTxt = st.wrSub.includes("No closed") ? "0" : fmtN(Number(d.streaks?.total_trades ?? (d.trades || []).length), 0);

    $("heroHeader").innerHTML = `
      <div class="hero-main">
        <div class="hero-kicker">Range Return · ${esc(acctTitleTxt)} <span class="mono">#${esc(acc.login)}</span></div>
        <div class="hero-val-row">
          <span class="hero-val ${cls(eqRet)}">${pct(eqRet)}</span>
          <span class="hero-today ${cls(A.day_pnl_pct)}">${pct(A.day_pnl_pct)} today</span>
        </div>
        <div class="hero-sub">
          Closed today <span class="${cls(A.real_day_pct)}">${pct(A.real_day_pct)}</span> · Floating <span class="${cls(A.float_pct)}">${pct(A.float_pct)}</span> · Balances hidden
        </div>
      </div>
      <div class="hero-periods">
        ${pill("This week", pct(A.real_week_pct), "Yest " + pct(A.real_prev_day_pct), cls(A.real_week_pct))}
        ${pill("This month", pct(A.real_month_pct), "Balances hidden", cls(A.real_month_pct))}
        ${pill("DD now", pct(-(A.dd_now_pct ?? 0), false), "From peak", (A.dd_now_pct ?? 0) > 0.01 ? "neg" : "")}
      </div>`;

    $("heroEdge").innerHTML = [
      edge("Closed trades", closedCountTxt, "All stored history"),
      edge("Win rate", st.wrVal, st.wrSub, "", st.wrTip),
      edge("Profit factor", st.pfVal, st.pfSub, st.pfCls, st.pfTip),
      edge("Max drawdown", pct(-(A.dd_max_pct ?? 0), false), "Today " + pct(-(A.day_max_dd_pct ?? 0), false), (A.dd_max_pct ?? 0) > 0.01 ? "neg" : ""),
      edge("Win / loss streaks", st.stVal, st.stSub, "", st.stTip),
    ].join("");
  }

  renderHealthStrip(A, acc, hide);

  if (S.view === "overview") {
    renderOverviewCharts(eq, d, hide);
    renderExposure(L, hide);
    renderAttached(L);
  } else if (S.view === "analytics") {
    renderAnalytics(d, hide);
    renderCurves(hide);
  } else if (S.view === "strategies") {
    renderStrategies(hide);
  } else if (S.view === "activity") {
    renderPositions(hide);
    renderTrades(hide);
    renderAlerts();
  }

  if (S.inspMagic != null && !$("inspBg").classList.contains("hide")) {
    renderInspector(S.inspMagic);
  }

  const lastPush = L.utc ? new Date(L.utc * 1000).toLocaleString() : "-";
  const lblTxt = acctRow?.label ? `${acctRow.label} (#${acc.login})` : `Account #${acc.login}`;
  $("foot").textContent = `${lblTxt} · ${acc.company || ""} · ${acc.server || ""} · leverage 1:${acc.leverage || "-"} · monitor time ${lastPush} · auto-refresh ${S.paused ? "paused" : (CFG.refreshSeconds || 30) + "s"}`;
}
