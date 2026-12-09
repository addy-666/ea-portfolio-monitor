"use strict";
// ------------------------------------------------------------------ Precision SVG Signed Bar Chart
/** Bar chart with signed values. bars: [{label, v, tip, color?}] */
function barChart(host, bars, opts = {}) {
  if (!host) return;
  host.innerHTML = "";
  const validBars = (bars || []).filter(b => b && Number.isFinite(b.v));
  if (!validBars.length) { host.innerHTML = `<div class="empty">${opts.empty || "No closed trades in this range yet"}</div>`; return; }

  const W = Math.max(280, host.clientWidth || 520), H = opts.h || 220, m = { l: 58, r: 12, t: 12, b: 28 };
  let vmin = 0, vmax = 0;
  for (let i = 0; i < validBars.length; i++) {
    const v = validBars[i].v;
    if (v < vmin) vmin = v;
    if (v > vmax) vmax = v;
  }
  const yt = niceTicks(vmin, vmax, 5), y0 = yt[0], y1 = yt[yt.length - 1];
  const Y = v => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (H - m.t - m.b);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": opts.label || "bar chart" }, host);
  const fy = opts.yFmt || compact;

  yt.forEach(v => {
    el("line", {
      x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v),
      stroke: v === 0 ? "var(--axis)" : "var(--grid)",
      "stroke-width": v === 0 ? 1.2 : 1,
      "stroke-dasharray": v === 0 ? "none" : "3 3",
    }, svg);
    const tx = el("text", {
      x: m.l - 8, y: Y(v) + 4, "text-anchor": "end", "font-size": 11,
      fill: "var(--muted)", style: "font-family:var(--font-mono);font-variant-numeric:tabular-nums",
    }, svg);
    tx.textContent = fy(v);
  });

  const slot = (W - m.l - m.r) / validBars.length;
  const maxBw = opts.maxBarWidth || 36;
  const bw = Math.max(3, Math.min(maxBw, slot * 0.72));
  const tip = document.createElement("div");
  tip.className = "tip";
  host.appendChild(tip);

  const every = opts.alwaysLabels ? 1 : Math.ceil(validBars.length / Math.max(2, Math.floor((W - m.l) / 72)));
  validBars.forEach((b, i) => {
    const x = m.l + i * slot + (slot - bw) / 2;
    const ya = Y(Math.max(0, b.v)), yb = Y(Math.min(0, b.v));
    const h = Math.max(2, yb - ya), r = Math.min(5, bw / 2, h);
    const up = b.v >= 0;
    const d = up
      ? `M${x},${yb}V${ya + r}Q${x},${ya} ${x + r},${ya}H${x + bw - r}Q${x + bw},${ya} ${x + bw},${ya + r}V${yb}Z`
      : `M${x},${ya}V${yb - r}Q${x},${yb} ${x + r},${yb}H${x + bw - r}Q${x + bw},${yb} ${x + bw},${yb - r}V${ya}Z`;

    const bar = el("path", { d, fill: b.color || (up ? "var(--pos)" : "var(--neg)"), opacity: "0.88" }, svg);
    if (i % every === 0) {
      const tx = el("text", { x: x + bw / 2, y: H - 7, "text-anchor": "middle", "font-size": 11, fill: "var(--muted)" }, svg);
      tx.textContent = b.label;
    }

    const hit = el("rect", { x: m.l + i * slot, y: m.t, width: slot, height: H - m.t - m.b, fill: "transparent" }, svg);
    const show = () => {
      bar.setAttribute("opacity", "1");
      tip.innerHTML = b.tip;
      tip.style.display = "block";
      const rect = svg.getBoundingClientRect(), sx = (x + bw / 2) * (rect.width / W), w = tip.offsetWidth;
      tip.style.left = Math.max(4, sx + 12 + w > rect.width ? sx - w - 12 : sx + 12) + "px";
      tip.style.top = "8px";
    };
    const hide = () => { bar.setAttribute("opacity", "0.88"); tip.style.display = "none"; };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
  });
}
