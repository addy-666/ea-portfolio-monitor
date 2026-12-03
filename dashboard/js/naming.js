"use strict";
// ------------------------------------------------------------------ name a strategy (Master Admin)
// When several EAs trade the same symbol the monitor cannot tell which magic number belongs to which EA.
// The admin picks the EA here; the name is stored server-side (strategy_names), shown on the dashboard
// at once (past trades and share links included) and sent to monitor EA v1.13+ with its next upload.

let nameCtx = null;
const LINK_TXT = { symbol: "by symbol", comment: "from the order comment", magic: "from a neighbouring magic number" };

function openNameModal(magic) {
  const d = S.data;
  if (!d?.live || d.auth?.role !== "admin") return;
  const L = d.live.payload || {};
  const s = (L.strategies || []).find(x => Number(x.magic) === Number(magic));
  if (!s || Number(s.magic) <= 0) return;
  nameCtx = { login: d.login, magic: Number(s.magic) };

  const syms = String(s.symbols || "").split(",").map(x => x.trim()).filter(Boolean);
  // every EA on a chart, the ones on this strategy's symbol(s) first
  const byName = new Map();
  (L.attached || []).forEach(a => {
    const n = String(a.name || "").trim();
    if (!n) return;
    const e = byName.get(n) || { n, charts: [], same: false };
    e.charts.push(`${a.symbol} ${a.tf}`);
    e.same = e.same || syms.includes(a.symbol);
    byName.set(n, e);
  });
  const list = [...byName.values()].sort((a, b) => (b.same - a.same) || a.n.localeCompare(b.n));
  // other magic numbers already using each name (one EA often trades several magics)
  const used = new Map();
  (L.strategies || []).forEach(x => {
    if (Number(x.magic) === nameCtx.magic || unidentified(x) || !x.name) return;
    used.set(x.name, [...(used.get(x.name) || []), "#" + x.magic]);
  });

  const unk = unidentified(s);
  const curName = unk ? "" : (s.name || "");
  const statusTxt = STATUS[s.status]?.t || s.status || "-";
  let how;
  if (unk) how = `The monitor sees several EAs on ${esc(s.symbols || "this symbol")} and could not tell which one uses this magic number.`;
  else if (s.link === "dash") how = `Currently named here in the dashboard: <b>${esc(curName)}</b>.`;
  else if (s.link === "config") how = `Currently named by the monitor's <i>Name overrides</i> input: <b>${esc(curName)}</b>. A name saved here takes priority.`;
  else if (LINK_TXT[s.link]) how = `Currently detected automatically ${LINK_TXT[s.link]}: <b>${esc(curName)}</b>.`;
  else how = `Current name: <b>${esc(curName || "-")}</b>.`;

  $("nameTitle").textContent = `Name strategy #${s.magic}`;
  $("nameInfo").innerHTML =
    `<div>${[`Magic #${s.magic}`, esc(s.symbols || ""), `${s.pos ?? 0} open position${s.pos === 1 ? "" : "s"}`,
             `${s.trades ?? 0} closed trades`, `status ${esc(statusTxt)}`].filter(Boolean).join(" · ")}</div><div>${how}</div>`;
  $("nameOpts").innerHTML = list.length
    ? list.map(e => `<label class="name-opt">
        <input type="radio" name="nmPick" value="${esc(e.n)}" ${e.n === curName ? "checked" : ""}>
        <span class="name-txt"><b>${esc(e.n)}</b><span class="muted small">${esc(e.charts.join(", "))}${e.same ? " · same symbol" : ""}${used.has(e.n) ? " · also " + esc(used.get(e.n).join(", ")) : ""}</span></span>
      </label>`).join("")
    : '<div class="muted small">No EAs were found on the terminal\'s charts. Type a name below.</div>';
  const inList = list.some(e => e.n === curName);
  $("nameCustom").value = curName && !inList ? curName : "";
  $("nameCustomPick").checked = Boolean(curName && !inList);
  $("nameReset").classList.toggle("hide", s.link !== "dash");
  $("nameHint").innerHTML = "Shows on the dashboard right away (past trades and share links too) and reaches Telegram and the monitor's chart panel " +
    "with its next upload (monitor v1.13 or newer). Pick the EA from the list so the strategy shows as <b>Running</b> while that EA is on a chart; " +
    "a name that matches no chart shows it as <b>Orphan</b> (open positions) or <b>Stopped</b>.";
  showNameErr("");
  $("nameModal").classList.remove("hide");
  const first = $("nameOpts").querySelector("input:checked") || $("nameOpts").querySelector("input") || $("nameCustom");
  if (first) first.focus();
}
function closeNameModal() { $("nameModal").classList.add("hide"); nameCtx = null; }
function showNameErr(msg) { $("nameErr").textContent = msg || ""; $("nameErr").classList.toggle("hide", !msg); }

async function saveStrategyName(name) {
  if (!nameCtx) return;
  const { login, magic } = nameCtx;
  const btns = [$("nameSave"), $("nameReset")];
  btns.forEach(b => b.disabled = true);
  showNameErr("");
  try {
    await adminApi("POST", { action: "set_strategy_name", login: Number(login), magic, name });
    closeNameModal();
    S.flash = name ? `Saved: magic #${magic} is now "${name}". The monitor EA picks it up with its next upload.`
                   : `Magic #${magic} is back on automatic detection.`;
    load(true);
  } catch (e) { showNameErr(e.message); }
  finally { btns.forEach(b => b.disabled = false); }
}

$("nameSave").onclick = () => {
  const pick = document.querySelector('input[name="nmPick"]:checked');
  const name = !pick ? "" : (pick.value === "__custom" ? $("nameCustom").value.trim() : pick.value);
  if (!name) { showNameErr("Choose an EA from the list or type a name."); return; }
  saveStrategyName(name);
};
$("nameReset").onclick = () => saveStrategyName("");
$("nameClose").onclick = closeNameModal;
$("nameModal").addEventListener("click", e => { if (e.target === $("nameModal")) closeNameModal(); });
$("nameCustom").addEventListener("input", () => { $("nameCustomPick").checked = true; });
$("nameCustom").addEventListener("keydown", e => { if (e.key === "Enter") $("nameSave").click(); });
