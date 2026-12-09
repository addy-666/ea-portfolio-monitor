"use strict";
// ------------------------------------------------------------------ Activity: Open Positions, Closed Trades, Alerts
const TRADE_ROWS = 400;

function syncStratFilterOptions(el, strats, currentVal) {
  if (!el) return;
  const opts = strats.slice().sort((a, b) => (a.magic || 0) - (b.magic || 0))
    .map(s => `<option value="${s.magic}">${esc(stratLabel(s.name, s.magic))} (#${s.magic})</option>`).join("");
  el.innerHTML = `<option value="all">All strategies</option>` + opts;
  el.value = currentVal || "all";
  if (el.value !== (currentVal || "all")) el.value = "all";
}

function renderPositions(hide) {
  const L = S.data.live.payload;
  const strats = L.strategies || [];
  const names = new Map(strats.map(s => [Number(s.magic), stratLabel(s.name, s.magic)]));
  syncStratFilterOptions($("posStrat"), strats, S.sel != null ? String(S.sel) : S.act.posStrat);

  const allPs = L.positions || [];
  let ps = allPs.slice();
  if (S.sel != null) ps = ps.filter(p => Number(p.magic) === S.sel);
  else if (S.act.posStrat !== "all") ps = ps.filter(p => String(p.magic) === S.act.posStrat);
  if (S.act.posSide !== "all") ps = ps.filter(p => p.type === S.act.posSide);
  if (S.act.posNoSl) ps = ps.filter(p => !p.sl || Number(p.sl) === 0);
  if (S.act.posQ.trim()) {
    const q = S.act.posQ.trim().toLowerCase();
    ps = ps.filter(p => `${p.symbol} ${names.get(Number(p.magic)) || ""} ${p.magic} ${p.ticket} ${p.comment || ""}`.toLowerCase().includes(q));
  }

  ps.sort((a, b) => ((hide ? a.pl_pct : a.pl) ?? 0) - ((hide ? b.pl_pct : b.pl) ?? 0));

  $("posCountBadge").textContent = ps.length === allPs.length ? `${allPs.length}` : `${ps.length}/${allPs.length}`;
  $("posSub").textContent = `${ps.length} open position${ps.length === 1 ? "" : "s"}${S.sel != null ? " (strategy filtered)" : ""} · worst P&L first`;
  $("posNoSl").setAttribute("aria-pressed", String(S.act.posNoSl));

  // Summary strip
  const noSlCount = ps.filter(p => !p.sl || Number(p.sl) === 0).length;
  const sumPl = ps.reduce((a, p) => a + ((hide ? p.pl_pct : p.pl) ?? 0), 0);
  const buyLots = ps.filter(p => p.type === "BUY").reduce((a, p) => a + (p.lots ?? 0), 0);
  const sellLots = ps.filter(p => p.type === "SELL").reduce((a, p) => a + (p.lots ?? 0), 0);

  $("posSummary").innerHTML = ps.length ? [
    `<div class="mini-kpi"><div class="l">Open Float</div><div class="v ${cls(sumPl)}">${hide ? pct(sumPl) : money(sumPl)}</div></div>`,
    hide ? `<div class="mini-kpi"><div class="l">Buy / Sell</div><div class="v">${ps.filter(p => p.type === "BUY").length}B / ${ps.filter(p => p.type === "SELL").length}S</div></div>`
         : `<div class="mini-kpi"><div class="l">Lots (Buy / Sell)</div><div class="v">${buyLots.toFixed(2)} / ${sellLots.toFixed(2)}</div></div>`,
    `<div class="mini-kpi"><div class="l">Missing Stop Loss</div><div class="v ${noSlCount ? "neg" : "pos"}">${noSlCount}</div><div class="s">${noSlCount ? "Unprotected positions" : "All SL protected"}</div></div>`,
  ].join("") : "";

  if (!ps.length) {
    $("posTbl").innerHTML = '<tbody><tr><td class="empty">No matching open positions</td></tr></tbody>';
    $("posCards").innerHTML = '<div class="empty">No matching open positions</div>';
    return;
  }

  const sideBadge = t => `<span class="badge-side ${t === "BUY" ? "buy" : "sell"}">${esc(t)}</span>`;
  const slCell = sl => sl ? `<span class="mono">${sl}</span>` : `<span class="badge-warn" title="No Stop Loss set">NO SL</span>`;
  const openedTxt = p => (p.open_time > 0 && L.ts > 0) ? holdStr(L.ts - p.open_time) + " ago" : "-";

  if (!hide) {
    $("posTbl").innerHTML = `<thead><tr><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Lots</th><th class="nosort">Open</th><th class="nosort">SL</th><th class="nosort">TP</th><th class="nosort">P&amp;L</th><th class="nosort">Worst (MAE)</th><th class="nosort">Best (MFE)</th><th class="nosort">Opened</th></tr></thead><tbody>` +
      ps.map(p => `<tr><td class="l"><b>${esc(names.get(Number(p.magic)) || p.magic)}</b></td><td class="l"><b>${esc(p.symbol)}</b></td><td class="l">${sideBadge(p.type)}</td><td class="mono">${(p.lots ?? 0).toFixed(2)}</td><td class="mono">${p.open_px ?? "-"}</td><td>${slCell(p.sl)}</td><td class="mono">${p.tp || "-"}</td><td class="mono ${cls(p.pl)}"><b>${money(p.pl)}</b></td><td class="mono ${cls(p.mae)}">${money(p.mae)}</td><td class="mono">${money(p.mfe)}</td><td class="muted">${openedTxt(p)}</td></tr>`).join("") + "</tbody>";

    $("posCards").innerHTML = ps.map(p => `
      <div class="m-card">
        <div class="m-card-top">
          <span><b>${esc(p.symbol)}</b> ${sideBadge(p.type)} <span class="muted small">${(p.lots ?? 0).toFixed(2)} lots</span></span>
          <b class="mono ${cls(p.pl)}">${money(p.pl)}</b>
        </div>
        <div class="small muted">${esc(names.get(Number(p.magic)) || p.magic)} · ${openedTxt(p)}</div>
        <div class="m-card-grid">
          <div><span>Open</span><b class="mono">${p.open_px ?? "-"}</b></div>
          <div><span>SL / TP</span><b>${slCell(p.sl)} / ${p.tp || "-"}</b></div>
          <div><span>MAE / MFE</span><b class="mono">${money(p.mae)} / ${money(p.mfe)}</b></div>
        </div>
      </div>`).join("");
  } else {
    $("posTbl").innerHTML = `<thead><tr><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Open</th><th class="nosort">SL</th><th class="nosort">TP</th><th class="nosort">P&amp;L %</th><th class="nosort">Opened</th></tr></thead><tbody>` +
      ps.map(p => `<tr><td class="l"><b>${esc(names.get(Number(p.magic)) || p.magic)}</b></td><td class="l"><b>${esc(p.symbol)}</b></td><td class="l">${sideBadge(p.type)}</td><td class="mono">${p.open_px ?? "-"}</td><td>${slCell(p.sl)}</td><td class="mono">${p.tp || "-"}</td><td class="mono ${cls(p.pl_pct)}"><b>${pct(p.pl_pct)}</b></td><td class="muted">${openedTxt(p)}</td></tr>`).join("") + "</tbody>";

    $("posCards").innerHTML = ps.map(p => `
      <div class="m-card">
        <div class="m-card-top">
          <span><b>${esc(p.symbol)}</b> ${sideBadge(p.type)}</span>
          <b class="mono ${cls(p.pl_pct)}">${pct(p.pl_pct)}</b>
        </div>
        <div class="small muted">${esc(names.get(Number(p.magic)) || p.magic)} · ${openedTxt(p)}</div>
        <div class="m-card-grid">
          <div><span>Open</span><b class="mono">${p.open_px ?? "-"}</b></div>
          <div><span>SL</span><b>${slCell(p.sl)}</b></div>
          <div><span>TP</span><b class="mono">${p.tp || "-"}</b></div>
        </div>
      </div>`).join("");
  }
}

function filteredTrades() {
  let tr = S.data.trades || [];
  if (S.sel != null) tr = tr.filter(t => Number(t.magic) === S.sel);
  else if (S.act.trStrat !== "all") tr = tr.filter(t => String(t.magic) === S.act.trStrat);
  if (S.act.trRes === "win") tr = tr.filter(t => (t.net != null ? t.net > 0 : t.result === "win"));
  else if (S.act.trRes === "loss") tr = tr.filter(t => (t.net != null ? t.net < 0 : t.result === "loss"));
  if (S.act.trSide === "BUY") tr = tr.filter(t => t.dir > 0);
  else if (S.act.trSide === "SELL") tr = tr.filter(t => t.dir < 0);
  if (S.act.trQ.trim()) {
    const q = S.act.trQ.trim().toLowerCase();
    tr = tr.filter(t => `${t.symbol} ${t.strategy || ""} ${t.magic} ${t.pos_id}`.toLowerCase().includes(q));
  }
  return tr;
}

function renderTrades(hide) {
  const strats = S.data.live?.payload?.strategies || [];
  syncStratFilterOptions($("trStrat"), strats, S.sel != null ? String(S.sel) : S.act.trStrat);

  const allTr = S.data.trades || [];
  const tr = filteredTrades();
  const lim = S.showAllTrades ? tr.length : TRADE_ROWS;
  $("trMore").classList.toggle("hide", tr.length <= TRADE_ROWS);
  $("trMore").textContent = S.showAllTrades ? `Show latest ${TRADE_ROWS}` : `Show all ${tr.length}`;
  $("trCountBadge").textContent = tr.length === allTr.length ? `${allTr.length}` : `${tr.length}/${allTr.length}`;

  const wins = tr.filter(t => (t.net != null ? t.net > 0 : t.result === "win")).length;
  const wr = tr.length ? Math.round(wins / tr.length * 100) : 0;
  const avgHold = tr.length ? tr.reduce((a, t) => a + (t.hold_sec || 0), 0) / tr.length : 0;
  const netSum = tr.reduce((a, t) => a + ((hide ? t.net_pct : t.net) || 0), 0);

  $("trSummary").innerHTML = tr.length ? [
    `<div class="mini-kpi"><div class="l">Filtered Net</div><div class="v ${cls(netSum)}">${hide ? pct(netSum) : money(netSum)}</div></div>`,
    `<div class="mini-kpi"><div class="l">Win Rate</div><div class="v">${wr}%</div><div class="s">${wins}W / ${tr.length - wins} non-win</div></div>`,
    `<div class="mini-kpi"><div class="l">Avg Hold</div><div class="v">${holdStr(avgHold)}</div></div>`,
  ].join("") : "";

  const sideBadge = dir => dir > 0 ? `<span class="badge-side buy">BUY</span>` : dir < 0 ? `<span class="badge-side sell">SELL</span>` : "-";

  if (!hide) {
    $("trSub").textContent = `${tr.length} trade${tr.length === 1 ? "" : "s"} in range${S.sel != null ? " (strategy filtered)" : ""}` + (allTr.length >= 1000 ? " · latest 1,000 loaded" : "");
    $("trTbl").innerHTML = tr.length ? `<thead><tr><th class="l nosort">Closed</th><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Lots</th><th class="nosort">Held</th><th class="nosort">MAE</th><th class="nosort">Net</th></tr></thead><tbody>` +
      tr.slice(0, lim).map(t => `<tr><td class="l muted">${dt(t.close_time)}</td><td class="l">${esc(stratLabel(t.strategy, t.magic))}</td><td class="l"><b>${esc(t.symbol)}</b></td><td class="l">${sideBadge(t.dir)}</td><td class="mono">${(t.lots ?? 0).toFixed(2)}</td><td>${holdStr(t.hold_sec)}</td><td class="mono ${cls(t.mae)}">${t.mae == null ? "-" : money(t.mae)}</td><td class="mono ${cls(t.net)}"><b>${money(t.net)}</b></td></tr>`).join("") + "</tbody>"
      : '<tbody><tr><td class="empty">No matching closed trades in this range</td></tr></tbody>';

    $("trCards").innerHTML = tr.length ? tr.slice(0, Math.min(lim, 80)).map(t => `
      <div class="m-card">
        <div class="m-card-top">
          <span><b>${esc(t.symbol)}</b> ${sideBadge(t.dir)} <span class="muted small">${(t.lots ?? 0).toFixed(2)} lots</span></span>
          <b class="mono ${cls(t.net)}">${money(t.net)}</b>
        </div>
        <div class="small muted">${esc(stratLabel(t.strategy, t.magic))} · ${dt(t.close_time)}</div>
        <div class="m-card-grid">
          <div><span>Held</span><b>${holdStr(t.hold_sec)}</b></div>
          <div><span>MAE</span><b class="mono ${cls(t.mae)}">${t.mae == null ? "-" : money(t.mae)}</b></div>
          <div><span>Magic</span><b class="mono">#${t.magic}</b></div>
        </div>
      </div>`).join("") : '<div class="empty">No matching closed trades in this range</div>';
  } else {
    $("trSub").textContent = `${tr.length} trade${tr.length === 1 ? "" : "s"} in range${S.sel != null ? " (strategy filtered)" : ""}` + (allTr.length >= 1000 ? " · latest 1,000 loaded" : "");
    $("trTbl").innerHTML = tr.length ? `<thead><tr><th class="l nosort">Closed</th><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Held</th><th class="nosort">Return %</th><th class="l nosort">Result</th></tr></thead><tbody>` +
      tr.slice(0, lim).map(t => `<tr><td class="l muted">${dt(t.close_time)}</td><td class="l">${esc(stratLabel(t.strategy, t.magic))}</td><td class="l"><b>${esc(t.symbol)}</b></td><td class="l">${sideBadge(t.dir)}</td><td>${holdStr(t.hold_sec)}</td><td class="mono ${cls(t.net_pct)}"><b>${pct(t.net_pct)}</b></td><td class="l ${t.result === "win" ? "pos" : (t.result === "loss" ? "neg" : "muted")}">${esc((t.result || "-").toUpperCase())}</td></tr>`).join("") + "</tbody>"
      : '<tbody><tr><td class="empty">No matching closed trades in this range</td></tr></tbody>';

    $("trCards").innerHTML = tr.length ? tr.slice(0, Math.min(lim, 80)).map(t => `
      <div class="m-card">
        <div class="m-card-top">
          <span><b>${esc(t.symbol)}</b> ${sideBadge(t.dir)}</span>
          <b class="mono ${cls(t.net_pct)}">${pct(t.net_pct)}</b>
        </div>
        <div class="small muted">${esc(stratLabel(t.strategy, t.magic))} · ${dt(t.close_time)} · ${holdStr(t.hold_sec)}</div>
      </div>`).join("") : '<div class="empty">No matching closed trades in this range</div>';
  }
}

function renderAlerts() {
  const lbl = { crit: "Critical", warn: "Warning", info: "Info" };
  const all = S.data.alerts || [];
  const lvl = S.act.alLvl || "all";
  const q = S.act.alQ.trim().toLowerCase();

  document.querySelectorAll("#alLevel button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lvl === lvl)));

  const al = all.filter(a => (lvl === "all" || a.level === lvl) && (!q || String(a.text || "").toLowerCase().includes(q)));
  $("alCountBadge").textContent = al.length === all.length ? `${all.length}` : `${al.length}/${all.length}`;

  $("alerts").innerHTML = al.length ? al.map(a => {
    const lv = a.level === "crit" || a.level === "warn" ? a.level : "info";
    return `<div class="alert-item ${lv}">
      <div class="alert-meta"><span class="alert-lvl ${lv}">${lbl[a.level] || esc(a.level)}</span><time>${dt(a.ts)}</time></div>
      <div>${esc(a.text)}</div>
    </div>`;
  }).join("") : '<div class="empty">No alerts match the current filter</div>';
}

function exportPositions() {
  if (!S.data?.live) return;
  const hide = Boolean(S.data.auth?.hide_balances), L = S.data.live.payload;
  const names = new Map((L.strategies || []).map(s => [Number(s.magic), stratLabel(s.name, s.magic)]));
  let ps = L.positions || [];
  if (S.sel != null) ps = ps.filter(p => Number(p.magic) === S.sel);
  const iso = t => (t > 0 ? new Date((t - (L.account?.srv_offset || 0)) * 1000).toISOString() : "");
  const head = ["ticket", "magic", "strategy", "symbol", "side", ...(hide ? [] : ["lots"]), "open_px", "sl", "tp", "open_time_utc",
                ...(hide ? ["pl_pct"] : ["pl", "mae", "mfe"]), "comment"];
  downloadCsv(`positions_${S.data.login}_${fileStamp()}.csv`, head, ps.map(p => [
    p.ticket, p.magic, names.get(Number(p.magic)) || "", p.symbol, p.type, ...(hide ? [] : [p.lots]), p.open_px, p.sl, p.tp,
    iso(p.open_time), ...(hide ? [p.pl_pct] : [p.pl, p.mae, p.mfe]), p.comment || ""]));
  toast("Open positions CSV downloaded", "ok");
}

function exportTrades() {
  if (!S.data) return;
  const hide = Boolean(S.data.auth?.hide_balances);
  const tr = filteredTrades();
  const head = ["pos_id", "magic", "strategy", "symbol", "side", ...(hide ? [] : ["lots"]), "open_time_utc", "close_time_utc",
                "broker_day", "hold_sec", "open_px", "close_px", ...(hide ? ["net_pct", "result"] : ["net", "mae", "mfe"])];
  downloadCsv(`trades_${S.data.login}_${S.range}_${fileStamp()}.csv`, head, tr.map(t => [
    t.pos_id, t.magic, t.strategy, t.symbol, t.dir > 0 ? "BUY" : t.dir < 0 ? "SELL" : "", ...(hide ? [] : [t.lots]),
    t.open_time, t.close_time, t.close_day, t.hold_sec, t.open_px, t.close_px,
    ...(hide ? [t.net_pct, t.result] : [t.net, t.mae, t.mfe])]));
  toast("Closed trades CSV downloaded", "ok");
}
