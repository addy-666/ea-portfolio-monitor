"use strict";
// ------------------------------------------------------------------ render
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

function render() {
  const d = S.data;
  if (!d) return;
  const auth = d.auth || { role: "admin", hide_balances: false };
  const isAdmin = auth.role === "admin";
  const hide = Boolean(auth.hide_balances);

  $("adminBtn").classList.toggle("hide", !isAdmin);
  $("privMenu").classList.toggle("hide", !isAdmin);
  $("privBal").checked = S.priv.bal; $("privName").checked = S.priv.name;
  $("privMenu").querySelector("summary").textContent = isAdmin && (S.priv.bal || S.priv.name) ? "Privacy · on" : "Privacy";
  $("shareChip").classList.toggle("hide", isAdmin);
  if (!isAdmin) $("shareChip").textContent = "Read-only · " + (auth.label || "Shared");
  const hiddenBits = [hide ? "Balances" : "", auth.hide_name ? "Name" : ""].filter(Boolean);
  $("redactChip").classList.toggle("hide", !hiddenBits.length);
  $("redactChip").textContent = hiddenBits.join(" & ") + " hidden";
  $("logoutBtn").textContent = S.shareMode ? "Exit share" : "Log out";

  renderAccountSwitcher(d);

  if (!d.live) {
    if (d.login != null) S.login = String(d.login);
    $("liveChip").innerHTML = `<span class="dot" style="background:var(--muted)"></span>Waiting for EA`;
    $("connChip").innerHTML = ""; $("connChip").classList.add("hide");
    $("algoChip").innerHTML = ""; $("algoChip").classList.add("hide");
    $("kpis").innerHTML = "";
    const msgs = [isAdmin
      ? "No data received yet. Create a per-account ingest token in Admin (if not done yet), paste it into PortfolioMonitor.mq5, and wait about a minute."
      : "No data received for this account yet."];
    if (Array.isArray(d.errors) && d.errors.length) msgs.push("Backend query notice: " + esc(d.errors.join("; ")));
    $("banners").innerHTML = `<div class="banner warn">${msgs.map(x => `<div>${x}</div>`).join("")}</div>`;
    $("eqTitle").textContent = hide ? "Account return (%)" : "Account equity";
    $("eqSub").textContent = hide ? "Equity and balance % change over the selected range (balances hidden)" : "Equity and balance over the selected range";
    $("expSub").textContent = hide ? "Open directional exposure (lots & $ hidden)" : "Open lots across all strategies";
    $("dailySub").textContent = "Per broker day, all strategies";
    $("stratSub").innerHTML = `Live figures from the monitor${hide ? " (% of balance; lots &amp; $ hidden)" : ""}. Range columns use closed trades in the selected range. Click a row for details.`;
    $("curveTitle").textContent = "Strategy P&L curves";
    $("curveSub").textContent = hide ? "Change in closed + floating P&L (% of balance) since start of range" : "Change in closed + floating P&L since the start of the range";
    ["eqLegend","curveLegend","exposure","attached","stratTbl","posTbl","trTbl","alerts"].forEach(id => $(id).innerHTML = "");
    ["posSub","trSub","foot","stratCount"].forEach(id => $(id).textContent = "");
    ["eqChart","ddChart","dailyChart","curveChart"].forEach(id => $(id).innerHTML = '<div class="empty">No data yet</div>');
    return;
  }

  $("connChip").classList.remove("hide");
  $("algoChip").classList.remove("hide");
  const L = d.live.payload || {}, A = L.acct || {}, acc = L.account || {};
  CUR = (acc.currency === "USD" || !acc.currency) ? "$" : acc.currency + " ";
  S.login = String(d.login);
  assignColors(L.strategies);

  const age = Date.now() - new Date(d.live.updated_at).getTime(), stale = age > 180e3;
  $("liveChip").innerHTML = `<span class="dot" style="background:${stale ? "var(--critical)" : "var(--good)"}"></span>${stale ? "Stale" : "Live"} · updated ${ago(age)}`;
  $("connChip").innerHTML = `<span class="dot" style="background:${A.connected ? "var(--good)" : "var(--critical)"}"></span>${A.connected ? "Broker connected" : "Broker disconnected"}`;
  $("algoChip").innerHTML = `<span class="dot" style="background:${A.algo_enabled ? "var(--good)" : "var(--critical)"}"></span>Algo trading ${A.algo_enabled ? "on" : "off"}`;

  const b = [];
  if (stale) b.push(`No update for ${ago(age).replace(" ago", "")} - the terminal, VPS or monitor EA may be down.`);
  if (!A.connected) b.push("Terminal is disconnected from the broker server.");
  if (!A.algo_enabled) b.push("Algo Trading is switched off - no EA can trade.");
  if (Array.isArray(d.errors) && d.errors.length) b.push("Backend query notice: " + esc(d.errors.join("; ")));
  (L.strategies || []).filter(s => s.status === "ORPHAN").forEach(s => {
    const fltTxt = hide ? pct(s.float_pct) : money(s.float);
    b.push(`Orphan positions: ${esc(s.name)} (#${s.magic}) has ${s.pos} open position(s), float ${fltTxt}, but its EA is not attached to a chart.`);
  });
  const unk = isAdmin ? (L.strategies || []).filter(unidentified) : [];
  const unkTxt = unk.length
    ? `<div class="banner info banner-act"><div>${unk.length} strateg${unk.length === 1 ? "y is" : "ies are"} not identified: several EAs trade the same symbol, so the monitor cannot tell which EA uses ${unk.length === 1 ? "that magic number" : "those magic numbers"}. Choose the EA with <b>Name it</b> in the Strategies table.</div>` +
      `<button class="btn sm" id="showUnk">Show ${unk.length === 1 ? "it" : "them"}</button></div>`
    : "";
  $("banners").innerHTML = (b.length ? `<div class="banner">${b.map(x => `<div>${x}</div>`).join("")}</div>` : "") + unkTxt;

  const st = tradeKpis(d, hide);
  const eq = (d.equity || []).map(p => ({ t: new Date(p.ts).getTime(), ...p }));
  const k = (l, v, s, c = "", tip = "") => `<div class="kpi"${tip ? ` title="${esc(tip)}"` : ""}><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="s">${s}</div></div>`;
  if (!hide) {
    const ddMaxTxt = money(-(A.dd_max ?? 0));
    const dayMaxTxt = money(-(A.day_max_dd ?? 0));
    $("kpis").innerHTML = [
      k("Equity", money(A.equity, false), "Balance " + money(A.balance, false)),
      k("Floating P&amp;L", money(A.float), pct(A.balance ? A.float / A.balance * 100 : 0) + " of balance", cls(A.float)),
      k("Today", money(A.day_pnl), pct(A.day_pnl_pct) + " · closed " + money(A.real_day), cls(A.day_pnl)),
      k("This week (closed)", money(A.real_week), "Yesterday " + money(A.real_prev_day), cls(A.real_week)),
      k("This month (closed)", money(A.real_month), "Fees/charges " + money(A.fees_all), cls(A.real_month)),
      k("Drawdown now", pct(-(A.dd_now_pct ?? 0), false), money(-(A.dd_now ?? 0)) + " from equity peak", (A.dd_now_pct ?? 0) > 0.01 ? "neg" : ""),
      k("Max drawdown", pct(-(A.dd_max_pct ?? 0), false), `${ddMaxTxt} max · today ${dayMaxTxt} (${pct(-(A.day_max_dd_pct ?? 0), false)})`, "",
        `Worst % drop (${pct(-(A.dd_max_pct ?? 0), false)}) and worst currency drop (${ddMaxTxt}) across account history`),
      k("Win rate", st.wrVal, st.wrSub, "", st.wrTip),
      k("Profit factor", st.pfVal, st.pfSub, st.pfCls, st.pfTip),
      k("Win / loss streaks", st.stVal, st.stSub, "", st.stTip),
    ].join("");
  } else {
    const eqRet = eq.length && eq[eq.length - 1].eq_ret_pct != null ? eq[eq.length - 1].eq_ret_pct : null;
    $("kpis").innerHTML = [
      k("Range return", pct(eqRet), "Equity change in range", cls(eqRet)),
      k("Floating P&amp;L", pct(A.float_pct), "of account balance", cls(A.float_pct)),
      k("Today", pct(A.day_pnl_pct), "Closed " + pct(A.real_day_pct), cls(A.day_pnl_pct)),
      k("This week (closed)", pct(A.real_week_pct), "Yesterday " + pct(A.real_prev_day_pct), cls(A.real_week_pct)),
      k("This month (closed)", pct(A.real_month_pct), "Balances hidden", cls(A.real_month_pct)),
      k("Drawdown now", pct(-(A.dd_now_pct ?? 0), false), "From equity peak", (A.dd_now_pct ?? 0) > 0.01 ? "neg" : ""),
      k("Max drawdown", pct(-(A.dd_max_pct ?? 0), false), "Today's worst " + pct(-(A.day_max_dd_pct ?? 0), false)),
      k("Win rate", st.wrVal, st.wrSub, "", st.wrTip),
      k("Profit factor", st.pfVal, st.pfSub, st.pfCls, st.pfTip),
      k("Win / loss streaks", st.stVal, st.stSub, "", st.stTip),
    ].join("");
  }

  renderOverviewCharts(eq, d, hide);

  renderExposure(L, hide);
  renderAttached(L);
  renderStrategies(hide);
  renderCurves(hide);
  renderPositions(hide);
  renderTrades(hide);
  renderAlerts();

  const lastPush = L.utc ? new Date(L.utc * 1000).toLocaleString() : "-";
  const acctRow = (d.accounts || []).find(a => String(a.login) === String(acc.login));
  const lblTxt = acctRow?.label ? `${acctRow.label} (#${acc.login})` : `Account #${acc.login}`;
  $("foot").textContent = `${lblTxt} · ${acc.company || ""} · ${acc.server || ""} · leverage 1:${acc.leverage || "-"} · monitor time ${lastPush} · dashboard refreshes every ${CFG.refreshSeconds || 30}s`;
}
