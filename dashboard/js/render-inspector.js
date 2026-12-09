"use strict";
// ------------------------------------------------------------------ Strategy Inspector Slide-Over Drawer
function openInspector(magic) {
  if (!S.data?.live) return;
  S.inspMagic = Number(magic);
  renderInspector(S.inspMagic);
  $("inspBg").classList.remove("hide");
  $("inspCloseBtn").focus();
}

function closeInspector() {
  $("inspBg").classList.add("hide");
  S.inspMagic = null;
}

function renderInspector(magic) {
  const d = S.data;
  if (!d?.live) { closeInspector(); return; }
  const hide = Boolean(d.auth?.hide_balances);
  const isAdmin = d.auth?.role === "admin";
  const L = d.live.payload || {};
  const s = (L.strategies || []).find(x => Number(x.magic) === Number(magic));
  if (!s) { closeInspector(); return; }

  const stMeta = STATUS[s.status] || { c: "var(--muted)", t: s.status || "-" };
  const ps = (d.period_stats || []).find(p => Number(p.magic) === Number(magic));
  const label = stratLabel(s.name, s.magic);
  const fVal = (m, p) => hide ? pct(p) : money(m);

  $("inspBadges").innerHTML = [
    `<span class="chip"><span class="dot" style="background:${stMeta.c}"></span>${esc(stMeta.t)}</span>`,
    `<span class="chip mono">#${s.magic}</span>`,
    s.symbols ? `<span class="chip">${esc(s.symbols)}</span>` : "",
    s.link === "dash" ? `<span class="chip">Named in dashboard</span>` : "",
  ].filter(Boolean).join("");

  $("inspTitle").textContent = label;
  $("inspSub").textContent = unidentified(s)
    ? `Auto-detection ambiguous (${s.cands || "multiple EAs on symbol"})`
    : `EA: ${s.ea || s.name || "-"} · Link mode: ${s.link || "auto"}`;

  const renameBtn = $("inspRenameBtn");
  renameBtn.classList.toggle("hide", !(isAdmin && Number(s.magic) > 0));
  renameBtn.onclick = () => openNameModal(s.magic);

  const filterBtn = $("inspFilterBtn");
  const isSel = S.sel === Number(s.magic);
  filterBtn.textContent = isSel ? "Clear Dashboard Filter" : "Filter Dashboard to EA";
  filterBtn.onclick = () => {
    S.sel = isSel ? null : Number(s.magic);
    render();
    toast(S.sel != null ? `Filtered dashboard to ${label}` : "Cleared strategy filter", "info");
  };

  // Top mini KPIs
  const fltVal = hide ? pct(s.float_pct) : money(s.float);
  const fltCls = cls(hide ? s.float_pct : s.float);
  const dayVal = fVal(s.real_day, s.real_day_pct);
  const wkVal = fVal(s.real_week, s.real_week_pct);
  const moVal = fVal(s.real_month, s.real_month_pct);
  const allVal = fVal(s.real_all, s.real_all_pct);
  const ddVal = (hide ? (s.cur_dd_pct ?? 0) : (s.cur_dd ?? 0)) > 0.005
    ? (hide ? `-${(s.cur_dd_pct ?? 0).toFixed(2)}%` : `${money(-s.cur_dd)} (${(s.cur_dd_pct ?? 0).toFixed(2)}%)`)
    : "At peak";

  $("inspKpis").innerHTML = [
    `<div class="mini-kpi"><div class="l">Live Float (${s.pos ?? 0} pos)</div><div class="v ${fltCls}">${fltVal}</div></div>`,
    `<div class="mini-kpi"><div class="l">Today (Closed)</div><div class="v ${cls(hide ? s.real_day_pct : s.real_day)}">${dayVal}</div></div>`,
    `<div class="mini-kpi"><div class="l">Week / Month</div><div class="v ${cls(hide ? s.real_week_pct : s.real_week)}">${wkVal}</div><div class="s">Mo: ${moVal}</div></div>`,
    `<div class="mini-kpi"><div class="l">All-Time Closed</div><div class="v ${cls(hide ? s.real_all_pct : s.real_all)}">${allVal}</div></div>`,
    `<div class="mini-kpi"><div class="l">Drawdown Now</div><div class="v ${ddVal === "At peak" ? "" : "neg"}">${ddVal}</div><div class="s">Max: -${(s.max_dd_pct ?? 0).toFixed(2)}%</div></div>`,
  ].join("");

  // Strategy curve inside drawer
  const pts = (d.strategy_curve || [])
    .filter(r => Number(r.magic) === Number(magic))
    .map(r => [new Date(r.ts).getTime(), hide ? r.eq_pct : r.eq])
    .filter(p => p[1] != null && isFinite(p[1]));
  const b0 = !hide && pts.length ? pts[0][1] : 0;
  lineChart($("inspCurve"), [{ name: label, color: colorOf(s.magic), pts: pts.map(p => [p[0], p[1] - b0]) }], {
    h: 185,
    zero: true,
    gradient: true,
    yFmt: hide ? (v => v.toFixed(1) + "%") : compact,
    tipFmt: hide ? (v => pct(v)) : (v => money(v)),
    label: `${label} curve`,
  });

  // Full telemetry grid
  const row = (k, v, c = "") => `<div class="insp-stat"><span>${k}</span><b class="${c}">${v}</b></div>`;
  const pfStr = s.trades ? ((s.pf ?? 0) >= 999 ? "∞" : Number(s.pf ?? 0).toFixed(2)) : "-";
  const stats = [
    row("Trades", `${s.trades ?? 0} (${s.wins ?? 0}W / ${s.losses ?? 0}L)`),
    row("Win Rate", s.trades ? `${Number(s.win_rate ?? 0).toFixed(1)}%` : "-"),
    row("Profit Factor", pfStr),
    row("Sharpe Ratio", s.sharpe ? Number(s.sharpe).toFixed(2) : "-"),
    row("Expectancy", s.trades ? fVal(s.expectancy, s.expectancy_pct) : "-", s.trades ? cls(hide ? s.expectancy_pct : s.expectancy) : ""),
    row("Loss Streak", `${s.consec_loss ?? 0} cur / ${s.max_consec_loss ?? 0} max`),
    row("Days in DD", (s.cur_dd_pct ?? 0) > 0.005 ? Number(s.days_since_peak ?? 0).toFixed(1) : "0"),
    row("Avg Hold", holdStr((s.avg_hold_min ?? 0) * 60)),
    row("Worst Float Today", fVal(s.worst_day, s.worst_day_pct), cls(hide ? s.worst_day_pct : s.worst_day)),
    row("Worst Float Ever", fVal(s.worst_all, s.worst_all_pct), cls(hide ? s.worst_all_pct : s.worst_all)),
    row("Range Trades", ps ? `${ps.n}` : "0"),
    row("Range Net", ps ? fVal(ps.net, ps.net_pct) : "-", ps ? cls(hide ? ps.net_pct : ps.net) : ""),
  ];
  if (!hide) {
    stats.push(
      row("Open Lots (B / S)", `${(s.lots_buy ?? 0).toFixed(2)} / ${(s.lots_sell ?? 0).toFixed(2)}`),
      row("Max Lots (Day / All)", `${(s.max_lots_day ?? 0).toFixed(2)} / ${(s.max_lots ?? 0).toFixed(2)}`),
      row("Best Float Today", money(s.best_day), cls(s.best_day)),
      row("Avg Win / Avg Loss", `${money(s.avg_win, false)} / ${money(-(s.avg_loss ?? 0))}`),
      row("Avg MAE / Worst MAE", `${money(s.avg_mae)} / ${money(s.worst_mae)}`, "neg"),
      row("Avg MFE", money(s.avg_mfe), cls(s.avg_mfe)),
      row("Commissions / Swap", `${money(s.commission)} / ${money(s.swap)}`),
    );
  }
  $("inspRiskGrid").innerHTML = stats.join("");

  // Strategy's open positions
  const openPos = (L.positions || []).filter(p => Number(p.magic) === Number(magic));
  $("inspPos").innerHTML = openPos.length
    ? `<table><thead><tr><th class="l nosort">Symbol</th><th class="l nosort">Side</th>${hide ? "" : '<th class="nosort">Lots</th>'}<th class="nosort">Open</th><th class="nosort">SL / TP</th><th class="nosort">${hide ? "P&L %" : "P&L"}</th></tr></thead><tbody>` +
      openPos.map(p => `<tr><td class="l"><b>${esc(p.symbol)}</b></td><td class="l">${esc(p.type)}</td>${hide ? "" : `<td>${(p.lots ?? 0).toFixed(2)}</td>`}<td>${p.open_px ?? "-"}</td><td>${p.sl || "-"} / ${p.tp || "-"}</td><td class="${cls(hide ? p.pl_pct : p.pl)}">${hide ? pct(p.pl_pct) : money(p.pl)}</td></tr>`).join("") + "</tbody></table>"
    : '<div class="empty">No open positions for this strategy</div>';

  // Strategy's recent trades
  const recTr = (d.trades || []).filter(t => Number(t.magic) === Number(magic)).slice(0, 15);
  $("inspTrades").innerHTML = recTr.length
    ? `<table><thead><tr><th class="l nosort">Closed</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th>${hide ? "" : '<th class="nosort">Lots</th>'}<th class="nosort">Held</th><th class="nosort">${hide ? "Return %" : "Net"}</th></tr></thead><tbody>` +
      recTr.map(t => `<tr><td class="l muted">${dt(t.close_time)}</td><td class="l">${esc(t.symbol)}</td><td class="l">${t.dir > 0 ? "BUY" : t.dir < 0 ? "SELL" : "-"}</td>${hide ? "" : `<td>${(t.lots ?? 0).toFixed(2)}</td>`}<td>${holdStr(t.hold_sec)}</td><td class="${cls(hide ? t.net_pct : t.net)}">${hide ? pct(t.net_pct) : money(t.net)}</td></tr>`).join("") + "</tbody></table>"
    : '<div class="empty">No closed trades in this range for this strategy</div>';
}
