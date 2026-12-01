"use strict";
/** Cumulative net deposits per equity point: forward-filled; points from before the backend stored it
 *  take the first known value, so cash flows are never drawn as drawdown. 0 when unknown. */
function fillNetDep(pts) {
  let last = null;
  const out = pts.map(p => { const v = p.net_dep; if (v != null && isFinite(v)) last = v; return last; });
  const first = out.find(v => v != null) ?? 0;
  return out.map(v => (v == null ? first : v));
}
function renderOverviewCharts(eq, d, hide) {
  // equity & drawdown charts
  if (!hide) {
    $("eqTitle").textContent = "Account equity";
    $("eqSub").textContent = "Equity and balance over the selected range";
    const sEq = { name: "Equity", color: cssVar("--s1"), pts: eq.filter(p => p.equity != null && isFinite(p.equity)).map(p => [p.t, p.equity]) };
    const sBal = { name: "Balance", color: cssVar("--s2"), pts: eq.filter(p => p.balance != null && isFinite(p.balance)).map(p => [p.t, p.balance]) };
    $("eqLegend").innerHTML = `<span><i style="background:${sEq.color}"></i>Equity</span><span><i style="background:${sBal.color}"></i>Balance</span>`;
    lineChart($("eqChart"), [sEq, sBal], { h: 260, tipFmt: v => money(v, false), label: "Account equity" });

    // drawdown on equity with deposits/withdrawals removed (same definition as the EA's account DD)
    const eqPts = eq.filter(p => p.equity != null && isFinite(p.equity));
    const nd = fillNetDep(eqPts);
    let peak = -Infinity;
    const dd = eqPts.map((p, i) => {
      const adj = p.equity - nd[i];
      const low = Math.min(p.adj_min ?? (p.eq_min ?? p.equity) - nd[i], adj);
      peak = Math.max(peak, adj);
      const base = peak + nd[i];
      return [p.t, base > 0 ? (low - peak) / base * 100 : 0];
    });
    lineChart($("ddChart"), [{ name: "Drawdown", color: cssVar("--neg"), pts: dd }], { h: 200, zero: true, area: true, yFmt: v => v.toFixed(v > -10 ? 1 : 0) + "%", tipFmt: v => v.toFixed(2) + "%", label: "Drawdown" });
  } else {
    $("eqTitle").textContent = "Account return (%)";
    $("eqSub").textContent = "Equity and balance % change over the selected range (balances hidden)";
    const sEq = { name: "Equity %", color: cssVar("--s1"), pts: eq.filter(p => p.eq_ret_pct != null && isFinite(p.eq_ret_pct)).map(p => [p.t, p.eq_ret_pct]) };
    const sBal = { name: "Balance %", color: cssVar("--s2"), pts: eq.filter(p => p.bal_ret_pct != null && isFinite(p.bal_ret_pct)).map(p => [p.t, p.bal_ret_pct]) };
    $("eqLegend").innerHTML = `<span><i style="background:${sEq.color}"></i>Equity %</span><span><i style="background:${sBal.color}"></i>Balance %</span>`;
    lineChart($("eqChart"), [sEq, sBal], { h: 260, zero: true, yFmt: v => v.toFixed(1) + "%", tipFmt: v => pct(v), label: "Account return %" });

    const dd = eq.filter(p => p.dd_pct != null && isFinite(p.dd_pct)).map(p => [p.t, p.dd_pct]);
    lineChart($("ddChart"), [{ name: "Drawdown", color: cssVar("--neg"), pts: dd }], { h: 200, zero: true, area: true, yFmt: v => v.toFixed(v > -10 ? 1 : 0) + "%", tipFmt: v => v.toFixed(2) + "%", label: "Drawdown" });
  }

  // daily P&L
  const byDay = new Map();
  (d.daily || []).forEach(r => {
    const val = hide ? r.net_pct : r.net;
    const x = byDay.get(r.day) || { val: 0, hasVal: false, n: 0, w: 0 };
    if (val != null) { x.val += val; x.hasVal = true; }
    x.n += r.n; x.w += r.wins;
    byDay.set(r.day, x);
  });
  const days = [...byDay.keys()].sort().slice(-Math.max(30, { "1d": 30, "7d": 30, "30d": 30, "90d": 90, "365d": 260, all: 400 }[S.range] || 30));
  $("dailySub").textContent = `Per broker day, all strategies · last ${days.length} trading day${days.length === 1 ? "" : "s"}${hide ? " (%)" : ""}`;
  barChart($("dailyChart"), days.filter(day => byDay.get(day).hasVal).map(day => {
    const x = byDay.get(day);
    const lbl = new Date(day + "T00:00:00").toLocaleDateString([], { month: "short", day: "numeric" });
    const vTxt = hide ? pct(x.val) : money(x.val);
    return { label: lbl, v: x.val, tip: `<div class="t">${lbl}</div><div class="r">Closed P&amp;L<b>${vTxt}</b></div><div class="r">Trades<b>${x.n}</b></div><div class="r">Win rate<b>${x.n ? Math.round(x.w / x.n * 100) : 0}%</b></div>` };
  }), { h: 200, yFmt: hide ? (v => v.toFixed(1) + "%") : compact, label: "Daily closed P&L" });
}
