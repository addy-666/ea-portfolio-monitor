"use strict";
// ------------------------------------------------------------------ tiny SVG chart kit
const NS = "http://www.w3.org/2000/svg";
function niceTicks(min, max, n = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => span / x <= n) || 10 * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v / step) * step);
  return out;
}
function timeTicks(t0, t1, n = 6) {
  const span = Math.max(1, t1 - t0), H = 3600e3, D = 24 * H;
  const steps = [H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D, 61 * D, 91 * D, 182 * D, 365 * D];
  const step = steps.find(s => span / s <= n) || 365 * D;
  const off = new Date().getTimezoneOffset() * 60e3;
  const out = []; let t = Math.ceil((t0 - off) / step) * step + off;
  for (; t <= t1; t += step) out.push(t);
  if (!out.length) out.push(t0);
  const fmt = step < D ? (x => new Date(x).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))
                       : (x => new Date(x).toLocaleDateString([], { month: "short", day: "numeric" }));
  return { ticks: out, fmt };
}
function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }

/** Line chart. series: [{name, color, pts:[[t(ms), v]]}] ; opts: {h, yFmt, tipFmt, zero, area} */
function lineChart(host, series, opts = {}) {
  host.innerHTML = "";
  const cleanSeries = (series || []).map(s => ({
    ...s,
    pts: (s.pts || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])),
  }));
  let t0 = Infinity, t1 = -Infinity, vmin = Infinity, vmax = -Infinity, count = 0;
  for (let si = 0; si < cleanSeries.length; si++) {
    const pts = cleanSeries[si].pts;
    for (let pi = 0; pi < pts.length; pi++) {
      const pt = pts[pi], tx = pt[0], vy = pt[1];
      if (tx < t0) t0 = tx;
      if (tx > t1) t1 = tx;
      if (vy < vmin) vmin = vy;
      if (vy > vmax) vmax = vy;
      count++;
    }
  }
  if (!count) { host.innerHTML = '<div class="empty">No data in this range yet</div>'; return; }
  if (!Number.isFinite(t1)) t1 = t0 + 1;
  const W = Math.max(280, host.clientWidth), H = opts.h || 240, m = { l: 58, r: 14, t: 10, b: 26 };
  if (opts.zero) { vmin = Math.min(0, vmin); vmax = Math.max(0, vmax); }
  const yt = niceTicks(vmin, vmax, 5), y0 = yt[0], y1 = yt[yt.length - 1];
  const X = t => m.l + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - m.l - m.r);
  const Y = v => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (H - m.t - m.b);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": opts.label || "chart" }, host);
  const fy = opts.yFmt || compact;
  yt.forEach(v => {
    el("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: v === 0 && opts.zero ? "var(--axis)" : "var(--grid)", "stroke-width": 1 }, svg);
    const tx = el("text", { x: m.l - 8, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--muted)", style: "font-variant-numeric:tabular-nums" }, svg); tx.textContent = fy(v);
  });
  const tt = timeTicks(t0, t1, Math.max(2, Math.floor((W - m.l) / 110)));
  tt.ticks.forEach(t => { const tx = el("text", { x: X(t), y: H - 6, "text-anchor": "middle", "font-size": 11, fill: "var(--muted)" }, svg); tx.textContent = tt.fmt(t); });
  cleanSeries.forEach(s => {
    if (!s.pts.length) return;
    if (s.pts.length === 1) {
      el("circle", { cx: X(s.pts[0][0]).toFixed(1), cy: Y(s.pts[0][1]).toFixed(1), r: 4, fill: s.color, stroke: "var(--surface)", "stroke-width": 1.5, opacity: s.dim ? 0.25 : 1 }, svg);
      return;
    }
    const d = s.pts.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1)).join("");
    if (opts.area) el("path", { d: d + `L${X(s.pts[s.pts.length - 1][0])},${Y(Math.max(y0, Math.min(0, y1)))}L${X(s.pts[0][0])},${Y(Math.max(y0, Math.min(0, y1)))}Z`, fill: s.color, opacity: 0.14 }, svg);
    el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.w || 2, "stroke-linejoin": "round", "stroke-linecap": "round", opacity: s.dim ? 0.25 : 1 }, svg);
  });
  const tip = document.createElement("div"); tip.className = "tip"; host.appendChild(tip);
  const cross = el("line", { y1: m.t, y2: H - m.b, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" }, svg);
  const dots = cleanSeries.map(s => el("circle", { r: 4.5, fill: s.color, stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" }, svg));
  const hit = el("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" }, svg);
  const near = (pts, t) => { let lo = 0, hi = pts.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] < t) lo = mid; else hi = mid; } return Math.abs(pts[lo][0] - t) <= Math.abs(pts[hi][0] - t) ? pts[lo] : pts[hi]; };
  const move = ev => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * (W / r.width);
    const t = t0 + (px - m.l) / (W - m.l - m.r) * (t1 - t0);
    let rows = "", tx = null;
    cleanSeries.forEach((s, i) => {
      if (!s.pts.length) { dots[i].setAttribute("visibility", "hidden"); return; }
      const p = near(s.pts, t); tx = tx ?? p[0];
      dots[i].setAttribute("cx", X(p[0])); dots[i].setAttribute("cy", Y(p[1])); dots[i].setAttribute("visibility", "visible");
      rows += `<div class="r"><span class="dot" style="background:${s.color}"></span>${esc(s.name)}<b>${(opts.tipFmt || fy)(p[1])}</b></div>`;
    });
    if (tx === null) return;
    cross.setAttribute("x1", X(tx)); cross.setAttribute("x2", X(tx)); cross.setAttribute("visibility", "visible");
    tip.innerHTML = `<div class="t">${new Date(tx).toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</div>` + rows;
    tip.style.display = "block";
    const sx = X(tx) * (r.width / W), w = tip.offsetWidth;
    tip.style.left = (sx + 14 + w > r.width ? sx - w - 14 : sx + 14) + "px"; tip.style.top = "8px";
  };
  const leave = () => { tip.style.display = "none"; cross.setAttribute("visibility", "hidden"); dots.forEach(d => d.setAttribute("visibility", "hidden")); };
  hit.addEventListener("pointermove", move); hit.addEventListener("pointerleave", leave);
}
