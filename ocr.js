"use strict";
// Liest XTB-Screenshots direkt auf dem Gerät aus (Tesseract, liegt in ocr/). Es wird kein Bild an einen Dienst geschickt.
//   readShot(datei, "einstieg") → { name, direction, entry, stop, target, stop_eur, target_eur }
//   readShot(datei, "ende")     → { name, profit, entry, exit, stop, target, start_at, end_at }
// Nicht Erkanntes fehlt im Ergebnis; die Felder im Formular bleiben dann leer.
const OCR = new URL("./ocr/", location.href).href;
let WORKER = null;
function ocrWorker() {   // erst beim Öffnen eines Formulars laden, danach wiederverwenden
  WORKER ||= (async () => {
    if (!window.Tesseract) await new Promise((ok, no) => {
      const s = document.createElement("script"); s.src = `${OCR}tesseract.min.js`; s.onload = ok; s.onerror = () => { s.remove(); no(new Error("Texterkennung fehlt")); }; document.head.append(s);
    });
    return Tesseract.createWorker("eng", 1, { workerPath: `${OCR}worker.min.js`, corePath: `${OCR}tesseract-core-simd-lstm.wasm.js`, langPath: OCR.replace(/\/$/, ""), workerBlobURL: false });
  })().catch((e) => { WORKER = null; throw e; });
  return WORKER;
}
// Ausschnitt vergrößern und in dunkle Schrift auf hellem Grund umwandeln
function crop(im, x, y, w, h, k) {
  const cv = document.createElement("canvas"), pad = 12;
  cv.width = Math.round(w * k) + 2 * pad; cv.height = Math.round(h * k) + 2 * pad;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#000"; g.fillRect(0, 0, cv.width, cv.height); g.imageSmoothingQuality = "high";
  g.drawImage(im, x, y, w, h, pad, pad, cv.width - 2 * pad, cv.height - 2 * pad);
  const d = g.getImageData(0, 0, cv.width, cv.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - Math.max(p[i], p[i + 1], p[i + 2]);
  g.putImageData(d, 0, 0);
  return cv;
}
async function text(cv, psm, chars = "") {
  const w = await ocrWorker();
  await w.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: chars });
  return (await w.recognize(cv)).data.text;
}
// Chart: 28.170,0 oder 49.720 (Punkt = Tausender). Der letzte Trenner mit genau drei Ziffern dahinter ist ein Tausenderpunkt;
// ein übersehenes Komma (27.5194) wird ergänzt.
function chartNum(s) {
  const m = s.replace(/\s/g, "").match(/\d[\d.,]*\d|\d/); if (!m) return null;
  const p = m[0].replace(/\.(\d{3})(\d{1,2})$/, ".$1,$2").split(/[.,]/), last = p.length > 1 && p.at(-1).length !== 3 ? p.pop() : "";
  return { v: Number(p.join("") + (last ? `.${last}` : "")), dec: last.length };
}
// Übersicht: 27 943.6 (Punkt = Komma)
function viewNum(s) {
  const m = (s || "").replace(/[—–−]/g, "-").match(/([+-]?)\s*(\d[\d ]*(?:[.,]\s?\d+)?)/);
  return m ? Number(m[1].replace("+", "") + m[2].replace(/ /g, "").replace(",", ".")) : null;
}
// Farbton in Grad, −1 bei Grau oder zu dunkel. Orange = Stop-Loss, Blaugrün = Ziel (das Volumenprofil liegt bei etwa 187 Grad)
function hue(r, g, b) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (mx < 75 || d < 45) return -1;
  return 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
}
const COLORS = { stop: [22, 48], target: [154, 178] };
// Sucht umrandete Kästchen einer Farbe: zwei waagerechte Kanten mit gleichem Anfang und Ende
function boxes(px, W, H, S, [lo, hi]) {
  const on = new Uint8Array(W * H), groups = [], near = (a, b) => Math.abs(a.x0 - b.x0) < S * 0.02 && Math.abs(a.x1 - b.x1) < S * 0.02;
  for (let i = 0, p = 0; i < on.length; i++, p += 4) { const h = hue(px[p], px[p + 1], px[p + 2]); on[i] = h >= lo && h <= hi ? 1 : 0; }
  for (let y = 0; y < H - 1; y++) {
    let x0 = -1, gap = 0;
    for (let x = Math.round(W * 0.4); x <= W; x++) {
      if (x < W && (on[y * W + x] || on[(y + 1) * W + x])) { if (x0 < 0) x0 = x; gap = 0; continue; }
      if (x0 < 0 || (++gap < 12 && x < W)) continue;
      const r = { x0, x1: x - gap, y0: y, y1: y + 1 };
      if (r.x1 - x0 > S * 0.042 && r.x1 - x0 < S * 0.24) {
        const q = groups.find((o) => y - o.y1 <= 1 && near(o, r));
        if (q) q.y1 = y + 1; else groups.push(r);
      }
      x0 = -1; gap = 0;
    }
  }
  // Gefüllte Kästchen (gezeichnete Position) ausschließen: innen muss der Rand frei sein
  const hollow = (a, y) => { let n = 0; for (let x = a.x0; x < a.x1; x++) n += on[y * W + x]; return n < (a.x1 - a.x0) * 0.5; };
  const out = [];
  for (const a of groups) for (const b of groups) {
    const h = b.y0 - a.y1;
    if (h > S * 0.0135 && h < S * 0.027 && near(a, b) && hollow(a, a.y1 + 3) && hollow(a, b.y0 - 3)) out.push({ x: Math.min(a.x0, b.x0), y: a.y1 + 1, w: Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0), h });
  }
  return out.sort((a, b) => b.w - a.w);
}
async function readChart(im, W0, H0) {
  const out = {}, S = 1600, k = S / Math.max(W0, H0), W = Math.round(W0 * k), H = Math.round(H0 * k);
  const top = await text(crop(im, W0 * 0.1, 0, W0 * 0.75, Math.min(H0, W0) * 0.14, 1.5 * k), 11);
  const title = top.split("\n").map((l) => l.match(/^\W*(.{2,40}?)\s*[-–—·•.:]\s*(?:\d{1,3}\s?[a-zA-Z]{0,3}|[a-zA-Z])\s*[-–—·•.:]/)).find(Boolean);
  if (title) out.name = title[1].trim();
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data, got = {};
  for (const kind of ["stop", "target"]) {
    for (const b of boxes(px, W, H, S, COLORS[kind])) {
      const price = b.x + b.w > W * 0.88 && b.w < S * 0.09;   // Kästchen an der Preisachse, sonst Kästchen mit Eurobetrag
      if (b.x + b.w > W * 0.88 && (!price || b.h > S * 0.0225)) continue;
      if (price ? got[kind]?.price : got[kind]?.eur != null || b.w < S * 0.1) continue;
      const m = 7, t = await text(crop(im, (b.x + m) / k, b.y / k, (b.w - 2 * m) / k, b.h / k, 2.2 * k), 7, price ? "0123456789.," : "");
      if (price) { const n = chartNum(t); if (n && /\d.*\d/.test(t)) (got[kind] ||= {}).price = n; continue; }
      const e = t.replace(/[—–−]/g, "-").match(/([+-])\s*(\d[\d., ]*\d)\s*E|(\d[\d., ]*[.,]\s?\d{2})\s*E/);
      if (e) (got[kind] ||= {}).eur = (e[1] === "-" || (!e[1] && kind === "stop") ? -1 : 1) * Number((e[2] || e[3]).replace(/\D/g, "")) / 100;   // immer zwei Nachkommastellen
    }
  }
  const s = got.stop, t = got.target;
  if (s?.price) out.stop = s.price.v;
  if (t?.price && !(s?.price && Math.max(t.price.v / s.price.v, s.price.v / t.price.v) > 3)) out.target = t.price.v;   // sonst verlesen
  // Eurobeträge an den Linien. Steht der Stop-Loss schon im Gewinn, ist er nicht mehr der anfängliche
  if (out.stop && s.eur < 0) out.stop_eur = s.eur;
  if (out.target && t.eur > 0) out.target_eur = t.eur;
  if (out.stop && out.target && out.stop !== out.target) {
    out.direction = t.price.v > s.price.v ? "long" : "short";
    // Der Einstieg folgt aus den beiden Kursen und ihren Eurobeträgen (Gewinn wächst gleichmäßig mit dem Kurs)
    if (s.eur != null && t.eur > s.eur) out.entry = Number(((t.eur * s.price.v - s.eur * t.price.v) / (t.eur - s.eur)).toFixed(Math.max(s.price.dec, t.price.dec)));
  }
  return out;
}
async function readView(im, W0, H0) {
  const raw = await text(crop(im, 0, H0 * 0.06, W0, H0 * 0.94, 1500 / W0), 6);
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean), out = {};
  const val = (re) => { const l = lines.find((x) => re.test(x)); return l ? viewNum(l.replace(re, "")) : null; };
  const put = (key, v) => { if (v != null && isFinite(v)) out[key] = v; };
  put("profit", val(/^\W*Gewinn\s*\/\s*Verlust/i));
  put("entry", val(/^.*ffnungspreis/i)); put("exit", val(/^.*Schlusskurs/i));
  put("stop", val(/^.*Stop\s*Loss/i)); put("target", val(/^.*Take\s*Profit/i));
  // Kurse haben alle gleich viele Nachkommastellen: ein übersehener Punkt (275194 statt 27519.4) lässt sich so ergänzen
  const keys = ["entry", "exit", "stop", "target"], dec = (v) => (String(v).split(".")[1] || "").length, most = Math.max(...keys.map((x) => dec(out[x] ?? 0)));
  const ref = keys.map((x) => out[x]).find((v) => v != null && dec(v));
  for (const x of keys) if (out[x] != null && ref && !dec(out[x]) && out[x] / ref > 5) out[x] = Number((out[x] / 10 ** most).toFixed(most));
  const rest = lines.slice(Math.max(0, lines.findIndex((l) => /Schlusskurs|ffnungspreis/i.test(l)))).join(" ");
  const days = [...rest.matchAll(/(\d{2})[.,]\s?(\d{2})[.,]\s?(20\d{2})/g)];
  days.slice(0, 2).forEach((d, i) => {
    const h = rest.slice(d.index + d[0].length, days[i + 1]?.index).match(/\b([01]\d|2[0-3])[:.]([0-5]\d)\b/);
    if (h) out[i ? "end_at" : "start_at"] = new Date(+d[3], d[2] - 1, +d[1], +h[1], +h[2]).toISOString();
  });
  const c = lines.findIndex((l) => /^\W*CFD\W*$/.test(l)), sub = lines.find((l) => /\bCFD\b/.test(l) && l.length > 8);
  if (c > 0) out.name = lines[c - 1].replace(/[^\w&.\- äöüÄÖÜ]/g, "").trim();
  else if (sub) out.name = sub.replace(/^[^,]*,\s*/, "").replace(/\W*CFD\W*$/, "").trim();
  return out;
}
async function readShot(file, kind) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    return await (kind === "ende" ? readView : readChart)(im, im.naturalWidth, im.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}
