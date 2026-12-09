"use strict";
function renderExposure(L, hide) {
  const ex = L.exposure || [];
  $("expSub").textContent = hide ? "Open directional exposure (lots & $ hidden)" : "Open lots across all strategies";
  if (!ex.length) { $("exposure").innerHTML = '<div class="empty">No open positions</div>'; return; }
  if (!hide) {
    $("exposure").innerHTML = `<table><thead><tr><th class="nosort">Symbol</th><th class="nosort">Buy</th><th class="nosort">Sell</th><th class="nosort">Net</th><th class="nosort">Float</th></tr></thead><tbody>` +
      ex.map(e => `<tr><td><b>${esc(e.symbol)}</b></td><td>${(e.buy ?? 0).toFixed(2)}</td><td>${(e.sell ?? 0).toFixed(2)}</td><td>${((e.buy ?? 0) - (e.sell ?? 0) > 0 ? "+" : "") + ((e.buy ?? 0) - (e.sell ?? 0)).toFixed(2)}</td><td class="${cls(e.float)}">${money(e.float)}</td></tr>`).join("") + "</tbody></table>";
  } else {
    $("exposure").innerHTML = `<table><thead><tr><th class="nosort">Symbol</th><th class="nosort">Direction</th><th class="nosort">Float %</th></tr></thead><tbody>` +
      ex.map(e => `<tr><td><b>${esc(e.symbol)}</b></td><td>${esc(e.bias || "-")}${e.hedged && e.bias !== "HEDGED" ? " (hedged)" : ""}</td><td class="${cls(e.float_pct)}">${pct(e.float_pct)}</td></tr>`).join("") + "</tbody></table>";
  }
}

/** True when the monitor could not tell which of several EAs on the same symbol owns this magic number. */
const unidentified = s => Number(s.magic) > 0 && (s.link === "?" || /^\? \(/.test(s.name || ""));

/** Strategy name cell: colour key, name (or "Not identified"), and for the Master Admin a rename button. */
function nameCell(s) {
  const key = `<i style="width:9px;height:9px;border-radius:3px;display:inline-block;flex:none;background:${colorOf(s.magic)}"></i>`;
  const unk = unidentified(s);
  const label = unk
    ? `<em class="muted" title="${esc("Could be: " + (s.cands || "").replace(/ \/ /g, ", "))}">Not identified</em>`
    : esc(s.name);
  const tag = s.link === "dash" ? ` <span class="tag" title="Name chosen in the dashboard">named</span>` : "";
  let btn = "";
  if (S.data?.auth?.role === "admin" && Number(s.magic) > 0) {
    btn = unk
      ? ` <button type="button" class="btn sm nm-btn" data-name-magic="${s.magic}" title="Choose which EA this magic number belongs to">Name it</button>`
      : ` <button type="button" class="nm-ico" data-name-magic="${s.magic}" title="Rename or choose the EA" aria-label="Rename strategy ${s.magic}">&#9998;</button>`;
  }
  return `<span class="st">${key}<b>${label}</b>${tag}${btn}</span>`;
}

function renderAttached(L) {
  const at = L.attached || [];
  $("attached").innerHTML = at.length ? `<table><thead><tr><th class="nosort">EA</th><th class="nosort">Chart</th><th class="nosort">Status</th></tr></thead><tbody>` +
    at.map(a => `<tr><td><b>${esc(a.name)}</b></td><td>${esc(a.symbol)} <span class="muted">${esc(a.tf)}</span></td><td class="${a.linked ? "pos" : "muted"}">${a.linked ? "linked" : "idle"}</td></tr>`).join("") + "</tbody></table>"
    : '<div class="empty">No EAs found on charts</div>';
}

const COLS_FULL = [
  { k: "status", h: "Status", l: 1, v: s => RANK[s.status] ?? 9, f: s => `<span class="st" title="${esc(STATUS[s.status]?.l || s.status)}"><span class="dot" style="background:${STATUS[s.status]?.c || "var(--muted)"}"></span>${STATUS[s.status]?.t || esc(s.status)}</span>` },
  { k: "name", h: "Strategy", l: 1, v: s => (s.name || "").toLowerCase(), f: s => nameCell(s) },
  { k: "magic", h: "Magic", v: s => s.magic, f: s => `<span class="mono">${s.magic || "-"}</span>` },
  { k: "symbols", h: "Symbols", l: 1, v: s => s.symbols || "", f: s => esc(s.symbols) },
  { k: "pos", h: "Pos", v: s => s.pos ?? 0, f: s => s.pos ?? 0 },
  { k: "lots", h: "Lots", v: s => (s.lots_buy ?? 0) + (s.lots_sell ?? 0), f: s => ((s.lots_buy ?? 0) + (s.lots_sell ?? 0)).toFixed(2) },
  { k: "float", h: "Float", v: s => s.float ?? 0, f: s => `<span class="${cls(s.float)}">${money(s.float)}</span>` },
  { k: "real_day", h: "Today", v: s => s.real_day ?? 0, f: s => `<span class="${cls(s.real_day)}">${money(s.real_day)}</span>` },
  { k: "real_week", h: "Week", v: s => s.real_week ?? 0, f: s => `<span class="${cls(s.real_week)}">${money(s.real_week)}</span>` },
  { k: "real_month", h: "Month", v: s => s.real_month ?? 0, f: s => `<span class="${cls(s.real_month)}">${money(s.real_month)}</span>` },
  { k: "real_all", h: "All-time", v: s => s.real_all ?? 0, f: s => `<span class="${cls(s.real_all)}">${money(s.real_all)}</span>` },
  { k: "best_day", h: "Best float today", v: s => s.best_day ?? 0, f: s => money(s.best_day) },
  { k: "worst_day", h: "Worst float today", v: s => s.worst_day ?? 0, f: s => `<span class="${cls(s.worst_day)}">${money(s.worst_day)}</span>` },
  { k: "worst_all", h: "Worst float ever", v: s => s.worst_all ?? 0, f: s => `<span class="${cls(s.worst_all)}">${money(s.worst_all)}</span>` },
  { k: "cur_dd", h: "DD now", v: s => s.cur_dd ?? 0, f: s => (s.cur_dd ?? 0) > 0.005 ? `<span class="neg">${money(-s.cur_dd)}</span> <span class="muted">${(s.cur_dd_pct ?? 0).toFixed(2)}%</span>` : '<span class="muted">at peak</span>' },
  { k: "max_dd", h: "Max DD", v: s => s.max_dd ?? 0, f: s => `${money(-(s.max_dd ?? 0))} <span class="muted">${(s.max_dd_pct ?? 0).toFixed(2)}%</span>` },
  { k: "days_since_peak", h: "Days in DD", v: s => (s.cur_dd ?? 0) > 0.005 ? (s.days_since_peak ?? 0) : 0, f: s => (s.cur_dd ?? 0) > 0.005 ? (s.days_since_peak ?? 0).toFixed(1) : "0" },
  { k: "trades", h: "Trades", v: s => s.trades ?? 0, f: s => s.trades ?? 0 },
  { k: "win_rate", h: "Win %", v: s => s.win_rate ?? 0, f: s => s.trades ? (s.win_rate ?? 0).toFixed(0) + "%" : "-" },
  { k: "pf", h: "PF", v: s => s.pf ?? 0, f: s => s.trades ? ((s.pf ?? 0) >= 999 ? "∞" : (s.pf ?? 0).toFixed(2)) : "-" },
  { k: "expectancy", h: "Exp./trade", v: s => s.expectancy ?? 0, f: s => s.trades ? `<span class="${cls(s.expectancy)}">${money(s.expectancy)}</span>` : "-" },
  { k: "sharpe", h: "Sharpe", v: s => s.sharpe ?? 0, f: s => s.sharpe ? s.sharpe.toFixed(2) : "-" },
  { k: "consec_loss", h: "Loss streak", v: s => s.consec_loss ?? 0, f: s => `${s.consec_loss ?? 0} <span class="muted">/ ${s.max_consec_loss ?? 0}</span>` },
  { k: "r_net", h: "Range P&L", v: s => s._p?.net ?? 0, f: s => s._p ? `<span class="${cls(s._p.net)}">${money(s._p.net)}</span>` : "-" },
  { k: "r_n", h: "Range trades", v: s => s._p?.n ?? 0, f: s => s._p?.n ?? 0 },
  { k: "r_pf", h: "Range PF", v: s => s._p ? (s._p.gross_loss > 0 ? s._p.gross_win / s._p.gross_loss : 999) : 0, f: s => s._p ? (s._p.gross_loss > 0 ? (s._p.gross_win / s._p.gross_loss).toFixed(2) : "∞") : "-" },
];

const COLS_HIDDEN = [
  COLS_FULL[0], COLS_FULL[1], COLS_FULL[2], COLS_FULL[3], COLS_FULL[4],
  { k: "float_pct", h: "Float %", v: s => s.float_pct ?? 0, f: s => `<span class="${cls(s.float_pct)}">${pct(s.float_pct)}</span>` },
  { k: "real_day_pct", h: "Today %", v: s => s.real_day_pct ?? 0, f: s => `<span class="${cls(s.real_day_pct)}">${pct(s.real_day_pct)}</span>` },
  { k: "real_week_pct", h: "Week %", v: s => s.real_week_pct ?? 0, f: s => `<span class="${cls(s.real_week_pct)}">${pct(s.real_week_pct)}</span>` },
  { k: "real_month_pct", h: "Month %", v: s => s.real_month_pct ?? 0, f: s => `<span class="${cls(s.real_month_pct)}">${pct(s.real_month_pct)}</span>` },
  { k: "real_all_pct", h: "All-time %", v: s => s.real_all_pct ?? 0, f: s => `<span class="${cls(s.real_all_pct)}">${pct(s.real_all_pct)}</span>` },
  { k: "worst_day_pct", h: "Worst float today %", v: s => s.worst_day_pct ?? 0, f: s => `<span class="${cls(s.worst_day_pct)}">${pct(s.worst_day_pct)}</span>` },
  { k: "worst_all_pct", h: "Worst float ever %", v: s => s.worst_all_pct ?? 0, f: s => `<span class="${cls(s.worst_all_pct)}">${pct(s.worst_all_pct)}</span>` },
  { k: "cur_dd_pct", h: "DD now %", v: s => s.cur_dd_pct ?? 0, f: s => (s.cur_dd_pct ?? 0) > 0.005 ? `<span class="neg">-${(s.cur_dd_pct ?? 0).toFixed(2)}%</span>` : '<span class="muted">at peak</span>' },
  { k: "max_dd_pct", h: "Max DD %", v: s => s.max_dd_pct ?? 0, f: s => `-${(s.max_dd_pct ?? 0).toFixed(2)}%` },
  { k: "days_since_peak", h: "Days in DD", v: s => (s.cur_dd_pct ?? 0) > 0.005 ? (s.days_since_peak ?? 0) : 0, f: s => (s.cur_dd_pct ?? 0) > 0.005 ? (s.days_since_peak ?? 0).toFixed(1) : "0" },
  COLS_FULL[17], COLS_FULL[18], COLS_FULL[19], COLS_FULL[21], COLS_FULL[22],
  { k: "r_net_pct", h: "Range %", v: s => s._p?.net_pct ?? 0, f: s => s._p ? `<span class="${cls(s._p.net_pct)}">${pct(s._p.net_pct)}</span>` : "-" },
  COLS_FULL[24],
  { k: "r_pf_h", h: "Range PF", v: s => s._p?.pf ?? 0, f: s => s._p ? ((s._p.pf ?? 0) >= 999 ? "∞" : Number(s._p.pf ?? 0).toFixed(2)) : "-" },
];

const COL_SETS = {
  overview: new Set(["status", "name", "magic", "symbols", "pos", "lots", "float", "real_day", "real_week", "real_month", "cur_dd", "r_net",
    "float_pct", "real_day_pct", "real_week_pct", "real_month_pct", "cur_dd_pct", "r_net_pct"]),
  risk: new Set(["status", "name", "cur_dd", "max_dd", "days_since_peak", "worst_day", "worst_all", "trades", "win_rate", "pf", "expectancy", "sharpe", "consec_loss", "r_n", "r_pf",
    "cur_dd_pct", "max_dd_pct", "worst_day_pct", "worst_all_pct", "r_pf_h"]),
};

/** Strategy rows after the search box and status filter (shared by the table and the CSV export). */
function strategyRows(hide) {
  const d = S.data, L = d.live.payload;
  const ps = new Map((d.period_stats || []).map(p => [Number(p.magic), p]));
  const q = S.filter.q.trim().toLowerCase(), st = S.filter.status;
  const all = (L.strategies || []).map(s => ({ ...s, _p: ps.get(Number(s.magic)) }));
  const isActive = s => s.status !== "STOPPED" || s.pos > 0 || s._p || Math.abs((hide ? s.real_month_pct : s.real_month) ?? 0) > 0.01;
  const rows = all.filter(s =>
    (st === "all" ? true : st === "active" ? isActive(s) : st === "unidentified" ? unidentified(s) : s.status === st) &&
    (!q || `${s.name || ""} ${s.magic} ${s.symbols || ""} ${s.ea || ""} ${unidentified(s) ? "not identified" : ""}`.toLowerCase().includes(q)));
  return { rows, total: all.length };
}

function visibleCols(hide) {
  const allCols = hide ? COLS_HIDDEN : COLS_FULL;
  const set = COL_SETS[S.stratCols];
  return { allCols, cols: set ? allCols.filter(c => set.has(c.k)) : allCols };
}

function renderStrategies(hide) {
  const { allCols, cols } = visibleCols(hide);
  const { rows, total } = strategyRows(hide);
  $("stratCount").textContent = rows.length === total ? `${total}` : `${rows.length} of ${total}`;
  const c = allCols.find(x => x.k === S.sort.k) || cols[0];
  rows.sort((a, b) => {
    const va = c.v(a), vb = c.v(b);
    const fa = (hide ? a.float_pct : a.float) ?? 0, fb = (hide ? b.float_pct : b.float) ?? 0;
    return (va > vb ? 1 : va < vb ? -1 : 0) * S.sort.d || (fb - fa);
  });
  $("stratSub").innerHTML = `Live figures from the monitor${hide ? " (% of balance; lots &amp; $ hidden)" : ""}. Click any row to open the Strategy Inspector drawer.`;
  $("stratTbl").innerHTML = `<thead><tr>${cols.map(x => `<th class="${x.l ? "l" : ""}" data-k="${x.k}">${x.h}${S.sort.k === x.k ? (S.sort.d > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>` +
    (rows.length ? rows.map(s => `<tr data-m="${s.magic}" class="${S.sel === s.magic ? "sel" : ""}" style="cursor:pointer">${cols.map(x => `<td class="${x.l ? "l" : ""}">${x.f(s)}</td>`).join("")}</tr>`).join("")
                 : `<tr><td colspan="${cols.length}" class="empty">${total ? "No strategies match the filter" : "No strategies yet"}</td></tr>`) + "</tbody>";
}

function exportStrategies() {
  if (!S.data?.live) return;
  const hide = Boolean(S.data.auth?.hide_balances);
  const { rows } = strategyRows(hide);
  const keys = hide
    ? ["magic", "name", "status", "symbols", "pos", "float_pct", "real_day_pct", "real_week_pct", "real_month_pct", "real_all_pct",
       "worst_day_pct", "worst_all_pct", "cur_dd_pct", "max_dd_pct", "days_since_peak", "trades", "win_rate", "pf", "sharpe",
       "consec_loss", "max_consec_loss", "avg_hold_min"]
    : ["magic", "name", "status", "symbols", "pos", "lots_buy", "lots_sell", "float", "real_day", "real_prev_day", "real_week",
       "real_month", "real_all", "best_day", "worst_day", "worst_all", "cur_dd", "cur_dd_pct", "max_dd", "max_dd_pct",
       "days_since_peak", "trades", "wins", "losses", "win_rate", "pf", "avg_win", "avg_loss", "expectancy", "sharpe",
       "consec_loss", "max_consec_loss", "avg_hold_min", "avg_mae", "worst_mae", "commission", "swap"];
  const rk = hide ? ["range_n", "range_net_pct", "range_pf"] : ["range_n", "range_net", "range_pf"];
  downloadCsv(`strategies_${S.data.login}_${S.range}_${fileStamp()}.csv`, [...keys, ...rk], rows.map(s => [
    ...keys.map(k => s[k]),
    s._p?.n ?? null,
    hide ? s._p?.net_pct ?? null : s._p?.net ?? null,
    s._p ? (s._p.pf ?? (s._p.gross_loss > 0 ? s._p.gross_win / s._p.gross_loss : null)) : null,
  ]));
  toast("Strategies CSV downloaded", "ok");
}
