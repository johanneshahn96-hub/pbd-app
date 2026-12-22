"use strict";
// Trading-Journal: Trade mit Screenshot und Grund anlegen, danach Ergebnis und Fehler antippen. Mehr nicht.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS = { key: "pbd_key", user: "pbd_user", state: "journal_state" };
const API = "https://yeksfznkywqxqvhirenw.supabase.co/functions/v1/pbd-api"; // Supabase Edge Function
// Auswahlknöpfe: hier ändern, wenn andere Begriffe gewünscht sind
const MARKETS = ["S&P 500", "Nasdaq", "Dow", "Gold", "Andere"];
const REASONS = ["Ausbruch", "Rücksetzer im Trend", "Umkehr", "Nachricht", "Bauchgefühl"];
const NO_ERROR = "Kein Fehler";
const ERRORS = [NO_ERROR, "Kein Plan", "Stop-Loss verschoben", "Zu früh raus", "Zu spät raus", "Aus Ärger", "Zu groß"];
const REVIEW_EVERY = 20;

let KEY = localStorage.getItem(LS.key) || "";
let TRADES = [];
try { TRADES = JSON.parse(localStorage.getItem(LS.state) || "[]"); } catch { /* leer */ }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euro = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("de-DE", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const cls = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
const when = (iso) => iso ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
function parseNum(v) {
  let s = String(v ?? "").trim().replace(/[\s€]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
const isOpen = (t) => !t.close_time;

// ---------- Server
async function api(path, opts = {}) {
  const r = await fetch(`${API}/${path}`, { ...opts, headers: { "content-type": "application/json", "x-pbd-key": KEY } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "login" && path !== "password" && path !== "setup") { setKey(""); showLogin("Bitte neu anmelden."); throw new Error("Bitte neu anmelden."); }
  if (!r.ok) throw new Error(j.error || `Fehler ${r.status}`);
  return j;
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
function setKey(k) { KEY = k; if (k) localStorage.setItem(LS.key, k); else localStorage.removeItem(LS.key); }

// ---------- Anmelden
let SETUP = false;
async function showLogin(msg = "") {
  if ($("#dlg").open) $("#dlg").close();
  $("#login").hidden = false; $("nav").hidden = true; $$(".tab").forEach((t) => (t.hidden = true));
  $("#info").textContent = ""; $("#loginErr").textContent = msg;
  try { SETUP = !(await api("account")).has_user; } catch { SETUP = false; }
  $("#setupBox").hidden = !SETUP;
  $("#loginTitle").textContent = SETUP ? "Konto einrichten" : "Anmelden";
}
$("#loginForm").onsubmit = async (ev) => {
  ev.preventDefault();
  $("#loginErr").textContent = "";
  const username = $("#userInput").value.trim(), password = $("#pwInput").value;
  try {
    if (!username || !password) throw new Error("Benutzername und Passwort eingeben.");
    if (SETUP && password !== $("#pw2Input").value) throw new Error("Passwörter stimmen nicht überein.");
    const r = await post(SETUP ? "setup" : "login", { username, password, code: $("#codeInput").value.trim() });
    setKey(r.token); localStorage.setItem(LS.user, r.username);
    $("#pwInput").value = $("#pw2Input").value = $("#codeInput").value = "";
    await load();
  } catch (e) { $("#loginErr").textContent = e.message; }
};
$("#pwForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try {
    if ($("#pwNew").value !== $("#pwNew2").value) throw new Error("Passwörter stimmen nicht überein.");
    const r = await post("password", { old: $("#pwOld").value, new: $("#pwNew").value });
    setKey(r.token); ev.target.reset(); $("#pwErr").textContent = "Gespeichert.";
  } catch (e) { $("#pwErr").textContent = e.message; }
};
$("#logout").onclick = async () => {
  await post("logout", {}).catch(() => {});
  setKey(""); TRADES = []; localStorage.removeItem(LS.state); showLogin();
};

async function load() {
  if (!KEY) return showLogin();
  $("#login").hidden = true; $("nav").hidden = false;
  if ($$(".tab").every((t) => t.hidden)) showTab("journal");
  render(); $("#info").textContent = "lädt …";
  try {
    TRADES = (await api("state")).trades || [];
    localStorage.setItem(LS.state, JSON.stringify(TRADES));
    $("#info").textContent = ""; render();
  } catch (e) { if (KEY) $("#info").textContent = "Keine Verbindung"; }
}

// ---------- Listen
function showTab(name) {
  $$(".tab").forEach((t) => (t.hidden = t.id !== `tab-${name}`));
  $$("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  window.scrollTo(0, 0);
}
$$("nav button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
const head = (t) => `${t.direction === "long" ? "▲ Long" : "▼ Short"} ${esc(t.cfd)}`;
function card(t) {
  const o = isOpen(t);
  return `<div class="card ${t.direction}">
    <button class="open" data-id="${esc(t.id)}"><span class="top"><b>${head(t)}</b>${o ? "" : `<b class="${cls(t.profit_eur)}">${euro(t.profit_eur)}</b>`}</span>
    <span class="sub">${when(t.open_time)} · ${esc(t.reason)}${t.error ? ` · ${t.error === NO_ERROR ? "✓ kein Fehler" : `✗ ${esc(t.error)}`}` : ""}</span></button>
    ${o ? `<button class="finish primary" data-id="${esc(t.id)}">Trade beenden</button>` : ""}</div>`;
}
function render() {
  const s = [...TRADES].sort((a, b) => (b.open_time || "").localeCompare(a.open_time || ""));
  const o = s.filter(isOpen), c = s.filter((t) => !isOpen(t));
  $("#open").innerHTML = o.length ? `<h3>Offen</h3>${o.map(card).join("")}` : "";
  $("#closed").innerHTML = c.length ? `<h3>Beendet</h3>${c.map(card).join("")}` : o.length ? "" : `<p class="muted empty">Noch keine Trades. Beim Einstieg: Screenshot vom Chart machen und oben eintragen.</p>`;
  const find = (b) => TRADES.find((t) => t.id === b.dataset.id);
  $$(".card .open").forEach((b) => (b.onclick = () => openDetail(find(b))));
  $$(".card .finish").forEach((b) => (b.onclick = () => openFinish(find(b))));
  renderStats(c);
  $("#who").textContent = localStorage.getItem(LS.user) ? `Angemeldet als ${localStorage.getItem(LS.user)}` : "";
}

// ---------- Auswertung
function slot(iso) {
  const d = new Date(iso), h = d.getHours() + d.getMinutes() / 60;
  return h < 9 ? "vor 9 Uhr" : h < 12 ? "9 bis 12 Uhr" : h < 15.5 ? "12 bis 15:30 Uhr" : h < 18 ? "15:30 bis 18 Uhr" : "ab 18 Uhr";
}
function group(c, title, key) {
  const m = new Map();
  for (const t of c) { const k = key(t) || "ohne Angabe"; m.set(k, [...(m.get(k) || []), t.profit_eur]); }
  const rows = [...m].map(([k, v]) => ({ k, n: v.length, s: v.reduce((a, b) => a + b, 0), w: v.filter((x) => x > 0).length })).sort((a, b) => a.s - b.s);
  return `<h3>${title}</h3><table><tr><th></th><th>Trades</th><th>Gewinner</th><th>Summe</th></tr>${rows.map((r) =>
    `<tr><td>${esc(r.k)}</td><td>${r.n}</td><td>${Math.round(100 * r.w / r.n)} %</td><td class="${cls(r.s)}">${euro(r.s)}</td></tr>`).join("")}</table>`;
}
function renderStats(c) {
  if (!c.length) { $("#stats").innerHTML = `<p class="muted empty">Die Auswertung erscheint nach dem ersten beendeten Trade.</p>`; return; }
  const p = c.map((t) => t.profit_eur), sum = p.reduce((a, b) => a + b, 0), win = p.filter((x) => x > 0), los = p.filter((x) => x < 0);
  const avg = (a) => (a.length ? euro(a.reduce((x, y) => x + y, 0) / a.length) : "–");
  const clean = c.filter((t) => t.error === NO_ERROR).length, rest = c.length % REVIEW_EVERY;
  $("#stats").innerHTML = `<div class="stats">
    <div><b class="${cls(sum)}">${euro(sum)}</b><span>Summe</span></div><div><b>${c.length}</b><span>Trades</span></div>
    <div><b>${Math.round(100 * win.length / c.length)} %</b><span>Gewinner</span></div><div><b class="pos">${avg(win)}</b><span>Gewinn im Schnitt</span></div>
    <div><b class="neg">${avg(los)}</b><span>Verlust im Schnitt</span></div><div><b>${Math.round(100 * clean / c.length)} %</b><span>ohne Fehler</span></div></div>
    <p class="muted small">${rest === 0 ? `${c.length} Trades erreicht: Zeit für eine Auswertung mit Claude.` : `Noch ${REVIEW_EVERY - rest} Trades bis zur nächsten Auswertung mit Claude. Einzelne Zeilen mit wenigen Trades sagen noch nichts aus.`}</p>
    ${group(c, "Fehler", (t) => t.error)}${group(c, "Einstiegsgrund", (t) => t.reason)}${group(c, "Markt", (t) => t.cfd)}${group(c, "Uhrzeit des Einstiegs", (t) => slot(t.open_time))}`;
}

// ---------- Formulare
const chips = (name, list, val) => `<fieldset class="chips">${list.map((x) =>
  `<label><input type="radio" name="${name}" value="${esc(x)}" ${x === val ? "checked" : ""}><span>${esc(x)}</span></label>`).join("")}</fieldset>`;
const photo = (label) => `<label class="photo"><input type="file" name="img" accept="image/*"><img alt="" hidden><span>${label}</span></label>`;
const buttons = (save) => `<p class="err" id="formErr" role="alert"></p><div class="row"><button type="button" id="cancel">Abbrechen</button><button type="submit" class="primary">${save}</button></div>`;
let IMG = null, onSave = null;
function openForm(html, save) {
  IMG = null; onSave = save;
  const f = $("#form"); f.innerHTML = html;
  $("#cancel").onclick = () => $("#dlg").close();
  const inp = $(".photo input", f);
  if (inp) inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    $("#formErr").textContent = "";
    try {
      IMG = await shrink(file);
      const im = $(".photo img", f); im.src = IMG; im.hidden = false; $(".photo span", f).textContent = "Anderes Bild wählen";
    } catch { IMG = null; $("#formErr").textContent = "Das Bild konnte nicht gelesen werden."; }
  };
  $("#dlg").showModal(); $("#dlg").scrollTop = 0;
}
$("#form").onsubmit = async (ev) => {
  ev.preventDefault();
  const b = $("#form button[type=submit]"), f = new FormData($("#form"));
  $("#formErr").textContent = ""; b.disabled = true; const txt = b.textContent; b.textContent = "Speichert …";
  try { const next = await onSave(f); $("#dlg").close(); render(); if (next) next(); } catch (e) { if ($("#formErr")) $("#formErr").textContent = e.message === "Failed to fetch" || e.message === "Load failed" ? "Keine Verbindung. Bitte noch einmal speichern." : e.message; }
  b.disabled = false; b.textContent = txt;
};
// Screenshot verkleinern (längste Seite 1600 Punkte), damit das Speichern schnell geht
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
    const cv = document.createElement("canvas"); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
    cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/jpeg", 0.75);
  } finally { URL.revokeObjectURL(url); }
}
async function store(t, kind) {
  await post("trade", { trade: t, image: IMG ? { kind, data: IMG.split(",")[1] } : null });
  TRADES = [t, ...TRADES.filter((x) => x.id !== t.id)];
  localStorage.setItem(LS.state, JSON.stringify(TRADES));
}
$("#newTrade").onclick = () => {
  const start = new Date().toISOString(), id = `t-${Date.now()}`;
  openForm(`<h2>Neuer Trade</h2>${photo("Screenshot vom Chart wählen")}
    <h3>Markt</h3>${chips("cfd", MARKETS)}<input name="other" placeholder="Welcher Markt?" aria-label="Welcher Markt?" maxlength="40" hidden>
    <h3>Richtung</h3>${chips("direction", ["Long", "Short"])}
    <h3>Warum steigst du ein?</h3>${chips("reason", REASONS)}
    <input name="notes" placeholder="Ein Satz dazu (freiwillig)" aria-label="Ein Satz dazu" maxlength="500">${buttons("Speichern")}`, async (f) => {
    const cfd = f.get("cfd") === "Andere" ? String(f.get("other")).trim() : f.get("cfd");
    if (!cfd) throw new Error("Bitte den Markt wählen.");
    if (!f.get("direction")) throw new Error("Bitte Long oder Short wählen.");
    if (!f.get("reason")) throw new Error("Bitte einen Grund wählen.");
    if (!IMG) throw new Error("Bitte den Screenshot vom Chart wählen.");
    await store({ id, cfd, direction: f.get("direction").toLowerCase(), reason: f.get("reason"), notes: String(f.get("notes")).trim(), open_time: start }, "einstieg");
  });
  $$("#form [name=cfd]").forEach((r) => (r.onchange = () => { $("#form [name=other]").hidden = r.value !== "Andere"; }));
};
function openFinish(t) {
  const v = t.profit_eur;
  openForm(`<h2>Trade beenden</h2><p class="muted">${head(t)} · ${when(t.open_time)}</p>
    ${photo("XTB-Übersicht vom Ende wählen")}
    <h3>Ergebnis</h3>${chips("sign", ["Gewinn", "Verlust"], v == null ? "" : v < 0 ? "Verlust" : "Gewinn")}
    <input name="amount" inputmode="decimal" placeholder="„Gewinn/Verlust“ aus XTB in Euro" aria-label="Gewinn oder Verlust aus XTB in Euro" value="${v == null ? "" : String(Math.abs(v)).replace(".", ",")}">
    <h3>Was lief falsch?</h3>${chips("error", ERRORS, t.error)}
    ${buttons("Speichern")}`, async (f) => {
    const a = parseNum(f.get("amount"));
    if (!f.get("sign")) throw new Error("Bitte Gewinn oder Verlust wählen.");
    if (a == null) throw new Error("Bitte den Betrag als Zahl eingeben, zum Beispiel 42,50.");
    if (!f.get("error")) throw new Error("Bitte einen Fehler oder „Kein Fehler“ wählen.");
    const done = { ...t, profit_eur: f.get("sign") === "Verlust" && a ? -a : a, error: f.get("error"), close_time: t.close_time || new Date().toISOString() };
    await store(done, "ende");
    return () => openDetail(done);   // danach alle Bilder zeigen
  });
}
async function openDetail(t) {
  openForm(`<h2>${head(t)}</h2><p class="muted">${when(t.open_time)}${t.close_time ? ` bis ${when(t.close_time)}` : " · offen"}</p>
    <p>${t.close_time ? `<b class="${cls(t.profit_eur)}">${euro(t.profit_eur)}</b> · ${esc(t.error)}<br>` : ""}Grund: ${esc(t.reason)}${t.notes ? `<br>${esc(t.notes)}` : ""}</p>
    <div id="imgs"><p class="muted">Bilder laden …</p></div>
    <div class="row"><button type="button" id="cancel">Schließen</button><button type="button" id="edit">${t.close_time ? "Ergebnis ändern" : "Trade beenden"}</button><button type="button" id="del" class="danger">Löschen</button></div>`, null);
  $("#edit").onclick = () => { $("#dlg").close(); openFinish(t); };
  $("#del").onclick = async () => {
    if (!confirm("Diesen Trade mit Bildern endgültig löschen?")) return;
    try { await api(`trades/${encodeURIComponent(t.id)}`, { method: "DELETE" }); } catch (e) { alert(e.message); return; }
    TRADES = TRADES.filter((x) => x.id !== t.id); localStorage.setItem(LS.state, JSON.stringify(TRADES)); $("#dlg").close(); render();
  };
  const box = $("#imgs");
  try {
    const { images } = await api(`images/${encodeURIComponent(t.id)}`);
    box.innerHTML = images.map((i) => `<h3>${i.kind === "ende" ? "Ende" : "Einstieg"}</h3><img alt="Chart beim ${i.kind === "ende" ? "Ende" : "Einstieg"}" src="data:image/jpeg;base64,${esc(i.data)}">`).join("");
    if (images.some((i) => i.kind === "einstieg")) return;
    // Startbild fehlt (zum Beispiel nachgetragener Trade): hier ergänzen
    box.insertAdjacentHTML("afterbegin", `<h3>Einstieg</h3>${photo("Chart vom Start ergänzen")}<p class="err" role="alert"></p>`);
    $(".photo input", box).onchange = async (ev) => {
      const file = ev.target.files[0], txt = $(".photo span", box), err = $(".err", box); if (!file) return;
      err.textContent = ""; txt.textContent = "Speichert …";
      try { IMG = await shrink(file); await store(t, "einstieg"); $("#dlg").close(); render(); openDetail(t); }
      catch { txt.textContent = "Chart vom Start ergänzen"; ev.target.value = ""; err.textContent = "Das Bild konnte nicht gespeichert werden. Bitte noch einmal versuchen."; }
    };
  } catch { box.innerHTML = `<p class="err">Bilder konnten nicht geladen werden.</p>`; }
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
document.addEventListener("visibilitychange", () => { if (!document.hidden && KEY && !$("#dlg").open) load(); });
load();
