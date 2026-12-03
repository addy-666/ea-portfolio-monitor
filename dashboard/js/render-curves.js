"use strict";
function renderCurves(hide) {
  const d = S.data, L = d.live.payload, by = new Map();
  (d.strategy_curve || []).forEach(r => {
    const val = hide ? r.eq_pct : r.eq;
    if (val == null || !isFinite(val)) return;
    const m = Number(r.magic);
    if (!by.has(m)) by.set(m, []);
    by.get(m).push([new Date(r.ts).getTime(), val, r.eq_min]);
  });
  const names = new Map((L.strategies || []).map(s => [Number(s.magic), stratLabel(s.name, s.magic)]));
  const multi = [...by.keys()].filter(m => by.get(m).length > 1);
  let mags;
  if (S.sel != null) mags = by.has(S.sel) ? [S.sel] : [];
  else mags = multi.length ? multi : [...by.keys()];

  const series = mags.sort((a, b) => a - b).map(m => {
    const p = by.get(m), b0 = hide ? 0 : p[0][1];
    return { name: names.get(m) || "Magic " + m, color: colorOf(m), pts: p.map(x => [x[0], x[1] - b0]) };
  });
  $("curveTitle").textContent = S.sel != null ? `Strategy P&L curve · ${names.get(S.sel) || S.sel}` : "Strategy P&L curves";
  $("curveSub").innerHTML = (hide ? "Change in closed + floating P&amp;L (% of balance) since start of range" : "Change in closed + floating P&amp;L since the start of the range")
    + (S.sel != null ? ' · <a href="#" id="clearSel">show all strategies</a>' : "");
  $("curveLegend").innerHTML = (series.length > 1 || (series.length === 1 && S.sel == null)) ? series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("") : "";
  lineChart($("curveChart"), series, {
    h: 260,
    zero: true,
    yFmt: hide ? (v => v.toFixed(1) + "%") : compact,
    tipFmt: hide ? (v => pct(v)) : (v => money(v)),
    label: "Strategy P&L curves",
  });
  const cs = $("clearSel"); if (cs) cs.onclick = e => { e.preventDefault(); S.sel = null; render(); };
}
