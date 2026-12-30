"use strict";
// Trading-Journal: Trade mit Screenshot und Grund anlegen, danach Ergebnis und Fehler antippen. Kurse und Zeiten liest ocr.js aus den Bildern.
const $ = (s, el = document) => el.querySelector(s);
const opt = (s) => $(s) || {};   // fehlt in einer älteren, zwischengespeicherten Seite: App muss trotzdem starten
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS = { key: "pbd_key", user: "pbd_user", state: "journal_state", imgs: "journal_imgs", strat: "journal_strategie" };
const API = "https://yeksfznkywqxqvhirenw.supabase.co/functions/v1/pbd-api"; // Supabase Edge Function
const STRAT_API = API.replace("pbd-api", "pbd-strategie");   // mitlaufende Strategie, nur lesen
// Auswahlknöpfe: hier ändern, wenn andere Begriffe gewünscht sind
const MARKETS = ["Aktie", "DAX", "S&P 500", "Nasdaq", "Dow", "Nikkei", "Hang Seng", "Gold", "Andere"];
const REASONS = ["Ausbruch", "Rücksetzer im Trend", "Umkehr", "Sonstiges"];
const NO_ERROR = "Kein Fehler";
const ERRORS = [NO_ERROR, "Kein Plan", "Falscher Einstieg", "Stop-Loss verschoben", "Zu früh raus", "Zu spät raus", "Aus Ärger"];
const OWN_ERROR = "Sonstiges";   // mit Hinweis, gespeichert als „Sonstiges: Hinweis“, zählt in der Auswertung als eine Fehlerart
const errorKind = (t) => (!t.error || ERRORS.includes(t.error) ? t.error : OWN_ERROR);
const errorHint = (t) => (errorKind(t) === OWN_ERROR ? t.error.replace(/^Sonstiges(: )?/, "") : "");
const RESULTS = ["Gewinn", "Verlust", "Break Even"];
const EVEN_EUR = 2;   // bis zu diesem Betrag schlägt die App nach dem Auslesen „Break Even“ vor
const REVIEW_EVERY = 20;

let KEY = localStorage.getItem(LS.key) || "";
let TRADES = [];
try { TRADES = JSON.parse(localStorage.getItem(LS.state) || "[]"); } catch { /* leer */ }

let IMGS = {};   // welche Bilder es gibt: { Trade: { einstieg: Stand, ende: Stand } }
try { IMGS = JSON.parse(localStorage.getItem(LS.imgs) || "{}"); } catch { /* leer */ }
let STRAT = { trades: [], images: [], stand: null };   // mitlaufende Strategie, vom Server gerechnet, in der App nur zum Ansehen
try { STRAT = JSON.parse(localStorage.getItem(LS.strat)) || STRAT; } catch { /* leer */ }
const stratImgs = () => { for (const i of STRAT.images) (IMGS[i.trade_id] ||= {})[i.kind] = i.v; };
stratImgs();
let INBOX = [];   // Bilder ohne Trade: { id, at }, eingefügt (pasted, nur auf dem Gerät) oder vom Kurzbefehl
const keep = () => { localStorage.setItem(LS.state, JSON.stringify(TRADES)); localStorage.setItem(LS.imgs, JSON.stringify(IMGS)); };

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
// start_at und end_at sind die echten Handelszeiten aus XTB, open_time und close_time die Zeitpunkte der Eingabe
const from = (t) => t.start_at || t.open_time, to = (t) => t.end_at || t.close_time;
const result = (t) => t.result || (t.profit_eur > 0 ? "Gewinn" : t.profit_eur < 0 ? "Verlust" : "Break Even");
const resCls = (t) => ({ Gewinn: "pos", Verlust: "neg" }[result(t)] || "even");
const price = (v) => v.toLocaleString("de-DE", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 5 });
const fullTime = (iso) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr";
// Chance-Risiko-Verhältnis aus Einstieg, anfänglichem Stop-Loss und Ziel
function ratio(t) {
  if (t.entry == null || t.stop == null || t.target == null) return null;
  const s = t.direction === "long" ? 1 : -1, risk = (t.entry - t.stop) * s, chance = (t.target - t.entry) * s;
  return risk > 0 && chance > 0 ? chance / risk : null;
}
// Euro am Ziel oder am anfänglichen Stop-Loss: aus dem Startbild, sonst bei beendeten Trades aus dem Ergebnis hochgerechnet
function euroAt(t, k) {
  if (t[`${k}_eur`] != null) return euro(t[`${k}_eur`]);
  const move = t.exit - t.entry, v = t.profit_eur / move * (t[k] - t.entry);
  return t[k] != null && t.profit_eur && Math.sign(t.profit_eur) === Math.sign(move) * (t.direction === "long" ? 1 : -1) && isFinite(v) ? `etwa ${euro(Math.round(v))}` : null;
}
// Balken wie die Zahlen darunter: links bis zum Ziel, rechts bis zum Stop-Loss, geteilt am Einstieg. Die helle Marke zeigt den Ausstieg.
function scale(t, rr) {
  if (rr == null) return "";
  const at = t.exit == null ? null : Math.min(100, Math.max(0, 100 * (t.target - t.exit) / (t.target - t.stop)));
  return `<span class="scale" aria-hidden="true"><i class="chance" style="flex:${rr}"></i><i class="risk" style="flex:1"></i>${at == null ? "" : `<i class="at" style="left:${at}%"></i>`}</span>`;
}
// Die drei wichtigsten Zahlen vor dem Einstieg
function plan(t) {
  const rr = ratio(t), box = (l, v, k = "") => `<span><small>${l}</small><b class="${v == null ? "none" : k}">${v ?? "–"}</b></span>`;
  return `${scale(t, rr)}<span class="plan">${box("Gewinn am Ziel", euroAt(t, "target"), "pos")}${box("Verlust am Stop-Loss", euroAt(t, "stop"), "neg")}${box("Chance zu Risiko", rr == null ? null : ratioText(rr))}</span>`;
}
const ratioText = (v) => `${v.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} zu 1`;

// ---------- Server
async function api(path, opts = {}) {
  const r = await fetch(`${/^strategie$|^images\/s-/.test(path) ? STRAT_API : API}/${path}`, { ...opts, headers: { "content-type": "application/json", "x-pbd-key": KEY } });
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
  setKey(""); TRADES = []; IMGS = {}; INBOX = []; STRAT = { trades: [], images: [], stand: null }; localStorage.removeItem(LS.strat); renderStrat(); SHOTS.clear(); opt("#keyBox").hidden = true; opt("#keyOut").value = ""; localStorage.removeItem(LS.state); localStorage.removeItem(LS.imgs); if (window.caches) { await caches.delete(PICS).catch(() => {}); await caches.delete(SHOT_CACHE).catch(() => {}); } showLogin();
};

async function load() {
  if (!KEY) return showLogin();
  $("#login").hidden = true; $("nav").hidden = false;
  if ($$(".tab").every((t) => t.hidden)) showTab("journal");
  render(); $("#info").textContent = "lädt …"; const run = ++LOADS; fromDevice(run);
  try {
    const s = await api("state");
    TRADES = s.trades || []; IMGS = {}; INBOX = [...INBOX.filter((x) => x.pasted), ...(s.inbox || [])]; LOADS++; tidyDevice();
    initPush(s.push_key);
    for (const i of s.images || []) (IMGS[i.trade_id] ||= {})[i.kind] = i.v;
    stratImgs(); keep(); $("#info").textContent = ""; render(); readAhead(); preload(); if (!$("#tab-strat").hidden) loadStrat();
  } catch (e) { if (KEY) $("#info").textContent = "Keine Verbindung"; }
}

// ---------- Bilder: einmal laden, danach vom Gerät, damit sich Trades sofort öffnen
const PICS = "pbd-bilder";
const picKey = (id, kind) => `./bild/${encodeURIComponent(id)}/${kind}/${IMGS[id]?.[kind]}`;
async function pictures(id) {   // liefert { einstieg: Blob, ende: Blob }
  const kinds = Object.keys(IMGS[id] || {}), c = window.caches ? await caches.open(PICS).catch(() => null) : null, out = {};
  for (const k of kinds) { const hit = c && await c.match(picKey(id, k)); if (hit) out[k] = await hit.blob(); }
  if (kinds.every((k) => out[k])) return out;
  for (const i of (await api(`images/${encodeURIComponent(id)}`)).images) {
    out[i.kind] = await (await fetch(`data:image/jpeg;base64,${i.data}`)).blob();
    if (c && IMGS[id]?.[i.kind]) await c.put(picKey(id, i.kind), new Response(out[i.kind])).catch(() => {});
  }
  return out;
}
let preloading = false;
async function preload() {
  if (preloading) return; preloading = true;
  try { for (const t of [...TRADES].sort((a, b) => from(b).localeCompare(from(a))).slice(0, 30)) await pictures(t.id); } catch { /* beim Öffnen erneut */ }
  preloading = false;
}

// ---------- Eingang: Bilder vom Kurzbefehl
const SHOTS = new Map();   // schon geladene Bilder
const SHOT_CACHE = "pbd-eingang";   // Bilder, die sw.js schon mit der Mitteilung geladen hat, dazu der Zugang dafür
const shotCache = () => (window.caches ? caches.open(SHOT_CACHE).catch(() => null) : Promise.resolve(null));
let LOADS = 0;   // Zähler: Hat der Server schon geantwortet, zählt nur noch seine Liste
async function fromDevice(run) {   // neue Bilder sofort zeigen, ohne auf den Server zu warten
  try {
    const c = await shotCache(); if (!c) return;
    await c.put("./zugang", new Response(KEY));
    const found = [];
    for (const q of await c.keys()) {
      const id = q.url.match(/\/eingang\/([\w-]+)$/)?.[1]; if (!id) continue;
      const r = await c.match(q); if (!r) continue;
      if (!SHOTS.has(id)) SHOTS.set(id, await r.blob()); found.push({ id, at: r.headers.get("x-at") });
    }
    const fresh = found.filter((x) => !INBOX.some((y) => y.id === x.id));
    if (run !== LOADS || !fresh.length) return;
    INBOX = [...INBOX, ...fresh].sort((a, b) => (a.at < b.at ? 1 : -1)); render(); readAhead();
  } catch { /* dann vom Server */ }
}
async function tidyDevice() {   // Bilder entfernen, die es im Eingang nicht mehr gibt
  try { const c = await shotCache(); for (const q of c ? await c.keys() : []) { const id = q.url.match(/\/eingang\/([\w-]+)$/)?.[1]; if (id && !INBOX.some((x) => x.id === id)) await c.delete(q); } } catch { /* beim nächsten Start */ }
}
const SHOT_LOADS = new Map();   // laufende Abrufe, damit kein Bild doppelt lädt
async function shotBlob(id) {
  if (SHOTS.has(id)) return SHOTS.get(id);
  if (!SHOT_LOADS.has(id)) SHOT_LOADS.set(id, (async () => {
    const r = await fetch(`${API}/inbox/${id}?raw=1`, { headers: { "x-pbd-key": KEY } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Fehler ${r.status}`);
    SHOTS.set(id, await r.blob()); return SHOTS.get(id);
  })().finally(() => SHOT_LOADS.delete(id)));
  return SHOT_LOADS.get(id);
}
// Das neueste Bild schon auslesen, während es angezeigt wird. Beim Antippen sind die Werte dann da
const READS = new Map();
const readOnce = (id, kind, file) => {
  const k = `${id}|${kind}`;
  if (!READS.has(k)) { const p = readShot(file, kind); READS.set(k, p); p.catch(() => READS.delete(k)); }
  return READS.get(k);
};
async function readAhead() {
  const s = INBOX[0]; if (!s) return;
  try { const file = await shotBlob(s.id), x = await readOnce(s.id, "einstieg", file); if (x.stop == null && x.target == null) await readOnce(s.id, "ende", file); } catch { /* dann beim Öffnen */ }
}
let SHOT_URLS = [];
function renderInbox(open) {
  const box = $("#inbox"); if (!box) return; SHOT_URLS.forEach((u) => URL.revokeObjectURL(u)); SHOT_URLS = [];
  box.innerHTML = INBOX.length ? `<h3>Neues Bild</h3>${INBOX.map((s) => `<div class="box shot" data-id="${esc(s.id)}"><img alt="Screenshot"><div><small>${when(s.at)} ${s.pasted ? "eingefügt" : "gesendet"}</small>
    <button class="primary" data-new>Neuer Trade</button>${open.map((t) => `<button data-end="${esc(t.id)}">${esc(t.cfd)} ${t.direction === "long" ? "Long" : "Short"} beenden</button>`).join("")}<button class="danger" data-drop>Verwerfen</button>
    <p class="err" role="alert"></p></div></div>`).join("")}` : "";
  $$(".shot", box).forEach((el) => {
    const id = el.dataset.id, run = (fn) => async () => {
      $$("button", el).forEach((b) => (b.disabled = true)); $(".err", el).textContent = "";
      try { await fn(); } catch (e) { $(".err", el).textContent = e.message === "Load failed" || e.message === "Failed to fetch" ? "Keine Verbindung. Bitte noch einmal versuchen." : e.message; }
      $$("button", el).forEach((b) => (b.disabled = false));
    };
    shotBlob(id).then((b) => { if (!el.isConnected) return; const u = URL.createObjectURL(b); SHOT_URLS.push(u); $("img", el).src = u; }).catch(() => {});
    $("[data-new]", el).onclick = run(async () => openNew({ id, file: await shotBlob(id) }));
    $$("[data-end]", el).forEach((b) => (b.onclick = run(async () => openFinish(TRADES.find((t) => t.id === b.dataset.end), { id, file: await shotBlob(id) }))));
    $("[data-drop]", el).onclick = run(async () => { if (!confirm("Dieses Bild verwerfen?")) return; if (!INBOX.find((s) => s.id === id)?.pasted) await api(`inbox/${id}`, { method: "DELETE" }); dropShot(id); render(); });
  });
}
function dropShot(id) { INBOX = INBOX.filter((s) => s.id !== id); SHOTS.delete(id); READS.delete(`${id}|einstieg`); READS.delete(`${id}|ende`); shotCache().then((c) => c?.delete(`./eingang/${id}`)).catch(() => {}); }
// Bild aus der Zwischenablage. Der Zugriff muss direkt im Tippen starten, sonst lehnt das iPhone ihn ab
opt("#paste").onclick = async () => {
  const msg = $("#pasteMsg"), none = "Kein Bild kopiert. Beim Screenshot: Haken antippen, dann „Kopieren und löschen“."; msg.textContent = "";
  try {
    let blob = null;
    for (const item of await navigator.clipboard.read()) { const type = item.types.find((x) => x.startsWith("image/")); if (type) { blob = await item.getType(type); break; } }
    if (!blob) { msg.textContent = none; return; }
    const id = `pasted-${Date.now()}`;
    SHOTS.set(id, blob); INBOX = [{ id, at: new Date().toISOString(), pasted: true }, ...INBOX]; render();
    $("#inbox").scrollIntoView({ block: "center" });
  } catch (e) { msg.textContent = e.name === "NotAllowedError" ? "Nicht eingefügt. Tippe noch einmal und bestätige das kleine Feld „Einfügen“." : none; }
};
// Fertiger Text für „Kurzbefehl beschreiben“ (iOS 27): Das iPhone baut daraus den Kurzbefehl, auch der Code steht schon drin
const shortcutText = (key) => `Empfange Bilder aus dem Share-Sheet. Rufe dann Inhalte von der URL ${API}/inbox ab, mit Methode POST, einem Header namens x-pbd-upload mit dem Wert ${key} und der in JPEG konvertierten Kurzbefehleingabe als Datei im Haupttext. Konvertiere das Bild also vor dem Senden in JPEG. Danach keine weitere Aktion.`;
// Ändert nur den Code. „Änderung beschreiben“ verliert ihn sonst leicht (24.12.2026 passiert)
const repairText = (key) => `Setze bei „Inhalte von URL abrufen“ den Header mit dem Namen x-pbd-upload auf den Wert ${key}. Falls dieser Header fehlt, füge ihn hinzu. Lass alles andere genau so, wie es ist.`;
const makeKey = (text, ask) => async () => {
  if (!confirm(ask)) return;
  $("#keyMsg").textContent = "";
  try { $("#keyOut").value = text((await post("uploadkey", {})).key); $("#keyBox").hidden = false; } catch (e) { $("#keyMsg").textContent = e.message; }
};
opt("#keyNew").onclick = makeKey(shortcutText, "Text für einen neuen Kurzbefehl erzeugen? Ein bereits eingerichteter funktioniert danach nicht mehr.");
opt("#keyFix").onclick = makeKey(repairText, "Neuen Code erzeugen? Danach den kopierten Text im Kurzbefehl einfügen.");
opt("#keyCopy").onclick = async () => {
  try { await navigator.clipboard.writeText($("#keyOut").value); $("#keyMsg").textContent = "Kopiert."; } catch { $("#keyOut").select(); $("#keyMsg").textContent = "Bitte markieren und kopieren."; }
};

// ---------- Mitteilung „Bild ist im Journal“: kommt vom Server, Antippen öffnet immer das Journal
let PUSH_KEY = null;
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
async function pushSub(test) {
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_KEY) });
  await post("push", { sub, test });
}
function pushState(msg) {
  if (!$("#pushBox")) return;
  const p = canPush() ? Notification.permission : "none"; $("#pushBox").hidden = !PUSH_KEY; $("#pushOn").hidden = p === "denied" || p === "none";
  $("#pushOn").textContent = p === "granted" ? "Probe schicken" : "Mitteilungen erlauben";
  $("#pushMsg").textContent = msg || { granted: "Eingeschaltet. Nach „Ans Journal“ kommt eine Mitteilung, Antippen öffnet das Journal.", default: "Nach „Ans Journal“ meldet sich das Journal. Antippen öffnet es.",
    denied: "Ausgeschaltet. Einschalten: Einstellungen → Mitteilungen → Journal.", none: "Nur möglich, wenn du das Journal über das Symbol auf dem Home-Bildschirm öffnest." }[p];
}
let pushDone = false;
function initPush(key) {   // bei jedem Start: Anmeldung auffrischen, falls das iPhone sie erneuert hat
  if (!key) return;
  PUSH_KEY = key; pushState();
  if (!pushDone && canPush() && Notification.permission === "granted") { pushDone = true; pushSub(false).catch(() => { pushDone = false; }); }
}
opt("#pushOn").onclick = async () => {
  const b = $("#pushOn"); b.disabled = true;
  try {
    const p = await Notification.requestPermission();
    if (p === "granted") { pushState("Einen Moment …"); await pushSub(true); pushDone = true; pushState("Eingerichtet. Die Probe-Mitteilung sollte jetzt erscheinen."); }
    else pushState(p === "default" ? "Noch nicht erlaubt. Bitte noch einmal tippen." : "");
  } catch (e) { pushState(`Hat nicht geklappt: ${e.message}`); }
  b.disabled = false;
};

// ---------- Listen
function showTab(name) {
  $$(".tab").forEach((t) => (t.hidden = t.id !== `tab-${name}`));
  $$("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  window.scrollTo(0, 0);
  if (name === "strat") { renderStrat(); loadStrat(); }
}
$$("nav button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
const head = (t) => `<span class="dir">${t.direction === "long" ? "▲ Long" : "▼ Short"}</span> ${esc(t.cfd)}`;
function card(t) {
  const o = isOpen(t);
  return `<div class="card ${t.direction}">
    <button class="open" data-id="${esc(t.id)}"><span class="top"><b>${head(t)}</b>${o ? "" : `<b class="${resCls(t)}">${euro(t.profit_eur)}</b>`}</span>
    ${plan(t)}<span class="why"><b>${esc(t.reason)}</b>${t.notes ? ` · ${esc(t.notes)}` : ""}</span>
    <span class="sub">${when(from(t))}${o || result(t) !== "Break Even" ? "" : " · Break Even"}${t.error ? ` · ${t.error === NO_ERROR ? "kein Fehler" : esc(t.error)}` : ""}</span></button>
    ${o ? `<button class="finish" data-id="${esc(t.id)}">Trade beenden</button>` : ""}</div>`;
}
function render() {
  const s = [...TRADES].sort((a, b) => from(b).localeCompare(from(a)));
  const o = s.filter(isOpen), c = s.filter((t) => !isOpen(t));
  renderInbox(o);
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
// Break Even zählt weder als Gewinner noch als Verlierer: Quote = Gewinner / (Gewinner + Verlierer)
const quote = (c) => { const w = c.filter((t) => result(t) === "Gewinn").length, l = c.filter((t) => result(t) === "Verlust").length; return w + l ? `${Math.round(100 * w / (w + l))} %` : "–"; };
const total = (c) => c.reduce((a, t) => a + t.profit_eur, 0);
function group(c, title, key) {
  const m = new Map();
  for (const t of c) { const k = key(t) || "ohne Angabe"; m.set(k, [...(m.get(k) || []), t]); }
  const rows = [...m].map(([k, v]) => ({ k, v, s: total(v) })).sort((a, b) => a.s - b.s);
  return `<h3>${title}</h3><table><tr><th></th><th>Trades</th><th>Gewinner</th><th>Summe</th></tr>${rows.map((r) =>
    `<tr><td>${esc(r.k)}</td><td>${r.v.length}</td><td>${quote(r.v)}</td><td class="${cls(r.s)}">${euro(r.s)}</td></tr>`).join("")}</table>`;
}
function renderStats(c) {
  if (!c.length) { $("#stats").innerHTML = `<p class="muted empty">Die Auswertung erscheint nach dem ersten beendeten Trade.</p>`; return; }
  const [win, los, even] = RESULTS.map((x) => c.filter((t) => result(t) === x)), sum = total(c);
  const avg = (a) => (a.length ? euro(total(a) / a.length) : "–"), rr = c.map(ratio).filter((v) => v != null);
  const clean = c.filter((t) => t.error === NO_ERROR).length, rest = c.length % REVIEW_EVERY;
  const part = (a, k, one, many) => `<div class="${k}" style="flex:${a.length}"${a.length ? "" : " hidden"}></div>|<span class="${k}">${a.length} ${a.length === 1 ? one : many}</span>`;
  const duel = [part(win, "pos", "Gewinner", "Gewinner"), part(even, "even", "Break Even", "Break Even"), part(los, "neg", "Verlierer", "Verlierer")].map((x) => x.split("|"));
  $("#stats").innerHTML = `<p class="sum ${cls(sum)}">${euro(sum)}</p><p class="muted small">Summe aus ${c.length} ${c.length === 1 ? "beendetem Trade" : "beendeten Trades"}</p>
    <div class="duel" aria-hidden="true">${duel.map((x) => x[0]).join("")}</div><div class="duelText">${duel.map((x) => x[1]).join("")}</div>
    <div class="stats"><div><b>${quote(c)}</b><span>Gewinner ohne Break Even</span></div>
    <div><b>${rr.length ? ratioText(rr.reduce((x, y) => x + y, 0) / rr.length) : "–"}</b><span>Chance-Risiko-Verhältnis im Schnitt</span></div>
    <div><b class="pos">${avg(win)}</b><span>Gewinn im Schnitt</span></div><div><b class="neg">${avg(los)}</b><span>Verlust im Schnitt</span></div>
    <div><b>${Math.round(100 * clean / c.length)} %</b><span>ohne Fehler</span></div><div><b>${even.length}</b><span>Break Even</span></div></div>
    <p class="muted small">${rest === 0 ? `${c.length} Trades erreicht: Zeit für eine Auswertung mit Claude.` : `Noch ${REVIEW_EVERY - rest} Trades bis zur nächsten Auswertung mit Claude. Einzelne Zeilen mit wenigen Trades sagen noch nichts aus.`}</p>
    ${group(c, "Fehler", errorKind)}${group(c, "Einstiegsgrund", (t) => t.reason)}${group(c, "Markt", (t) => t.cfd)}${group(c, "Uhrzeit des Einstiegs", (t) => slot(from(t)))}`;
}

// ---------- Strategie: läuft automatisch mit, getrennt von den eigenen Trades
const day = (iso) => new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
const STRAT_STEP = 30; let stratShow = STRAT_STEP;
async function loadStrat() {
  try {
    STRAT = await api("strategie"); stratImgs(); renderStrat();
    try { localStorage.setItem(LS.strat, JSON.stringify(STRAT)); } catch { /* Speicher voll: beim nächsten Mal neu laden */ }
  } catch { if (KEY && !STRAT.trades.length) $("#strat").innerHTML = `<p class="muted empty">Keine Verbindung.</p>`; }
}
const stratPlan = (t) => { const box = (l, v, k = "") => `<span><small>${l}</small><b class="${k}">${v}</b></span>`; return `<span class="plan">${box("Einstieg", price(t.entry))}${box("Stop-Loss", price(t.stop), "neg")}${box("Ausstieg", isOpen(t) ? "läuft" : price(t.exit))}</span>`; };
const stratCard = (t) => `<div class="card long"><button class="open" data-id="${esc(t.id)}"><span class="top"><b>${head(t)}</b>${isOpen(t) ? `<b class="even">läuft</b>` : `<b class="${resCls(t)}">${euro(t.profit_eur)}</b>`}</span>
  ${stratPlan(t)}<span class="why"><b>${esc(t.reason)}</b></span><span class="sub">${when(t.open_time)}${isOpen(t) ? "" : ` · ${esc(t.exit_reason)}`}</span></button></div>`;
function renderStrat() {
  const s = [...STRAT.trades].sort((a, b) => b.open_time.localeCompare(a.open_time)), o = s.filter(isOpen), c = s.filter((t) => !isOpen(t)), el = $("#strat");
  if (!s.length) { el.innerHTML = `<p class="muted empty">Noch keine Trades der Strategie.</p>`; return; }
  const win = c.filter((t) => t.profit_eur > 0), los = c.filter((t) => t.profit_eur < 0), sum = total(c), avg = (a) => (a.length ? euro(total(a) / a.length) : "–");
  let run = 0, top = 0, dip = 0;   // größter Rückgang vom bisherigen Höchststand, in Reihenfolge der Ausstiege
  for (const t of [...c].sort((a, b) => a.close_time.localeCompare(b.close_time))) { run += t.profit_eur; top = Math.max(top, run); dip = Math.max(dip, top - run); }
  const box = (v, l, k = "") => `<div><b class="${k}">${v}</b><span>${l}</span></div>`;
  el.innerHTML = `<p class="sum ${cls(sum)}">${euro(sum)}</p><p class="muted small">Summe aus ${c.length} beendeten Trades seit 19.11.2026 bei 50 € Risiko je Trade${STRAT.stand ? `. Gerechnet bis ${day(STRAT.stand)}` : ""}</p>
    <div class="stats">${box(quote(c), "Trefferquote")}${box(los.length ? (total(win) / -total(los)).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–", "Gewinnfaktor")}
    ${box(avg(win), "Gewinn im Schnitt", "pos")}${box(avg(los), "Verlust im Schnitt", "neg")}${box(euro(-dip), "größter Rückgang")}${box(c.length, "beendete Trades")}</div>
    <p class="muted small">Papierhandel mit Kursen von Dukascopy, nicht von XTB. Spread und Haltekosten sind abgezogen. Neue Trades kommen nach US-Börsenschluss.</p>
    ${o.length ? `<h3>Offen</h3>${o.map(stratCard).join("")}` : ""}<h3>Beendet</h3>${c.slice(0, stratShow).map(stratCard).join("")}
    ${c.length > stratShow ? `<button id="stratMore" class="big">Mehr anzeigen</button>` : ""}${group(c, "Markt", (t) => t.cfd)}${group(c, "Ausstieg", (t) => t.exit_reason)}`;
  $$(".card .open", el).forEach((b) => (b.onclick = () => openStrat(STRAT.trades.find((t) => t.id === b.dataset.id))));
  if ($("#stratMore")) $("#stratMore").onclick = () => { stratShow += STRAT_STEP; renderStrat(); };
}
function openStrat(t) {
  const row = (l, v) => `<div><dt>${l}</dt><dd>${v}</dd></div>`;
  openForm(`${bar("Trade der Strategie")}<p class="lead long"><span>${head(t)}</span></p>
    <div class="main"><p class="res"><small>Ergebnis</small>${isOpen(t) ? `<b class="even">läuft</b>` : `<b class="${resCls(t)}">${euro(t.profit_eur)}</b><span>${result(t)}</span>`}</p>${stratPlan(t)}
    <p class="say"><small>Einstiegsgrund</small>${esc(t.reason)}</p><p class="say"><small>Ausstiegsregel</small>${esc(t.rule)}, vorher Stop-Loss</p></div>
    ${thumbs(t)}<p class="err" id="imgErr" role="alert"></p>
    <h3 class="rest">Weitere Angaben</h3><dl>${row("Von", fullTime(t.open_time))}${row("Bis", isOpen(t) ? "läuft noch" : fullTime(t.close_time))}${isOpen(t) ? "" : row("Dauer", span(t.open_time, t.close_time)) + row("Beendet durch", esc(t.exit_reason))}${row("Risiko", euro(-t.stop_eur).slice(1))}</dl>`, null);
  showPics(t);
}

// ---------- Formulare
const chips = (name, list, val) => `<fieldset class="chips">${list.map((x) =>
  `<label><input type="radio" name="${name}" value="${esc(x)}" ${x === val ? "checked" : ""}><span>${esc(x)}</span></label>`).join("")}</fieldset>`;
const photo = (label) => `<label class="photo"><input type="file" name="img" accept="image/*"><img alt="" hidden><span>${label}</span></label>`;
const buttons = (save) => `<p class="err" id="formErr" role="alert"></p><div class="row"><button type="button" id="cancel">Abbrechen</button><button type="submit" class="primary">${save}</button></div>`;
const bar = (title) => `<div class="bar"><button type="button" id="back" aria-label="Zurück"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5m6-7-7 7 7 7"/></svg></button><h2>${title}</h2></div>`;
const field = (name, label, v, type) => `<label class="field"><span>${label}</span><input name="${name}" ${type === "time" ? 'type="datetime-local"' : 'inputmode="decimal" autocomplete="off"'} value="${esc(v)}"></label>`;
const num = (v) => (v == null ? "" : String(v).replace(".", ","));
const local = (iso) => { if (!iso) return ""; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const comment = (t) => `<h3>Kommentar</h3><textarea name="notes" rows="3" maxlength="2000" placeholder="Freiwillig: Was ist dir aufgefallen?" aria-label="Kommentar">${esc(t?.notes)}</textarea>`;
// Zahlenfelder lesen: leer = keine Angabe, sonst muss es eine Zahl sein
function numbers(f, names) {
  const o = {};
  for (const [k, label] of Object.entries(names)) {
    const raw = String(f.get(k) ?? "").trim(); o[k] = raw ? parseNum(raw) : undefined;
    if (o[k] === null) throw new Error(`${label}: bitte als Zahl eingeben, zum Beispiel 647,99.`);
  }
  return o;
}
const setField = (name, v) => { const e = $(`#form [name=${name}]`); if (e && v != null && v !== "") e.value = v; };
const pick = (name, v) => { const e = $$(`#form [name=${name}]`).find((x) => x.value === v); if (e) { e.checked = true; e.dispatchEvent(new Event("change")); } };
// Name aus dem Bild einem Markt zuordnen
function market(name) {
  const n = name.trim(), u = n.toUpperCase().replace(/O(?=[O\d]|$)/g, "0");
  const known = [[/^US\s?100|^NASDAQ/, "Nasdaq"], [/^US\s?500|^S&P/, "S&P 500"], [/^US\s?30|^D[O0]W/, "Dow"], [/^(DE|GER)\s?[34]0|^DAX/, "DAX"], [/^G[O0]LD|^XAU/, "Gold"],
    [/^(JP|JAP|JPN)\s?225|^NIKKEI/, "Nikkei"], [/^HK(\.|\s?\d|$)|^HANG\s?SENG|^HSI$/, "Hang Seng"]].find(([re]) => re.test(u));
  if (known) return { cfd: known[1], other: "" };
  return { cfd: /^[A-Z]{2,}\d|^(OIL|SILVER|NATGAS|VIX|BITCOIN|[A-Z]{6}$)/.test(n) ? "Andere" : "Aktie", other: n };
}
let USED = null;   // Bild aus dem Eingang, das im offenen Formular steckt
let IMG = null, onSave = null, onRead = null, READING = null;
function openForm(html, save, read = null) {   // read = { kind, fill }: Bild auslesen und Felder ausfüllen
  IMG = null; USED = null; onSave = save; onRead = read; READING = null;
  if (read) ocrWorker().catch(() => {});   // Texterkennung schon vorbereiten
  const f = $("#form"); f.innerHTML = html;
  $("#back").onclick = () => $("#dlg").close();
  if ($("#cancel")) $("#cancel").onclick = () => $("#dlg").close();
  const inp = $(".photo input", f);
  if (inp) inp.onchange = () => { if (inp.files[0]) usePhoto(inp.files[0]); };
  $("#dlg").showModal(); $("#dlg").scrollTop = 0;
}
// Tastatur: Das iPhone verkleinert nur den sichtbaren Bereich, nicht das Fenster. Darum das Formular anpassen und das aktive Feld hochschieben.
const VV = window.visualViewport;
function fitKeyboard(ev) {
  const d = $("#dlg"), e = document.activeElement, open = d.open && VV.scale < 1.05 && window.innerHeight - VV.height > 120;
  d.style.height = open ? `${VV.height}px` : ""; d.style.marginTop = open ? `${VV.offsetTop}px` : "";
  if (!open || ev?.type === "scroll" || !e?.matches("#form textarea, #form input:not([type=radio]):not([type=file])")) return;
  const a = e.getBoundingClientRect(), top = $("#form .bar").getBoundingClientRect().bottom, end = d.getBoundingClientRect().bottom;
  if (a.top < top + 30 || a.bottom > end - 12) d.scrollTop += (a.top + a.bottom) / 2 - (top + end) / 2;
}
if (VV) { VV.addEventListener("resize", fitKeyboard); VV.addEventListener("scroll", fitKeyboard); $("#dlg").addEventListener("focusin", () => { fitKeyboard(); setTimeout(fitKeyboard, 400); }); $("#dlg").addEventListener("close", () => fitKeyboard()); }
async function usePhoto(file, id = null) {   // id: Bild kommt aus dem Eingang
  const f = $("#form"); $("#formErr").textContent = "";
  try {
    IMG = await shrink(file); USED = id;
    const im = $(".photo img", f); im.src = IMG; im.hidden = false; $(".photo span", f).textContent = "Anderes Bild wählen";
    if (onRead) readInto(file, id);
  } catch { IMG = null; USED = null; $("#formErr").textContent = "Das Bild konnte nicht gelesen werden."; }
}
function readInto(file, id) {
  const out = $("#read"), { kind, fill } = onRead, job = (async () => {
    out.className = "read busy"; out.textContent = "Bild wird ausgelesen …";
    let msg;
    try { const x = await (id ? readOnce(id, kind, file) : readShot(file, kind)); if (READING !== job) return; msg = fill(x); }
    catch { msg = "Das Auslesen hat nicht geklappt. Bitte die Felder selbst ausfüllen."; }
    if (READING === job && out.isConnected) { out.className = "read"; out.textContent = msg; }
  })();
  READING = job;
}
$("#form").onsubmit = async (ev) => {
  ev.preventDefault();
  const b = $("#form button[type=submit]");
  $("#formErr").textContent = ""; b.disabled = true; const txt = b.textContent; b.textContent = "Speichert …";
  try { await READING; const next = await onSave(new FormData($("#form"))); $("#dlg").close(); render(); if (next) next(); } catch (e) { if ($("#formErr")) $("#formErr").textContent = e.message === "Failed to fetch" || e.message === "Load failed" ? "Keine Verbindung. Bitte noch einmal speichern." : e.message; }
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
  const img = IMG, used = USED, r = await post("trade", { trade: t, image: img ? { kind, data: img.split(",")[1] } : null, inbox: used });
  if (used) dropShot(used);
  TRADES = [t, ...TRADES.filter((x) => x.id !== t.id)];
  if (img) {
    (IMGS[t.id] ||= {})[kind] = r.v;
    if (window.caches) await caches.open(PICS).then(async (c) => c.put(picKey(t.id, kind), new Response(await (await fetch(img)).blob()))).catch(() => {});
  }
  keep();
}
const PRICES = { entry: "Einstieg", stop: "Stop-Loss", target: "Ziel" };
const EUROS = { target_eur: "Gewinn am Ziel in Euro", stop_eur: "Verlust am Stop-Loss in Euro" };
const euroFields = (t) => Object.entries(EUROS).map(([k, l]) => field(k, l, t[k] == null ? "" : num(Math.abs(t[k])))).join("");
function euros(f) { const o = numbers(f, EUROS); if (o.stop_eur) o.stop_eur = -o.stop_eur; return o; }   // Verlust wird negativ gespeichert
const readBox = `<p id="read" class="read" role="status"></p>`;
$("#newTrade").onclick = () => openNew();
function openNew(shot) {
  const start = new Date().toISOString(), id = `t-${Date.now()}`;
  openForm(`${bar("Neuer Trade")}${photo("Screenshot vom Chart wählen")}${readBox}
    <h3>Markt</h3>${chips("cfd", MARKETS)}<label class="field" id="otherBox" hidden><span>Name</span><input name="other" placeholder="Wird aus dem Bild gelesen" maxlength="40" autocomplete="off"></label>
    <h3>Richtung</h3>${chips("direction", ["Long", "Short"])}
    <h3>Kurse</h3><div class="grid three">${Object.entries(PRICES).map(([k, l]) => field(k, l, "")).join("")}</div><div class="grid">${euroFields({})}</div>
    <h3>Warum steigst du ein?</h3>${chips("reason", REASONS)}${comment()}${buttons("Speichern")}`, async (f) => {
    const own = ["Aktie", "Andere"].includes(f.get("cfd")), cfd = own ? String(f.get("other")).trim() : f.get("cfd");
    if (!cfd) throw new Error(own ? "Bitte den Namen eintragen." : "Bitte den Markt wählen.");
    if (!f.get("direction")) throw new Error("Bitte Long oder Short wählen.");
    if (!f.get("reason")) throw new Error("Bitte einen Grund wählen.");
    if (!IMG) throw new Error("Bitte den Screenshot vom Chart wählen.");
    await store({ id, cfd, direction: f.get("direction").toLowerCase(), reason: f.get("reason"), notes: String(f.get("notes")).trim(), open_time: start, ...numbers(f, PRICES), ...euros(f) }, "einstieg");
  }, { kind: "einstieg", fill: (x) => {
    if (x.name) { const m = market(x.name); pick("cfd", m.cfd); $("#form [name=other]").value = m.other; }
    if (x.direction) pick("direction", x.direction === "long" ? "Long" : "Short");
    for (const k in PRICES) $(`#form [name=${k}]`).value = num(x[k]);
    for (const k in EUROS) $(`#form [name=${k}]`).value = x[k] == null ? "" : num(Math.abs(x[k]));
    const miss = [!x.name && "Markt", ...Object.entries({ ...PRICES, ...EUROS }).map(([k, l]) => x[k] == null && l)].filter(Boolean);
    return miss.length ? `Nicht erkannt: ${miss.join(", ")}. Bitte ergänzen, falls bekannt.` : "Ausgelesen. Bitte kurz prüfen.";
  } });
  $$("#form [name=cfd]").forEach((r) => (r.onchange = () => { $("#otherBox").hidden = !["Aktie", "Andere"].includes(r.value); }));
  if (shot) usePhoto(shot.file, shot.id);
}
function openFinish(t, shot) {
  const v = t.profit_eur, own = errorKind(t) === OWN_ERROR;
  openForm(`${bar(t.close_time ? "Ergebnis ändern" : "Trade beenden")}<p class="lead ${t.direction}"><span>${head(t)}</span></p>
    ${photo(IMGS[t.id]?.ende ? "Neue XTB-Übersicht wählen" : "XTB-Übersicht vom Ende wählen")}${readBox}
    <h3>Ergebnis</h3>${chips("result", RESULTS, v == null ? "" : result(t))}
    ${field("amount", "„Gewinn/Verlust“ aus XTB in Euro", v == null ? "" : num(result(t) === "Break Even" ? v : Math.abs(v)))}
    <h3>Zeiten und Kurse</h3><div class="grid">${field("start_at", "Von", local(from(t)), "time")}${field("end_at", "Bis", local(to(t) || new Date().toISOString()), "time")}
    ${field("entry", "Einstieg", num(t.entry))}${field("exit", "Ausstieg", num(t.exit))}${field("stop", "Stop-Loss am Anfang", num(t.stop))}${field("stop_end", "Stop-Loss am Ende", num(t.stop_end))}${field("target", "Ziel", num(t.target))}<span></span>${euroFields(t)}</div>
    <h3>Was lief falsch?</h3>${chips("error", [...ERRORS, OWN_ERROR], errorKind(t))}<label class="field" id="errorBox" ${own ? "" : "hidden"}><span>Hinweis</span><input name="errorText" placeholder="Zum Beispiel: Spread nicht einberechnet" maxlength="80" autocomplete="off" value="${esc(errorHint(t))}"></label>${comment(t)}${buttons("Speichern")}`, async (f) => {
    const res = f.get("result"), raw = String(f.get("amount")).trim().replace(/[−–]/g, "-"), a = raw ? parseNum(raw.replace(/^[+-]/, "")) : null;
    if (!res) throw new Error("Bitte Gewinn, Verlust oder Break Even wählen.");
    if (a == null && (raw || res !== "Break Even")) throw new Error("Bitte den Betrag als Zahl eingeben, zum Beispiel 42,50.");
    const hint = String(f.get("errorText")).trim(), error = f.get("error") === OWN_ERROR ? `${OWN_ERROR}: ${hint}` : f.get("error");
    if (!error) throw new Error("Bitte einen Fehler oder „Kein Fehler“ wählen.");
    if (f.get("error") === OWN_ERROR && !hint) throw new Error("Bitte beim Hinweis kurz beschreiben, was falsch lief.");
    const minus = res === "Verlust" || (res === "Break Even" && raw.startsWith("-"));
    const time = (k) => (f.get(k) ? new Date(f.get(k)).toISOString() : undefined);
    if (time("start_at") && time("end_at") && time("end_at") < time("start_at")) throw new Error("„Bis“ liegt vor „Von“. Bitte die Zeiten prüfen.");
    const done = { ...t, result: res, profit_eur: a ? (minus ? -a : a) : 0, error, notes: String(f.get("notes")).trim(), close_time: t.close_time || new Date().toISOString(),
      start_at: time("start_at"), end_at: time("end_at"), ...numbers(f, { ...PRICES, exit: "Ausstieg", stop_end: "Stop-Loss am Ende" }), ...euros(f) };
    await store(done, "ende");
    return () => openDetail(done);   // danach alles auf einen Blick zeigen
  }, { kind: "ende", fill: (x) => {
    if (x.profit != null) {
      const r = Math.abs(x.profit) <= EVEN_EUR ? "Break Even" : x.profit > 0 ? "Gewinn" : "Verlust";
      pick("result", r); setField("amount", num(r === "Break Even" ? x.profit : Math.abs(x.profit)));
    }
    setField("start_at", local(x.start_at)); setField("end_at", local(x.end_at));
    setField("entry", num(x.entry)); setField("exit", num(x.exit)); setField("stop_end", num(x.stop));
    if (t.target == null) setField("target", num(x.target));
    const m = x.name && market(x.name), seen = m && (m.other || m.cfd);
    if (seen && seen.toLowerCase() !== t.cfd.toLowerCase()) return `Achtung: Das Bild zeigt ${seen}, der Trade ist ${t.cfd}. Ist es das richtige Bild?`;
    const miss = [["profit", "Betrag"], ["entry", "Einstieg"], ["exit", "Ausstieg"], ["start_at", "Von"], ["end_at", "Bis"]].filter(([k]) => x[k] == null).map(([, l]) => l);
    return miss.length ? `Nicht erkannt: ${miss.join(", ")}. Bitte selbst eintragen.` : "Ausgelesen. Bitte kurz prüfen.";
  } });
  $$("#form [name=error]").forEach((r) => (r.onchange = () => { $("#errorBox").hidden = r.value !== OWN_ERROR; if (r.value === OWN_ERROR) $("#form [name=errorText]").focus(); }));
  if (shot) usePhoto(shot.file, shot.id);
}
const span = (a, b) => { const m = Math.round((new Date(b) - new Date(a)) / 60000), d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24; return [d && `${d} ${d === 1 ? "Tag" : "Tage"}`, h && `${h} ${h === 1 ? "Stunde" : "Stunden"}`, !d && `${m % 60} ${m % 60 === 1 ? "Minute" : "Minuten"}`].filter(Boolean).join(" "); };
let URLS = [];
function thumbs(t) {
  const thumb = (kind, l) => (IMGS[t.id]?.[kind] ? `<button type="button" class="thumb" data-kind="${kind}" aria-label="Bild ${l} vergrößern"><img alt=""><span>${l}</span></button>` : "");
  return `<div class="thumbs">${thumb("einstieg", "Start")}${thumb("ende", "Ende")}</div>`;
}
async function openDetail(t) {
  const have = IMGS[t.id] || {}, row = (l, v, k = "") => (v == null || v === "" ? "" : `<div><dt>${l}</dt><dd class="${k}">${v}</dd></div>`), p = (v) => (v == null ? null : price(v));
  openForm(`${bar("Trade")}<p class="lead ${t.direction}"><span>${head(t)}</span></p>
    <div class="main"><p class="res"><small>Ergebnis</small>${t.close_time ? `<b class="${resCls(t)}">${euro(t.profit_eur)}</b><span>${result(t)}</span>` : `<b class="even">läuft</b>`}</p>${plan(t)}
    <p class="say"><small>Einstiegsgrund</small>${esc(t.reason)}</p><p class="say note"><small>Kommentar</small>${t.notes ? esc(t.notes) : `<span class="muted">Kein Kommentar</span>`}</p></div>
    ${thumbs(t)}<p class="err" id="imgErr" role="alert"></p>
    <h3 class="rest">Weitere Angaben</h3><dl>${row("Was lief falsch", esc(errorKind(t)))}${row("Hinweis", esc(errorHint(t)))}${row("Von", fullTime(from(t)))}${row("Bis", t.close_time ? fullTime(to(t)) : "läuft noch")}${row("Dauer", t.close_time ? span(from(t), to(t)) : null)}
    ${row("Einstieg", p(t.entry) ?? "nicht erfasst")}${row("Ausstieg", p(t.exit))}${row("Stop-Loss", p(t.stop) ?? "nicht erfasst")}${row("Stop-Loss am Ende", t.stop_end != null && t.stop_end !== t.stop ? p(t.stop_end) : null)}${row("Ziel", p(t.target) ?? "nicht erfasst")}</dl>
    ${have.einstieg ? "" : photo("Chart vom Start ergänzen")}
    <div class="row"><button type="button" id="edit" class="primary">${t.close_time ? "Ergebnis ändern" : "Trade beenden"}</button><button type="button" id="del" class="danger">Löschen</button></div>`, null);
  $("#edit").onclick = () => { $("#dlg").close(); openFinish(t); };
  $("#del").onclick = async () => {
    if (!confirm("Diesen Trade mit Bildern endgültig löschen?")) return;
    try { await api(`trades/${encodeURIComponent(t.id)}`, { method: "DELETE" }); } catch (e) { alert(e.message); return; }
    TRADES = TRADES.filter((x) => x.id !== t.id); delete IMGS[t.id]; keep(); $("#dlg").close(); render();
  };
  const add = $(".photo input", $("#form")), err = $("#imgErr");
  if (add) add.onchange = async () => {   // Startbild fehlt (zum Beispiel nachgetragener Trade)
    const file = add.files[0], txt = $(".photo span", $("#form")); if (!file) return;
    err.textContent = ""; txt.textContent = "Speichert …";
    try {
      const x = await readShot(file, "einstieg").catch(() => ({})), add = {};   // fehlende Werte aus dem Bild ergänzen
      for (const k of ["entry", "stop", "target", "stop_eur", "target_eur"]) if (t[k] == null && x[k] != null) add[k] = x[k];
      t = { ...t, ...add }; IMG = await shrink(file); await store(t, "einstieg"); $("#dlg").close(); render(); openDetail(t); }
    catch { txt.textContent = "Chart vom Start ergänzen"; add.value = ""; err.textContent = "Das Bild konnte nicht gespeichert werden. Bitte noch einmal versuchen."; }
  };
  await showPics(t);
}
async function showPics(t) {
  const err = $("#imgErr");
  URLS.forEach((u) => URL.revokeObjectURL(u)); URLS = [];
  const box = $(".thumbs"); if (!box.children.length) return;
  try {
    const pics = await pictures(t.id); if (!box.isConnected) return;
    $$(".thumb", box).forEach((b) => {
      if (!pics[b.dataset.kind]) return b.remove();
      const u = URL.createObjectURL(pics[b.dataset.kind]); URLS.push(u);
      $("img", b).src = u; b.classList.add("ready");
      b.onclick = () => { const v = $("#view"); v.classList.remove("zoom"); $("img", v).src = u; v.showModal(); };
    });
  } catch { if (err.isConnected) err.textContent = "Bilder konnten nicht geladen werden."; }
}
$("#viewClose").onclick = () => $("#view").close();
$("#view img").onclick = () => $("#view").classList.toggle("zoom");

if ("serviceWorker" in navigator) {
  const had = !!navigator.serviceWorker.controller; let done = false;
  navigator.serviceWorker.addEventListener("message", (e) => { if (!KEY || $("#dlg").open) return; if (e.data === "neues-bild") showTab("journal"); load(); });
  navigator.serviceWorker.register("./sw.js").catch(() => {});
  // Neue Version ist fertig geladen: einmal neu starten, aber nie mitten in einer Eingabe
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !done && !$("#dlg").open && !INBOX.some((x) => x.pasted)) { done = true; location.reload(); } });
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && KEY && !$("#dlg").open) load(); });
load();
