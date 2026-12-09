"use strict";
// ------------------------------------------------------------------ Analytics: Net by Weekday, Weekly, Net by Strategy
const RANGE_DAYS = { "1d": 1, "7d": 7, "30d": 30, "90d": 90, "365d": 365, all: 3650 };
const DOW_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun

function weekStartIso(dayStr) {
  const dtUtc = new Date(dayStr + "T00:00:00Z");
  const dow = (dtUtc.getUTCDay() + 6) % 7; // Mon = 0 .. Sun = 6
  dtUtc.setUTCDate(dtUtc.getUTCDate() - dow);
  return dtUtc.toISOString().slice(0, 10);
}

/** Shared diverging center-zero horizontal bars renderer. */
function renderDivergingBars(host, items, { hide, emptyMsg = "No data", onRowClick = null }) {
  if (!host) return;
  if (!items.length) {
    host.innerHTML = `<div class="empty">${esc(emptyMsg)}</div>`;
    return;
  }
  const fmtVal = v => hide ? pct(v) : money(v);
  const maxAbs = Math.max(0.0001, ...items.map(x => Math.abs(x.val || 0)));

  host.innerHTML = items.map(it => {
    const v = Number(it.val) || 0;
    const wHalf = Math.abs(v) < 1e-6 ? 0 : Math.max(3, Math.round((Math.abs(v) / maxAbs) * 50));
    const isPos = v >= 0;
    const leftPct = isPos ? 50 : 50 - wHalf;
    const dotHtml = it.color ? `<span class="dot" style="background:${it.color}"></span>` : "";
    const clickAttrs = onRowClick && it.magic != null ? ` data-div-magic="${it.magic}" tabindex="0" role="button"` : "";
    const rowCls = "div-row" + (onRowClick && it.magic != null ? " clickable" : "");

    return `<div class="${rowCls}"${clickAttrs} title="${esc(it.tip || "")}">
      <div class="div-lbl">
        <div class="div-name">${dotHtml}<span>${esc(it.label)}</span></div>
        ${it.meta ? `<div class="div-meta">${esc(it.meta)}</div>` : ""}
      </div>
      <div class="div-track">
        <div class="div-rail"></div>
        <div class="div-axis"></div>
        ${wHalf ? `<div class="div-fill ${isPos ? "pos" : "neg"}" style="left:${leftPct}%;width:${wHalf}%"></div>` : ""}
      </div>
      <div class="div-val ${it.muted ? "muted" : cls(v)}">${it.muted ? "-" : fmtVal(v)}</div>
    </div>`;
  }).join("");

  if (onRowClick) {
    host.onclick = e => {
      const row = e.target.closest("[data-div-magic]");
      if (row) onRowClick(Number(row.dataset.divMagic));
    };
    host.onkeydown = e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest("[data-div-magic]");
      if (row) { e.preventDefault(); onRowClick(Number(row.dataset.divMagic)); }
    };
  }
}

function renderAnalytics(d, hide) {
  const L = d.live?.payload || {};
  const strats = L.strategies || [];

  const selEl = $("anStratSel");
  if (selEl) {
    const curVal = S.sel != null ? String(S.sel) : "all";
    selEl.innerHTML = `<option value="all">All strategies</option>` +
      strats.slice().sort((a, b) => (a.magic || 0) - (b.magic || 0)).map(s =>
        `<option value="${s.magic}">${esc(stratLabel(s.name, s.magic))} (#${s.magic})</option>`
      ).join("");
    selEl.value = curVal;
  }

  document.querySelectorAll("#anWindow button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.win === S.anWin)));
  document.querySelectorAll("#dowMetric button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.m === S.dowMetric)));

  const fmtVal = v => hide ? pct(v) : money(v);
  const fmtAxis = hide ? (v => v.toFixed(1) + "%") : compact;

  const rawDaily = d.daily || [];
  let dailyRows = rawDaily.filter(r => S.sel == null || Number(r.magic) === S.sel);

  let windowNote = "All loaded broker days";
  if (S.anWin === "range") {
    const daysBack = RANGE_DAYS[S.range] || 7;
    const cutoff = new Date(Date.now() - daysBack * 86400_000).toISOString().slice(0, 10);
    dailyRows = dailyRows.filter(r => r.day >= cutoff);
    windowNote = S.range === "all" ? "All time" : `Selected ${S.range.toUpperCase()} range`;
  }

  const dayAgg = new Map();
  dailyRows.forEach(r => {
    const val = hide ? r.net_pct : r.net;
    if (val == null || !isFinite(val)) return;
    const cur = dayAgg.get(r.day) || { day: r.day, net: 0, n: 0, wins: 0 };
    cur.net += val;
    cur.n += Number(r.n) || 0;
    cur.wins += Number(r.wins) || 0;
    dayAgg.set(r.day, cur);
  });
  const days = [...dayAgg.values()].sort((a, b) => a.day.localeCompare(b.day));

  // ------------------------------------------------------------------ 1. Net by Weekday (Diverging Center-Axis Bars)
  const dowBuckets = new Map(DOW_ORDER.map(i => [i, { idx: i, name: DOW_NAMES[i], days: 0, greenDays: 0, net: 0, n: 0, wins: 0 }]));
  days.forEach(x => {
    const wd = new Date(x.day + "T00:00:00Z").getUTCDay();
    const b = dowBuckets.get(wd);
    b.days += 1;
    if (x.net > 0) b.greenDays += 1;
    b.net += x.net;
    b.n += x.n;
    b.wins += x.wins;
  });

  const activeDows = DOW_ORDER.map(i => dowBuckets.get(i)).filter(b => (b.idx >= 1 && b.idx <= 5) || b.days > 0);
  const tradedDows = activeDows.filter(b => b.days > 0);
  const metricVal = b => b.days > 0 ? (S.dowMetric === "avg" ? b.net / b.days : b.net) : 0;

  $("dowSub").textContent = `${windowNote}${S.sel != null ? " · selected strategy" : ""} · ${days.length} active trading day${days.length === 1 ? "" : "s"}${hide ? " (%)" : ""}`;

  if (!tradedDows.length) {
    $("dowKpis").innerHTML = "";
    $("dowDiverging").innerHTML = `<div class="empty">No closed trades in ${esc(windowNote.toLowerCase())}. Try switching to "All loaded (120d+)".</div>`;
  } else {
    const bestDow = tradedDows.reduce((a, b) => metricVal(b) > metricVal(a) ? b : a, tradedDows[0]);
    const worstDow = tradedDows.reduce((a, b) => metricVal(b) < metricVal(a) ? b : a, tradedDows[0]);
    const busyDow = tradedDows.reduce((a, b) => b.n > a.n ? b : a, tradedDows[0]);
    const greenAll = days.filter(x => x.net > 0).length;

    $("dowKpis").innerHTML = [
      `<div class="mini-kpi"><div class="l">Best Weekday</div><div class="v pos">${bestDow.name} (${fmtVal(metricVal(bestDow))})</div><div class="s">${bestDow.days} day${bestDow.days === 1 ? "" : "s"}</div></div>`,
      `<div class="mini-kpi"><div class="l">Worst Weekday</div><div class="v ${cls(metricVal(worstDow))}">${worstDow.name} (${fmtVal(metricVal(worstDow))})</div><div class="s">${worstDow.days} day${worstDow.days === 1 ? "" : "s"}</div></div>`,
      `<div class="mini-kpi"><div class="l">Most Active</div><div class="v">${busyDow.name}</div><div class="s">${busyDow.n} trades</div></div>`,
      `<div class="mini-kpi"><div class="l">Green Days</div><div class="v">${days.length ? Math.round(greenAll / days.length * 100) : 0}%</div><div class="s">${greenAll} / ${days.length} days</div></div>`,
    ].join("");

    renderDivergingBars($("dowDiverging"), activeDows.map(b => {
      const v = metricVal(b);
      const avg = b.days ? b.net / b.days : 0;
      const wr = b.n ? Math.round(b.wins / b.n * 100) : 0;
      return {
        label: b.name,
        meta: b.days ? `${b.days}d · ${wr}% win · ${b.greenDays}/${b.days} green` : "no trades",
        val: v,
        muted: !b.days,
        tip: b.days
          ? `${b.name}: ${b.days} trading days · ${b.n} trades (${wr}% win) · ${b.greenDays}/${b.days} green · Total ${fmtVal(b.net)} · Avg/day ${fmtVal(avg)}`
          : `${b.name}: no closed trades`,
      };
    }), { hide });
  }

  // ------------------------------------------------------------------ 2. Weekly Performance
  const wkMap = new Map();
  days.forEach(x => {
    const ws = weekStartIso(x.day);
    const w = wkMap.get(ws) || { week: ws, net: 0, n: 0, wins: 0, activeDays: 0, greenDays: 0 };
    w.net += x.net;
    w.n += x.n;
    w.wins += x.wins;
    w.activeDays += 1;
    if (x.net > 0) w.greenDays += 1;
    wkMap.set(ws, w);
  });
  const weeks = [...wkMap.values()].sort((a, b) => a.week.localeCompare(b.week));

  $("wkSub").textContent = `${windowNote}${S.sel != null ? " · selected strategy" : ""} · ${weeks.length} week${weeks.length === 1 ? "" : "s"}${hide ? " (%)" : ""}`;

  if (!weeks.length) {
    $("wkKpis").innerHTML = "";
    $("wkChart").innerHTML = `<div class="empty">No weekly data in ${esc(windowNote.toLowerCase())}.</div>`;
    $("wkTbl").innerHTML = "";
  } else {
    const greenWks = weeks.filter(w => w.net > 0).length;
    const bestWk = weeks.reduce((a, b) => b.net > a.net ? b : a, weeks[0]);
    const worstWk = weeks.reduce((a, b) => b.net < a.net ? b : a, weeks[0]);
    const avgWk = weeks.reduce((a, w) => a + w.net, 0) / weeks.length;

    $("wkKpis").innerHTML = [
      `<div class="mini-kpi"><div class="l">Green Weeks</div><div class="v">${Math.round(greenWks / weeks.length * 100)}%</div><div class="s">${greenWks} / ${weeks.length} weeks</div></div>`,
      `<div class="mini-kpi"><div class="l">Avg Week</div><div class="v ${cls(avgWk)}">${fmtVal(avgWk)}</div><div class="s">Per active week</div></div>`,
      `<div class="mini-kpi"><div class="l">Best Week</div><div class="v pos">${fmtVal(bestWk.net)}</div><div class="s">Wk ${fmtUtcDay(bestWk.week)}</div></div>`,
      `<div class="mini-kpi"><div class="l">Worst Week</div><div class="v ${cls(worstWk.net)}">${fmtVal(worstWk.net)}</div><div class="s">Wk ${fmtUtcDay(worstWk.week)}</div></div>`,
    ].join("");

    const chartWks = weeks.slice(-26);
    barChart($("wkChart"), chartWks.map(w => {
      const lbl = fmtUtcDay(w.week);
      const wr = w.n ? Math.round(w.wins / w.n * 100) : 0;
      return {
        label: lbl,
        v: w.net,
        tip: `<div class="t">Week of ${lbl}</div>` +
             `<div class="r">Closed P&amp;L<b>${fmtVal(w.net)}</b></div>` +
             `<div class="r">Trades<b>${w.n} (${wr}% win)</b></div>` +
             `<div class="r">Green days<b>${w.greenDays}/${w.activeDays}</b></div>`,
      };
    }), { h: 205, yFmt: fmtAxis, maxBarWidth: 32, label: "Weekly closed P&L" });

    $("wkTbl").innerHTML = `<table><thead><tr><th class="l nosort">Week of</th><th class="nosort">Days</th><th class="nosort">Trades</th><th class="nosort">Win %</th><th class="nosort">Closed P&amp;L</th></tr></thead><tbody>` +
      weeks.slice().reverse().map(w => {
        const wr = w.n ? (w.wins / w.n * 100).toFixed(0) + "%" : "-";
        return `<tr><td class="l"><b>${fmtUtcDay(w.week)}</b></td><td>${w.activeDays}</td><td>${w.n}</td><td>${wr}</td><td class="${cls(w.net)}">${fmtVal(w.net)}</td></tr>`;
      }).join("") + "</tbody></table>";
  }

  // ------------------------------------------------------------------ 3. Net by Strategy (Diverging Center-Axis Bars)
  const ps = (d.period_stats || []).slice();
  const contribHost = $("contribChart");
  if (!ps.length) {
    $("contribSub").textContent = "No closed trades in selected range";
    contribHost.innerHTML = '<div class="empty">No strategy attribution data in this range</div>';
    return;
  }

  const items = ps.map(p => {
    const magic = Number(p.magic);
    const name = stratLabel(p.strategy, magic);
    const val = hide ? (p.net_pct ?? 0) : (p.net ?? 0);
    const n = p.n ?? 0;
    const pf = p.pf != null ? p.pf : (p.gross_loss > 0 ? p.gross_win / p.gross_loss : (p.gross_win > 0 ? 999 : 0));
    const pfTxt = pf >= 999 ? "∞" : Number(pf || 0).toFixed(2);
    return {
      magic,
      label: name,
      meta: `${n} tr · PF ${pfTxt}`,
      color: colorOf(magic),
      val,
      tip: `${name} (#${magic}) · ${n} trades · PF ${pfTxt} · Net ${fmtVal(val)} — click to inspect`,
    };
  }).sort((a, b) => b.val - a.val);

  $("contribSub").textContent = `Closed P&L by strategy (${S.range.toUpperCase()}) · ${items.length} active · click to inspect`;
  renderDivergingBars(contribHost, items, {
    hide,
    emptyMsg: "No strategy attribution data in this range",
    onRowClick: m => openInspector(m),
  });
}
