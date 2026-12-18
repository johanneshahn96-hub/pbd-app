"use strict";
// PbD-Web-App: Signale, Journal, Import, Push. Anmeldung mit Benutzer/Passwort, Sitzungstoken im Header x-pbd-key.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS = { key: "pbd_key", state: "pbd_state", user: "pbd_user" };
const API = "https://yeksfznkywqxqvhirenw.supabase.co/functions/v1/pbd-api"; // Supabase Edge Function
let KEY = localStorage.getItem(LS.key) || "";
let DATA = JSON.parse(localStorage.getItem(LS.state) || "null");
const WIN_DAYS = { future: 3, stock: 15 }; // Zeitfenster Signal -> Trade-Eröffnung für die Zuordnung

// ---------- Hilfen
const nf = (v, d = 2) => v == null || v === "" || isNaN(v) ? "–" :
  Number(v).toLocaleString("de-DE", { maximumFractionDigits: d });
const dt = (iso) => iso ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "–";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dirSign = (d) => (d === "short" ? -1 : 1);
function parseNum(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  let s = String(v).trim().replace(/\s|€| /g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}
function parseDate(v) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString();
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 864e5)).toISOString(); // Excel-Seriennummer
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return new Date(y, m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).toISOString();
  }
  m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).toISOString();
  const d = new Date(s);
  return isNaN(d) ? null : d.toISOString();
}
const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);

async function api(path, opts = {}) {
  const r = await fetch(`${API}/${path}`, { ...opts, headers: { "content-type": "application/json", "x-pbd-key": KEY, ...(opts.headers || {}) } });
  if (r.status === 401) { setKey(""); showLogin("Bitte anmelden."); throw new Error("401"); }
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

// ---------- Laden / Anmelden
let SETUP = false;
function setKey(k) { KEY = k; if (k) localStorage.setItem(LS.key, k); else localStorage.removeItem(LS.key); }
function setSetupMode(on) {
  SETUP = on;
  $("#loginTitle").textContent = on ? "Konto einrichten" : "Anmelden";
  $("#loginHint").hidden = !on; $("#pw2Input").hidden = !on; $("#codeInput").hidden = !on;
  $("#pwInput").autocomplete = on ? "new-password" : "current-password";
  $("#loginBtn").textContent = on ? "Konto anlegen" : "Anmelden";
}
async function showLogin(msg = "") {
  $("#login").hidden = false; $$(".tab").forEach((t) => (t.hidden = true)); $("#loginErr").textContent = msg;
  try {
    const r = await fetch(`${API}/account`);
    if (r.ok) setSetupMode(!(await r.json()).has_user);
  } catch { /* offline */ }
}
async function postJson(path, body, key = "") {
  const r = await fetch(`${API}/${path}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-pbd-key": key } : {}) }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Fehler ${r.status}`);
  return j;
}
$("#loginForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const username = $("#userInput").value.trim(), password = $("#pwInput").value;
  $("#loginErr").textContent = "";
  try {
    if (!username || !password) throw new Error("Benutzername und Passwort eingeben.");
    let r;
    if (SETUP) {
      if (password !== $("#pw2Input").value) throw new Error("Passwörter stimmen nicht überein.");
      r = await postJson("setup", { username, password, code: $("#codeInput").value.trim() });
    } else r = await postJson("login", { username, password });
    setKey(r.token); localStorage.setItem(LS.user, r.username);
    $("#pwInput").value = $("#pw2Input").value = $("#codeInput").value = "";
    await load();
  } catch (e) { $("#loginErr").textContent = e.message; }
};
async function load() {
  // Umstieg vom alten Zugangscode: Code als Einrichtungscode vorbelegen, dann Benutzer/Passwort festlegen
  if (KEY && !localStorage.getItem(LS.user)) { $("#codeInput").value = KEY; setKey(""); }
  if (!KEY) return showLogin();
  $("#scanInfo").textContent = "lädt …";
  try {
    DATA = await api("state");
    localStorage.setItem(LS.state, JSON.stringify(DATA));
    $("#login").hidden = true;
    if ($$(".tab").every((t) => t.hidden)) showTab("signals");
    syncPush().catch(() => {});
  } catch (e) {
    if (e.message !== "401") $("#scanInfo").textContent = "offline – letzter Stand";
  }
  render();
}
function allSignals() {
  const out = [];
  for (const g of Object.values(DATA?.groups || {})) for (const s of g?.signals || []) out.push(s);
  const seen = new Set();
  return out.filter((s) => !seen.has(s.id) && seen.add(s.id)).sort((a, b) => b.time.localeCompare(a.time));
}
const trades = () => DATA?.trades || [];

// ---------- Darstellung
function render() {
  if (!DATA) return;
  const gens = Object.entries(DATA.groups || {}).map(([k, g]) => `${k === "futures" ? "Index" : k === "stocks" ? "Aktien" : k} ${dt(g?.generated_at)}`);
  $("#scanInfo").textContent = gens.length ? `Scan: ${gens.join(" · ")}` : "noch kein Scan";
  renderSignals(); renderInstruments(); renderTrades(); renderSettings();
}
// Einfache Darstellung: nur Entry, SL, TP (= Endziel). Teilziele werden nicht angezeigt.
function simpleStatus(s) {
  const map = { "Ziel": "TP", "SL nach TP1": "SL", "TP1": "offen", "TP2": "offen" };
  return map[s.status] || s.status;
}
function badge(s) {
  const st = simpleStatus(s);
  const cls = st === "TP" ? "win" : st === "SL" ? "loss" : s.closed ? "" : "run";
  return `<span class="badge ${cls}">${esc(st)}${s.r_now != null ? ` · ${nf(s.r_now, 1)} R` : ""}</span>`;
}
// Einstieg zum aktuellen Kurs: CRV und Lots bei gleichem Risiko (Lots skalieren mit dem SL-Abstand)
function nowCalc(s, minCrv) {
  if (s.closed || s.last == null || s.entry == null || s.sl == null || s.tp3 == null) return null;
  const d = dirSign(s.direction), risk = (s.last - s.sl) * d, reward = (s.tp3 - s.last) * d;
  if (risk <= 0 || reward <= 0) return { crv: null, lots: null, weak: true };
  const crv = reward / risk, lots = s.lots != null ? s.lots * Math.abs(s.entry - s.sl) / risk : null;
  return { crv, lots, weak: crv < minCrv, minCrv };
}
function nowBlock(s) {
  const n = s._now;
  if (!n) return "";
  return `<div class="${n.weak ? "neg" : ""}"><span>CRV jetzt</span>${n.crv != null ? nf(n.crv, 1) : "–"}${n.weak ? " ⚠︎" : ""}</div>
        <div><span>Lots jetzt</span>${n.lots != null ? nf(n.lots, 3) : "–"}</div>
        ${n.weak ? `<div class="warn small" style="grid-column:1/-1">${n.crv == null ? "Kurs schon jenseits von SL/TP" : `CRV unter ${nf(n.minCrv, 1)}`} – Einstieg jetzt nicht sinnvoll</div>` : ""}`;
}
function renderSignals() {
  const onlyOpen = $("#fOpen").checked, kind = $("#fKind").value;
  const hl = decodeURIComponent((location.hash.match(/sig=([^&]+)/) || [])[1] || "");
  const list = allSignals().filter((s) => (!onlyOpen || !s.closed || s.id === hl) && (!kind || s.kind === kind));
  const minCrv = Object.values(DATA?.groups || {})[0]?.settings?.min_crv ?? 1.5;
  for (const s of list) s._now = nowCalc(s, minCrv);
  $("#signals").innerHTML = list.length ? list.map((s) => `
    <div class="card ${s.direction} ${s.closed ? "closed" : ""} ${s._now?.weak ? "weak" : ""} ${s.id === hl ? "hl" : ""}" data-id="${esc(s.id)}">
      <div class="top"><div class="t">${s.direction === "long" ? "▲ Long" : "▼ Short"} ${esc(s.name || s.cfd)}${s.weg_frei ? ` <span class="badge free" title="Bis zum Ziel liegt kaum Volumen im Weg (Backtest: Trefferquote 48 %)">★ Freier Weg</span>` : ""}</div>${badge(s)}</div>
      <div class="sub"><b>${esc(s.setup_name || s.setup)}</b>${s.sterne != null ? ` · <span class="stars" title="${esc((s.sterne_merkmale || []).join(", ") || "keine Merkmale erfüllt")}">${"★".repeat(s.sterne)}${"☆".repeat(3 - s.sterne)}</span>${(s.sterne_merkmale || []).length ? ` (${esc(s.sterne_merkmale.join(", "))})` : ""}` : ""}</div>
      <div class="sub">${esc(s.cfd)} · ${dt(s.time)} · ${esc(s.plan)} · ${s.shape === "VA"
        ? `Value Area der Vorwoche ${nf(s.zone_val)} – ${nf(s.zone_vah)} · meistes Volumen ${nf(s.zone_poc)}`
        : `Box ${esc(s.shape)} an ${esc((s.zone || "–").toUpperCase())}${s.entry_limit != null ? ` · Limit ${nf(s.entry_limit)}` : ""}`}</div>
      ${s.hinweis ? `<div class="sub warn small">${esc(s.hinweis)}</div>` : ""}
      <div class="kv">
        <div><span>Entry</span>${nf(s.entry)}</div><div><span>SL</span>${nf(s.sl)}</div>
        <div><span>TP</span>${nf(s.tp3)}</div><div><span>CRV</span>${nf(s.crv, 1)}</div>
        <div><span>Lots</span>${s.lots != null ? nf(s.lots, 3) + (s.lots_ok === false ? " ⚠︎" : "") : "–"}</div>
        <div><span>Risiko €</span>${nf(s.risk_eur, 0)}</div><div><span>Kurs jetzt</span>${nf(s.last)}</div>
        <div><span>Swap/Nacht</span>${nf(s.swap_night_eur)}</div>
        <div><span>Volumen</span>${s.rvol != null ? "x" + nf(s.rvol, 1) : "–"}</div>
        ${s.drive_bars ? `<div><span>Impuls</span>${s.drive_bars} Kerzen</div><div><span>Korrektur</span>${nf(s.retrace * 100, 0)} %</div><div><span>Tempo</span>${s.speed_ratio != null ? nf(s.speed_ratio, 1) + "×" : "–"}</div>` : ""}
        ${nowBlock(s)}
      </div>
      <div class="row">${s.chart ? `<button class="chartBtn">Chart</button>` : ""}<button class="take">Trade eröffnet</button></div>
      <div class="chart" hidden></div>
    </div>`).join("") : `<p class="muted">Keine ${onlyOpen ? "aktiven " : ""}Signale.</p>`;
  $$("#signals .take").forEach((b) => b.onclick = () => {
    const s = allSignals().find((x) => x.id === b.closest(".card").dataset.id);
    const n = nowCalc(s, 0);
    openTrade({ id: `m-${Date.now()}`, cfd: s.cfd, direction: s.direction, lots: n?.lots != null ? +n.lots.toFixed(3) : s.lots, open_time: new Date().toISOString(),
      open_price: n?.lots != null ? s.last : s.entry, sl: s.sl, tp: s.tp3, signal_id: s.id, setup: s.setup_name || s.setup, source: "manuell" }, true);
  });
  $$("#signals .chartBtn").forEach((b) => b.onclick = () => {
    const card = b.closest(".card"), box = $(".chart", card);
    if (box.hidden && !box.innerHTML) box.innerHTML = chartSvg(allSignals().find((x) => x.id === card.dataset.id));
    box.hidden = !box.hidden; b.textContent = box.hidden ? "Chart" : "Chart ausblenden";
  });
  if (hl) {
    const c = document.querySelector(".card.hl");
    c?.querySelector(".chartBtn")?.click();
    c?.scrollIntoView({ block: "center" });
  }
}
// Kerzenchart als SVG: Box (Rechteck), Entry/SL/TP-Linien, Signal- und Ausstiegsmarke
function chartSvg(s) {
  const c = s?.chart;
  if (!c || !c.t?.length) return `<p class="muted small">Keine Chartdaten.</p>`;
  const W = 360, H = 230, L = 4, R = 64, T = 8, B = 18, n = c.t.length;
  const zones = [["Value Area oben", s.zone_vah], ["meistes Volumen", s.zone_poc], ["Value Area unten", s.zone_val]].filter(([, v]) => v != null);
  const lv = [s.entry, s.sl, s.tp3, s.box_top, s.box_bottom, s.box_wick_top, s.box_wick_bottom].filter((v) => v != null);
  let lo = Math.min(...c.l, ...lv), hi = Math.max(...c.h, ...lv);
  const pad = (hi - lo) * 0.04 || 1; lo -= pad; hi += pad;
  const cw = (W - L - R) / n;
  const x = (i) => L + (i + 0.5) * cw, y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  const ix = (iso) => { if (!iso) return null; const t = Date.parse(iso) / 1000; if (t < c.t[0]) return null; let i = 0; while (i < n - 1 && c.t[i + 1] <= t) i++; return i; };
  const out = [`<svg viewBox="0 0 ${W} ${H}" class="chartsvg" xmlns="http://www.w3.org/2000/svg">`];
  const b0 = ix(s.box_start_time), b1 = ix(s.box_end_time);
  // Volumenprofil des sichtbaren Zeitraums (Volumen je Preisbereich), ohne Volumen: Zeitprofil
  {
    const rows = 40, step = (hi - lo) / rows, prof = new Array(rows).fill(0);
    const vol = c.v && c.v.some((x) => x > 0) ? c.v : c.t.map(() => 1);
    for (let i = 0; i < n; i++) {
      const a0 = Math.max(0, Math.floor((c.l[i] - lo) / step)), a1 = Math.min(rows - 1, Math.floor((c.h[i] - lo) / step));
      for (let k = a0; k <= a1; k++) prof[k] += vol[i] / (a1 - a0 + 1);
    }
    const mx = Math.max(...prof) || 1, maxW = (W - L - R) * 0.28, poc = prof.indexOf(mx);
    for (let k = 0; k < rows; k++) {
      if (!prof[k]) continue;
      const w = prof[k] / mx * maxW, yt = y(lo + (k + 1) * step);
      out.push(`<rect x="${W - R - w}" y="${yt}" width="${w}" height="${Math.max(0.5, y(lo + k * step) - yt - 0.4)}" fill="${k === poc ? "#fbbf24" : "#64748b"}" fill-opacity="${k === poc ? 0.55 : 0.35}"/>`);
    }
  }
  // Zonen der Vorperiode (Volumenprofil): grau gestrichelt, Beschriftung links
  for (const [lab, v] of zones) {
    if (v < lo || v > hi) continue;
    out.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#facc15" stroke-opacity=".55" stroke-dasharray="4 3"/>`,
      `<text x="${L + 2}" y="${y(v) - 2}" fill="#facc15" fill-opacity=".8" font-size="9">${lab}</text>`);
  }
  // Umkehrpunkt-Zonen (Box-Modus "levels"): Widerstand rot, Unterstützung grün, über die ganze Struktur
  for (const [a1, a2, col] of [[s.res_low, s.res_top, "#f87171"], [s.sup_low, s.sup_high, "#4ade80"]]) {
    if (a1 == null || a2 == null || b0 == null) continue;
    const yt = y(Math.max(a1, a2)), yb = y(Math.min(a1, a2));
    out.push(`<rect x="${L + b0 * cw}" y="${yt - 1}" width="${W - R - (L + b0 * cw)}" height="${Math.max(2, yb - yt + 2)}" fill="${col}" fill-opacity=".22"/>`);
  }
  if (s.box_wick_top != null && s.box_wick_bottom != null && b0 != null)
    out.push(`<rect x="${L + b0 * cw}" y="${y(s.box_wick_top)}" width="${Math.max(cw, ((b1 ?? b0) - b0 + 1) * cw)}" height="${Math.max(1, y(s.box_wick_bottom) - y(s.box_wick_top))}" fill="#a78bfa" fill-opacity=".07" stroke="#a78bfa" stroke-opacity=".3" stroke-dasharray="2 2"/>`);
  if (s.box_top != null && s.box_bottom != null && b0 != null)
    out.push(`<rect x="${L + b0 * cw}" y="${y(s.box_top)}" width="${Math.max(cw, ((b1 ?? b0) - b0 + 1) * cw)}" height="${Math.max(1, y(s.box_bottom) - y(s.box_top))}" fill="#a78bfa" fill-opacity=".18" stroke="#a78bfa" stroke-opacity=".6"/>`);
  const si = ix(s.time);
  if (si != null) out.push(`<line x1="${x(si)}" x2="${x(si)}" y1="${T}" y2="${H - B}" stroke="#94a3b8" stroke-dasharray="2 3"/>`);
  const bw = Math.max(1, cw * 0.65);
  for (let i = 0; i < n; i++) {
    const col = c.c[i] >= c.o[i] ? "#22c55e" : "#ef4444";
    out.push(`<line x1="${x(i)}" x2="${x(i)}" y1="${y(c.h[i])}" y2="${y(c.l[i])}" stroke="${col}" stroke-width="1"/>`,
      `<rect x="${x(i) - bw / 2}" y="${y(Math.max(c.o[i], c.c[i]))}" width="${bw}" height="${Math.max(0.8, Math.abs(y(c.o[i]) - y(c.c[i])))}" fill="${col}"/>`);
  }
  const x0 = si != null ? x(si) : L;
  for (const [v, col, lab] of [[s.tp3, "#22c55e", "Ziel"], [s.entry, "#38bdf8", "Einstieg"], [s.sl, "#ef4444", "Stop-Loss"]]) {
    if (v == null) continue;
    out.push(`<line x1="${x0}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${col}" stroke-width="1.3"/>`,
      `<text x="${W - R - 2}" y="${y(v) - 3}" fill="${col}" font-size="10" text-anchor="end">${lab}</text>`,
      `<text x="${W - R + 3}" y="${y(v) + 3.5}" fill="${col}" font-size="10">${nf(v)}</text>`);
  }
  const ei = ix(s.exit_time);
  if (ei != null) out.push(`<circle cx="${x(ei)}" cy="${y(s.status === "Ziel" ? s.tp3 : String(s.status).startsWith("SL") ? s.sl : c.c[ei])}" r="3.5" fill="none" stroke="#f8fafc" stroke-width="1.5"/>`);
  const fmt = (t) => new Date(t * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
  out.push(`<text x="${L}" y="${H - 4}" fill="#94a3b8" font-size="10">${fmt(c.t[0])}</text>`,
    `<text x="${W - R}" y="${H - 4}" fill="#94a3b8" font-size="10" text-anchor="end">${fmt(c.t[n - 1])}</text>`, `</svg>`);
  const per = (s.plan || "").split("/")[0];
  return out.join("") + `<p class="muted small">${esc(per)}-Kerzen${c.step > 1 ? ` (je ${c.step} zusammengefasst)` : ""} · grau rechts = Volumen je Preis (orange = meistgehandelt) · lila = Box (Körper), hell = mit Dochten · gelb = Value Area und meistes Volumen der Vorperiode · grau gestrichelt = Signal${ei != null ? " · Kreis = Ausstieg" : ""}</p>`;
}
function renderInstruments() {
  const rows = [];
  for (const [k, g] of Object.entries(DATA.groups || {})) {
    for (const i of g?.instruments || []) rows.push(`<tr><td>${esc(i.name || i.cfd)} <span class="muted">${esc(i.cfd)}</span></td><td>${nf(i.last)}</td><td>${dt(i.last_bar)}</td><td>${i.bars}</td></tr>`);
    for (const e of g?.errors || []) rows.push(`<tr><td colspan="4" class="err">${esc(e)}</td></tr>`);
    if (g?.run?.url) rows.push(`<tr><td colspan="4"><a href="${esc(g.run.url)}">GitHub-Lauf ${esc(k)}</a></td></tr>`);
  }
  $("#instruments").innerHTML = `<div class="scroll"><table><tr><th>CFD</th><th>Kurs</th><th>letzte Bar</th><th>Bars</th></tr>${rows.join("")}</table></div>`;
}
function tradeR(t) {
  const risk = Math.abs((t.open_price ?? NaN) - (t.sl ?? NaN));
  if (!risk || t.close_price == null) return null;
  return (t.close_price - t.open_price) * dirSign(t.direction) / risk;
}
const isOpen = (t) => t.close_price == null && !t.close_time;
function nameOf(cfd) {
  for (const g of Object.values(DATA?.groups || {})) for (const i of g?.instruments || [])
    if (String(i.cfd).toUpperCase() === String(cfd).toUpperCase() && i.name) return i.name;
  return "";
}
function tradeCard(t) {
  const r = tradeR(t), p = parseNum(t.profit_eur);
  const sig = allSignals().find((s) => s.id === t.signal_id);
  const nm = nameOf(t.cfd);
  return `<div class="card ${t.direction}" data-id="${esc(t.id)}">
    <div class="top"><div class="t">${t.direction === "long" ? "▲" : "▼"} ${esc(nm || t.cfd)}${nm ? ` <span class="muted small">${esc(t.cfd)}</span>` : ""} · ${nf(t.lots, 3)} Lot</div>
      <span class="badge">${esc(t.setup || "ohne Setup")}</span></div>
    <div class="sub">${dt(t.open_time)} @ ${nf(t.open_price)}${t.close_time || t.close_price != null ? ` → ${dt(t.close_time)} @ ${nf(t.close_price)}` : ""}${t.source === "xStation" ? " · xStation" : ""}</div>
    <div class="kv">
      <div><span>SL</span>${nf(t.sl)}</div><div><span>TP</span>${nf(t.tp)}</div>
      <div><span>Ergebnis €</span><b class="${p > 0 ? "pos" : p < 0 ? "neg" : ""}">${nf(p)}</b></div><div><span>R</span>${nf(r, 2)}</div>
      ${isOpen(t) && sig ? `<div><span>Kurs</span>${nf(sig.last)}</div><div><span>Signal</span>${esc(simpleStatus(sig))}</div>` : ""}
      <div><span>Regeln</span>${t.rule_ok === "1" || t.rule_ok === true ? "✓" : t.rule_ok === "0" || t.rule_ok === false ? "✗" : "–"}</div>
    </div></div>`;
}
function renderTrades() {
  const ts = [...trades()].sort((a, b) => (b.close_time || b.open_time || "").localeCompare(a.close_time || a.open_time || ""));
  const open = ts.filter(isOpen), closed = ts.filter((t) => !isOpen(t));
  $("#openTrades").innerHTML = open.map(tradeCard).join("") || `<p class="muted">keine</p>`;
  $("#closedTrades").innerHTML = closed.map(tradeCard).join("") || `<p class="muted">keine</p>`;
  $$("#tab-trades .card").forEach((c) => c.onclick = () => openTrade(trades().find((t) => t.id === c.dataset.id)));
  const pl = closed.map((t) => parseNum(t.profit_eur)).filter((x) => x != null);
  const rs = closed.map(tradeR).filter((x) => x != null);
  const withSetup = closed.filter((t) => t.signal_id).length;
  const rated = closed.filter((t) => t.rule_ok === "1" || t.rule_ok === "0" || typeof t.rule_ok === "boolean");
  const ok = rated.filter((t) => t.rule_ok === "1" || t.rule_ok === true).length;
  const sum = pl.reduce((a, b) => a + b, 0);
  $("#stats").innerHTML = `<div class="stats">
    <div><b>${closed.length}</b><span>geschlossen</span></div>
    <div><b>${pl.length ? nf(100 * pl.filter((x) => x > 0).length / pl.length, 0) + " %" : "–"}</b><span>Trefferquote</span></div>
    <div><b class="${sum >= 0 ? "pos" : "neg"}">${nf(sum, 0)} €</b><span>Summe netto</span></div>
    <div><b>${rs.length ? nf(rs.reduce((a, b) => a + b, 0) / rs.length, 2) : "–"}</b><span>Ø R</span></div>
    <div><b>${closed.length ? nf(100 * withSetup / closed.length, 0) + " %" : "–"}</b><span>mit Setup</span></div>
    <div><b>${rated.length ? nf(100 * ok / rated.length, 0) + " %" : "–"}</b><span>Regeltreue (Ziel &gt; 90 %)</span></div>
  </div>`;
}

// ---------- Trade-Dialog
let editing = null;
function signalOptions(t) {
  const sigs = allSignals().filter((s) => !t.cfd || s.cfd.toUpperCase() === String(t.cfd).toUpperCase());
  return `<option value="">ohne Setup</option>` + sigs.map((s) =>
    `<option value="${esc(s.id)}" ${s.id === t.signal_id ? "selected" : ""}>${esc(s.name || s.cfd)} ${esc(s.setup_name || s.setup)} ${s.direction} ${dt(s.time)} (E ${nf(s.entry)})</option>`).join("");
}
function openTrade(t, isNew = false) {
  editing = { ...t };
  const f = $("#tradeForm");
  $("#tradeTitle").textContent = isNew ? "Neuer Trade" : "Trade";
  for (const k of ["cfd", "direction", "lots", "open_price", "sl", "tp", "close_price", "profit_eur", "swap_eur", "notes"]) f[k].value = t[k] ?? "";
  f.rule_ok.value = t.rule_ok === true ? "1" : t.rule_ok === false ? "0" : (t.rule_ok ?? "");
  f.open_time.value = toLocalInput(t.open_time); f.close_time.value = toLocalInput(t.close_time);
  f.signal_id.innerHTML = signalOptions(t);
  $("#tradeDelete").hidden = isNew;
  $("#tradeDlg").showModal();
}
$("#tradeForm").cfd.addEventListener("change", (e) => { $("#tradeForm").signal_id.innerHTML = signalOptions({ ...editing, cfd: e.target.value }); });
$("#tradeDlg").addEventListener("close", async () => {
  const act = $("#tradeDlg").returnValue, f = $("#tradeForm");
  if (!editing) return;
  if (act === "delete") {
    if (!confirm("Trade löschen?")) return;
    await api(`trades/${encodeURIComponent(editing.id)}`, { method: "DELETE" });
  } else if (act === "save") {
    const t = { ...editing, cfd: f.cfd.value.trim().toUpperCase(), direction: f.direction.value, notes: f.notes.value, rule_ok: f.rule_ok.value };
    for (const k of ["lots", "open_price", "sl", "tp", "close_price", "profit_eur", "swap_eur"]) t[k] = parseNum(f[k].value);
    t.open_time = fromLocalInput(f.open_time.value); t.close_time = fromLocalInput(f.close_time.value);
    t.signal_id = f.signal_id.value || null;
    const s = allSignals().find((x) => x.id === t.signal_id);
    t.setup = s ? (s.setup_name || s.setup) : "ohne Setup";
    if (s && t.sl == null) t.sl = s.sl; // Plan-SL aus dem Signal
    await api("trades", { method: "POST", body: JSON.stringify({ trades: [t] }) });
  } else return;
  editing = null; load();
});
$("#newTrade").onclick = () => openTrade({ id: `m-${Date.now()}`, direction: "long", open_time: new Date().toISOString(), source: "manuell" }, true);

// ---------- Import (xStation-Export oder eingefügte Tabelle)
const COLS = {
  position: ["position", "pos", "order", "ticket", "id", "positions-id", "position id"],
  cfd: ["symbol", "instrument", "markt", "market"],
  type: ["type", "typ", "side", "richtung", "direction", "kauf/verkauf"],
  lots: ["volume", "volumen", "lots", "lot", "menge", "größe", "size"],
  open_time: ["open time", "eröffnungszeit", "open time (utc)", "opening time", "öffnungszeit", "eröffnet", "open date"],
  open_price: ["open price", "eröffnungskurs", "opening price", "öffnungskurs", "einstiegskurs", "kurs eröffnung"],
  close_time: ["close time", "schlusszeit", "closing time", "schließzeit", "geschlossen", "close date", "schliessungszeit"],
  close_price: ["close price", "schlusskurs", "closing price", "schließkurs", "ausstiegskurs", "kurs schließung"],
  profit_eur: ["net profit", "nettogewinn", "netto", "profit", "gewinn", "gewinn/verlust", "p/l", "gross p/l", "ergebnis"],
  swap_eur: ["swap", "swaps", "rollover"],
  commission_eur: ["commission", "kommission", "provision"],
  sl: ["sl", "stop loss", "stop-loss"],
  tp: ["tp", "take profit", "take-profit"],
  notes: ["comment", "kommentar"],
};
const norm = (h) => String(h ?? "").toLowerCase().replace(/\s+/g, " ").trim();
function mapHeader(hdr) {
  const n = hdr.map(norm), map = {};
  for (const [k, names] of Object.entries(COLS)) {
    let i = n.findIndex((h) => names.includes(h));
    if (i < 0) i = n.findIndex((h) => names.some((x) => x.length > 3 && h.startsWith(x)));
    if (i >= 0 && !Object.values(map).includes(i)) map[k] = i;
  }
  return map;
}
function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const m = mapHeader(rows[i] || []);
    if (m.cfd != null && (m.open_price != null || m.open_time != null)) return i;
  }
  return -1;
}
function matchSignal(t) {
  const ot = Date.parse(t.open_time);
  if (!ot) return null;
  let best = null;
  for (const s of allSignals()) {
    if (s.cfd.toUpperCase() !== t.cfd || s.direction !== t.direction) continue;
    const st = Date.parse(s.time), win = (WIN_DAYS[s.kind] || 3) * 864e5;
    if (ot >= st - 36e5 && ot <= st + win && (!best || st > Date.parse(best.time))) best = s;
  }
  return best;
}
function rowsToTrades(rows) {
  const hi = findHeaderRow(rows);
  if (hi < 0) throw new Error("Kopfzeile nicht erkannt (braucht mindestens Symbol und Eröffnungskurs/-zeit).");
  const m = mapHeader(rows[hi]), out = [];
  const get = (r, k) => (m[k] != null ? r[m[k]] : null);
  for (const r of rows.slice(hi + 1)) {
    const cfd = String(get(r, "cfd") ?? "").trim().toUpperCase();
    if (!cfd || /^(total|summe|gesamt)/i.test(cfd)) continue;
    const ty = norm(get(r, "type"));
    const direction = /sell|verkauf|short/.test(ty) ? "short" : "long";
    const t = {
      cfd, direction, lots: parseNum(get(r, "lots")), open_time: parseDate(get(r, "open_time")), open_price: parseNum(get(r, "open_price")),
      close_time: parseDate(get(r, "close_time")), close_price: parseNum(get(r, "close_price")), profit_eur: parseNum(get(r, "profit_eur")),
      swap_eur: parseNum(get(r, "swap_eur")), commission_eur: parseNum(get(r, "commission_eur")), sl: parseNum(get(r, "sl")), tp: parseNum(get(r, "tp")),
      notes: get(r, "notes") ? String(get(r, "notes")) : undefined, position: get(r, "position") != null ? String(get(r, "position")) : undefined, source: "xStation",
    };
    if (t.open_price == null && t.open_time == null) continue;
    t.id = t.position ? `xs-${t.position}` : `xs-${cfd}-${t.open_time}-${t.open_price}`;
    const old = trades().find((x) => x.id === t.id);
    if (old) { for (const k of ["signal_id", "setup", "rule_ok", "notes", "sl", "tp"]) if (t[k] == null && old[k] != null) t[k] = old[k]; }
    if (!t.signal_id) { const s = matchSignal(t); t.signal_id = s ? s.id : null; t.setup = s ? (s.setup_name || s.setup) : "ohne Setup"; if (s && t.sl == null) t.sl = s.sl; }
    out.push(t);
  }
  return { trades: out, mapped: Object.keys(m) };
}
let importRows = null;
function preview(res) {
  importRows = res.trades;
  $("#importPreview").innerHTML = `<p class="small muted">Erkannt: ${res.mapped.join(", ")}</p>
    <div class="scroll"><table><tr><th>CFD</th><th>Ri.</th><th>Lots</th><th>Eröffnet</th><th>Kurs</th><th>Geschl.</th><th>Kurs</th><th>€</th><th>Setup</th></tr>
    ${res.trades.map((t) => `<tr><td>${esc(t.cfd)}</td><td>${t.direction}</td><td>${nf(t.lots, 3)}</td><td>${dt(t.open_time)}</td><td>${nf(t.open_price)}</td><td>${dt(t.close_time)}</td><td>${nf(t.close_price)}</td><td>${nf(t.profit_eur)}</td><td>${esc(t.setup)}</td></tr>`).join("")}
    </table></div><button id="importSave" class="primary">${res.trades.length} Trades speichern</button>`;
  $("#importSave").onclick = async () => {
    await api("trades", { method: "POST", body: JSON.stringify({ trades: importRows }) });
    $("#importPreview").innerHTML = `<p>${importRows.length} Trades gespeichert.</p>`; load();
  };
}
function loadXlsx() {
  return window.XLSX ? Promise.resolve() : new Promise((ok, err) => {
    const s = document.createElement("script"); s.src = "./xlsx.mini.min.js"; s.onload = ok; s.onerror = err; document.head.appendChild(s);
  });
}
$("#importFile").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    await loadXlsx();
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true });
    // Blatt mit erkennbarer Kopfzeile wählen (xStation: „Closed Positions“ / „Geschlossene Positionen“)
    let res = null, lastErr = null;
    for (const name of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null });
      try { res = rowsToTrades(rows); if (res.trades.length) break; } catch (err) { lastErr = err; }
    }
    if (!res) throw lastErr || new Error("Keine Trades gefunden.");
    preview(res);
  } catch (err) { $("#importPreview").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
};
$("#importParse").onclick = () => {
  const txt = $("#importText").value.trim(); if (!txt) return;
  const lines = txt.split(/\r?\n/).filter(Boolean);
  const sep = ["\t", ";", ","].find((c) => lines[0].includes(c)) || ";";
  try { preview(rowsToTrades(lines.map((l) => l.split(sep).map((x) => x.trim())))); }
  catch (err) { $("#importPreview").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
};

// ---------- Push
const b64ToU8 = (b) => { const p = "=".repeat((4 - (b.length % 4)) % 4); const r = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
  .map((b) => b.toString(16).padStart(2, "0")).join("");
const pushCapable = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
// Bei jedem App-Start: Ist Push erlaubt, wird das Abo dieses Geräts beim Server erneuert (oder neu angelegt).
// Behebt verwaiste Abos, z. B. nach Neuinstallation der App auf dem Home-Bildschirm.
let PUSH_SYNCED = false;
async function syncPush() {
  if (PUSH_SYNCED || !pushCapable() || Notification.permission !== "granted" || !DATA?.vapid_public) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ||
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(DATA.vapid_public) });
  const id = await sha256(sub.endpoint);
  const known = (DATA.push_devices || []).find((d) => d.id === id);
  const fresh = known?.last_seen_at && Date.now() - Date.parse(known.last_seen_at) < 24 * 3600e3;
  if (!fresh) await api("subscribe", { method: "POST", body: JSON.stringify(sub) });
  PUSH_SYNCED = true;
  if (!known) await load();
}
async function pushStatus() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (!pushCapable())
    return standalone ? "Push wird von diesem Gerät nicht unterstützt (iOS 16.4+ nötig)." : "Erst zum Home-Bildschirm hinzufügen und von dort öffnen.";
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  const id = sub ? await sha256(sub.endpoint) : null;
  const onServer = id && (DATA?.push_devices || []).some((d) => d.id === id);
  const perm = { granted: "erlaubt", denied: "abgelehnt", default: "nicht gefragt" }[Notification.permission] || Notification.permission;
  return `Dieses Gerät: ${sub ? (onServer ? "aktiv und beim Server registriert" : "aktiv, aber NICHT beim Server registriert – „Push aktivieren“ tippen") : "nicht aktiv"}. ` +
    `Mitteilungen ${perm}. Registrierte Geräte: ${DATA?.push_subs ?? "?"}.`;
}
function renderPushLog() {
  const own = (DATA?.push_devices || []).map((d) =>
    `<li>${esc(d.host)} · angelegt ${dt(d.created_at)} · zuletzt geöffnet ${dt(d.last_seen_at)} · letzte Annahme durch Push-Dienst ${dt(d.last_ok_at)}` +
    (d.last_error ? ` · <span class="err">Fehler ${esc(d.last_error)}</span>` : "") + "</li>").join("");
  const log = (DATA?.push_log || []).map((l) =>
    `<li>${dt(l.at)} · ${l.kind === "test" ? "Test" : "Signal"} · ${esc(l.title || "")} · gesendet ${l.sent}, Fehler ${l.failed}` +
    ((l.errors || []).length ? ` · <span class="err">${esc(l.errors.join("; "))}</span>` : "") + "</li>").join("");
  $("#pushLog").innerHTML = `<p class="muted small">Geräte</p><ul class="small">${own || "<li>keine</li>"}</ul>` +
    `<p class="muted small">Letzte Benachrichtigungen</p><ul class="small">${log || "<li>noch keine protokolliert</li>"}</ul>`;
}
async function renderSettings() {
  $("#who").textContent = `Angemeldet als ${localStorage.getItem(LS.user) || "–"}`;
  $("#pushState").textContent = await pushStatus().catch((e) => e.message);
  renderPushLog();
  const s = Object.values(DATA?.groups || {})[0]?.settings;
  $("#about").textContent = s ? `Risiko ${s.risk_pct} % von ${nf(s.account, 0)} € · Mindest-CRV ${s.min_crv}` : "";
}
$("#pushOn").onclick = async () => {
  try {
    if (!DATA?.vapid_public) throw new Error("Server hat keinen Push-Schlüssel.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("Benachrichtigungen nicht erlaubt (Einstellungen → Mitteilungen → PbD).");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(DATA.vapid_public) });
    await api("subscribe", { method: "POST", body: JSON.stringify(sub) });
    await load(); alert("Push aktiv.");
  } catch (e) { alert(e.message); }
};
$("#pushTest").onclick = async () => {
  try {
    const r = await api("test-push", { method: "POST" });
    alert(`Gesendet: ${r.sent}, Fehler: ${r.failed}${r.note ? " – " + r.note : ""}${(r.errors || []).length ? "\n" + r.errors.join("\n") : ""}`);
    load();
  } catch (e) { alert(e.message); }
};
$("#pushOff").onclick = async () => {
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  if (sub) { await api("unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
  load();
};

// ---------- Navigation / Start
function showTab(name) {
  if (!KEY) return showLogin();
  $$(".tab").forEach((t) => (t.hidden = t.id !== `tab-${name}`));
  $$("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
}
$$("nav button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
$("#fOpen").onchange = renderSignals; $("#fKind").onchange = renderSignals;
$("#refresh").onclick = load;
$("#logout").onclick = async () => {
  try { await postJson("logout", {}, KEY); } catch { /* egal */ }
  setKey(""); localStorage.removeItem(LS.state); DATA = null; showLogin();
};
$("#pwForm").onsubmit = async (ev) => {
  ev.preventDefault(); $("#pwErr").textContent = "";
  try {
    if ($("#pwNew").value !== $("#pwNew2").value) throw new Error("Neue Passwörter stimmen nicht überein.");
    const r = await postJson("password", { old: $("#pwOld").value, new: $("#pwNew").value }, KEY);
    setKey(r.token); $("#pwOld").value = $("#pwNew").value = $("#pwNew2").value = "";
    $("#pwErr").textContent = "Passwort geändert. Andere Geräte sind abgemeldet.";
  } catch (e) { $("#pwErr").textContent = e.message; }
};
window.addEventListener("hashchange", () => { showTab("signals"); renderSignals(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && KEY) load(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");
if (KEY) { showTab("signals"); render(); }
load();
