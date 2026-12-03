"use strict";
function renderPositions(hide) {
  const L = S.data.live.payload, names = new Map((L.strategies || []).map(s => [Number(s.magic), stratLabel(s.name, s.magic)]));
  let ps = (L.positions || []).slice();
  if (S.sel != null) ps = ps.filter(p => Number(p.magic) === S.sel);
  ps.sort((a, b) => ((hide ? a.pl_pct : a.pl) ?? 0) - ((hide ? b.pl_pct : b.pl) ?? 0));
  $("posSub").textContent = `${ps.length} open position${ps.length === 1 ? "" : "s"}${S.sel != null ? " for the selected strategy" : ""} · worst first`;
  if (!ps.length) { $("posTbl").innerHTML = '<tbody><tr><td class="empty">No open positions</td></tr></tbody>'; return; }
  if (!hide) {
    $("posTbl").innerHTML = `<thead><tr><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Lots</th><th class="nosort">Open</th><th class="nosort">SL</th><th class="nosort">TP</th><th class="nosort">P&amp;L</th><th class="nosort">Worst (MAE)</th><th class="nosort">Best (MFE)</th><th class="nosort">Opened</th></tr></thead><tbody>` +
      ps.map(p => `<tr><td class="l">${esc(names.get(Number(p.magic)) || p.magic)}</td><td class="l">${esc(p.symbol)}</td><td class="l">${esc(p.type)}</td><td>${(p.lots ?? 0).toFixed(2)}</td><td>${p.open_px ?? "-"}</td><td>${p.sl || "-"}</td><td>${p.tp || "-"}</td><td class="${cls(p.pl)}">${money(p.pl)}</td><td class="${cls(p.mae)}">${money(p.mae)}</td><td>${money(p.mfe)}</td><td class="muted">${(p.open_time > 0 && L.ts > 0) ? holdStr(L.ts - p.open_time) + " ago" : "-"}</td></tr>`).join("") + "</tbody>";
  } else {
    $("posTbl").innerHTML = `<thead><tr><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Open</th><th class="nosort">SL</th><th class="nosort">TP</th><th class="nosort">P&amp;L %</th><th class="nosort">Opened</th></tr></thead><tbody>` +
      ps.map(p => `<tr><td class="l">${esc(names.get(Number(p.magic)) || p.magic)}</td><td class="l">${esc(p.symbol)}</td><td class="l">${esc(p.type)}</td><td>${p.open_px ?? "-"}</td><td>${p.sl || "-"}</td><td>${p.tp || "-"}</td><td class="${cls(p.pl_pct)}">${pct(p.pl_pct)}</td><td class="muted">${(p.open_time > 0 && L.ts > 0) ? holdStr(L.ts - p.open_time) + " ago" : "-"}</td></tr>`).join("") + "</tbody>";
  }
}

const TRADE_ROWS = 400;
function renderTrades(hide) {
  let tr = S.data.trades || [];
  if (S.sel != null) tr = tr.filter(t => Number(t.magic) === S.sel);
  const lim = S.showAllTrades ? tr.length : TRADE_ROWS;
  $("trMore").classList.toggle("hide", tr.length <= TRADE_ROWS);
  $("trMore").textContent = S.showAllTrades ? `Show latest ${TRADE_ROWS}` : `Show all ${tr.length}`;
  if (!hide) {
    const net = tr.reduce((a, t) => a + (t.net || 0), 0);
    $("trSub").textContent = `${tr.length} trade${tr.length === 1 ? "" : "s"} in range${S.sel != null ? " for the selected strategy" : ""} · net ${money(net)}` + (tr.length >= 1000 ? " (latest 1,000)" : "");
    $("trTbl").innerHTML = tr.length ? `<thead><tr><th class="l nosort">Closed</th><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Lots</th><th class="nosort">Held</th><th class="nosort">MAE</th><th class="nosort">Net</th></tr></thead><tbody>` +
      tr.slice(0, lim).map(t => `<tr><td class="l muted">${dt(t.close_time)}</td><td class="l">${esc(stratLabel(t.strategy, t.magic))}</td><td class="l">${esc(t.symbol)}</td><td class="l">${t.dir > 0 ? "BUY" : t.dir < 0 ? "SELL" : "-"}</td><td>${(t.lots ?? 0).toFixed(2)}</td><td>${holdStr(t.hold_sec)}</td><td class="${cls(t.mae)}">${t.mae == null ? "-" : money(t.mae)}</td><td class="${cls(t.net)}">${money(t.net)}</td></tr>`).join("") + "</tbody>"
      : '<tbody><tr><td class="empty">No closed trades in this range</td></tr></tbody>';
  } else {
    const netPct = tr.reduce((a, t) => a + (t.net_pct || 0), 0);
    $("trSub").textContent = `${tr.length} trade${tr.length === 1 ? "" : "s"} in range${S.sel != null ? " for the selected strategy" : ""} · net ${pct(netPct)}` + (tr.length >= 1000 ? " (latest 1,000)" : "");
    $("trTbl").innerHTML = tr.length ? `<thead><tr><th class="l nosort">Closed</th><th class="l nosort">Strategy</th><th class="l nosort">Symbol</th><th class="l nosort">Side</th><th class="nosort">Held</th><th class="nosort">Return %</th><th class="l nosort">Result</th></tr></thead><tbody>` +
      tr.slice(0, lim).map(t => `<tr><td class="l muted">${dt(t.close_time)}</td><td class="l">${esc(stratLabel(t.strategy, t.magic))}</td><td class="l">${esc(t.symbol)}</td><td class="l">${t.dir > 0 ? "BUY" : t.dir < 0 ? "SELL" : "-"}</td><td>${holdStr(t.hold_sec)}</td><td class="${cls(t.net_pct)}">${pct(t.net_pct)}</td><td class="l ${t.result === "win" ? "pos" : (t.result === "loss" ? "neg" : "muted")}">${esc((t.result || "-").toUpperCase())}</td></tr>`).join("") + "</tbody>"
      : '<tbody><tr><td class="empty">No closed trades in this range</td></tr></tbody>';
  }
}

function renderAlerts() {
  const icon = { crit: "var(--critical)", warn: "var(--warning)", info: "var(--s1)" };
  const lbl = { crit: "Critical", warn: "Warning", info: "Info" };
  const al = S.data.alerts || [];
  $("alerts").innerHTML = al.length ? al.map(a => `<div><time>${dt(a.ts)}</time><span class="st" title="${lbl[a.level] || esc(a.level)}"><span class="dot" style="background:${icon[a.level] || "var(--muted)"}"></span></span><span><span class="muted small">${lbl[a.level] || ""}</span> ${esc(a.text)}</span></div>`).join("")
    : '<div class="empty">No alerts</div>';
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
}

function exportTrades() {
  if (!S.data) return;
  const hide = Boolean(S.data.auth?.hide_balances);
  let tr = S.data.trades || [];
  if (S.sel != null) tr = tr.filter(t => Number(t.magic) === S.sel);
  const head = ["pos_id", "magic", "strategy", "symbol", "side", ...(hide ? [] : ["lots"]), "open_time_utc", "close_time_utc",
                "broker_day", "hold_sec", "open_px", "close_px", ...(hide ? ["net_pct", "result"] : ["net", "mae", "mfe"])];
  downloadCsv(`trades_${S.data.login}_${S.range}_${fileStamp()}.csv`, head, tr.map(t => [
    t.pos_id, t.magic, t.strategy, t.symbol, t.dir > 0 ? "BUY" : t.dir < 0 ? "SELL" : "", ...(hide ? [] : [t.lots]),
    t.open_time, t.close_time, t.close_day, t.hold_sec, t.open_px, t.close_px,
    ...(hide ? [t.net_pct, t.result] : [t.net, t.mae, t.mfe])]));
}
