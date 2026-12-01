"use strict";
/** Bar chart with signed values. bars: [{label, v, tip}] */
function barChart(host, bars, opts = {}) {
  host.innerHTML = "";
  const validBars = (bars || []).filter(b => b && Number.isFinite(b.v));
  if (!validBars.length) { host.innerHTML = '<div class="empty">No closed trades in this range yet</div>'; return; }
  const W = Math.max(280, host.clientWidth), H = opts.h || 220, m = { l: 58, r: 10, t: 10, b: 26 };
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
    el("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? "var(--axis)" : "var(--grid)", "stroke-width": 1 }, svg);
    const tx = el("text", { x: m.l - 8, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--muted)" }, svg); tx.textContent = fy(v);
  });
  const slot = (W - m.l - m.r) / validBars.length, bw = Math.max(2, Math.min(28, slot - 2));
  const tip = document.createElement("div"); tip.className = "tip"; host.appendChild(tip);
  const every = Math.ceil(validBars.length / Math.max(2, Math.floor((W - m.l) / 70)));
  validBars.forEach((b, i) => {
    const x = m.l + i * slot + (slot - bw) / 2, ya = Y(Math.max(0, b.v)), yb = Y(Math.min(0, b.v)), h = Math.max(1, yb - ya), r = Math.min(4, bw / 2, h);
    const up = b.v >= 0;
    const d = up ? `M${x},${yb}V${ya + r}Q${x},${ya} ${x + r},${ya}H${x + bw - r}Q${x + bw},${ya} ${x + bw},${ya + r}V${yb}Z`
                 : `M${x},${ya}V${yb - r}Q${x},${yb} ${x + r},${yb}H${x + bw - r}Q${x + bw},${yb} ${x + bw},${yb - r}V${ya}Z`;
    el("path", { d, fill: up ? "var(--pos)" : "var(--neg)" }, svg);
    if (i % every === 0) { const tx = el("text", { x: x + bw / 2, y: H - 6, "text-anchor": "middle", "font-size": 11, fill: "var(--muted)" }, svg); tx.textContent = b.label; }
    const hit = el("rect", { x: m.l + i * slot, y: m.t, width: slot, height: H - m.t - m.b, fill: "transparent" }, svg);
    hit.addEventListener("pointermove", ev => {
      tip.innerHTML = b.tip; tip.style.display = "block";
      const r = svg.getBoundingClientRect(), sx = (x + bw / 2) * (r.width / W), w = tip.offsetWidth;
      tip.style.left = (sx + 12 + w > r.width ? sx - w - 12 : sx + 12) + "px"; tip.style.top = "8px";
    });
    hit.addEventListener("pointerleave", () => tip.style.display = "none");
  });
}
