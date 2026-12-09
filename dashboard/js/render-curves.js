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

  const allSeries = mags.sort((a, b) => a - b).map(m => {
    const p = by.get(m), b0 = hide ? 0 : p[0][1];
    return { magic: m, name: names.get(m) || "Magic " + m, color: colorOf(m), pts: p.map(x => [x[0], x[1] - b0]) };
  });

  const visibleSeries = S.sel != null ? allSeries : allSeries.filter(s => !S.hiddenCurves.has(s.magic));
  const anyHidden = S.sel == null && allSeries.some(s => S.hiddenCurves.has(s.magic));

  $("curveTitle").textContent = S.sel != null ? `Strategy P&L curve · ${names.get(S.sel) || S.sel}` : "Strategy P&L curves";
  $("curveSub").innerHTML = (hide ? "Change in closed + floating P&amp;L (% of balance) since start of range" : "Change in closed + floating P&amp;L since the start of the range")
    + (S.sel != null ? ' · <a href="#" id="clearSel">show all strategies</a>' : " · click legend to toggle");

  const resetBtn = $("curveResetBtn");
  if (resetBtn) {
    resetBtn.classList.toggle("hide", !anyHidden);
    resetBtn.onclick = () => { S.hiddenCurves.clear(); renderCurves(hide); };
  }

  const leg = $("curveLegend");
  if (allSeries.length > 1 || (allSeries.length === 1 && S.sel == null)) {
    leg.innerHTML = allSeries.map(s => {
      const muted = S.sel == null && S.hiddenCurves.has(s.magic);
      return `<button type="button" class="legend-pill${muted ? " muted-curve" : ""}" data-curve-m="${s.magic}" aria-pressed="${!muted}" title="Click to toggle · Shift+click to solo">` +
        `<i style="background:${s.color}"></i>${esc(s.name)}</button>`;
    }).join("");
    leg.onclick = e => {
      const btn = e.target.closest("button[data-curve-m]");
      if (!btn || S.sel != null) return;
      const m = Number(btn.dataset.curveM);
      if (e.shiftKey) {
        // Solo mode: hide everything else unless already soloed
        const others = allSeries.map(x => x.magic).filter(x => x !== m);
        const alreadySolo = others.every(x => S.hiddenCurves.has(x)) && !S.hiddenCurves.has(m);
        S.hiddenCurves = alreadySolo ? new Set() : new Set(others);
      } else {
        if (S.hiddenCurves.has(m)) S.hiddenCurves.delete(m);
        else S.hiddenCurves.add(m);
      }
      renderCurves(hide);
    };
  } else {
    leg.innerHTML = "";
  }

  lineChart($("curveChart"), visibleSeries, {
    h: 270,
    zero: true,
    gradient: visibleSeries.length === 1,
    yFmt: hide ? (v => v.toFixed(1) + "%") : compact,
    tipFmt: hide ? (v => pct(v)) : (v => money(v)),
    label: "Strategy P&L curves",
  });
  const cs = $("clearSel");
  if (cs) cs.onclick = e => { e.preventDefault(); S.sel = null; render(); };
}
