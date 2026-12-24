// Service Worker: App-Hülle offline verfügbar.
const CACHE = "pbd-v24";
const FIXED = "pbd-ocr-1";   // Texterkennung (7 MB): einmal laden, danach immer vom Gerät. Bei neuer Version Nummer erhöhen.
const KEEP = [CACHE, FIXED, "pbd-bilder"];   // pbd-bilder: Trade-Bilder, verwaltet app.js
const SHELL = ["./", "./index.html", "./ocr.js?v=24", "./app.js?v=24", "./style.css?v=24", "./fonts/titel.woff2", "./icons/kopf.webp", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Netzwerk zuerst (aktuelle Version), Cache als Rückfall. API nie cachen.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // API liegt auf anderer Domain
  if (u.pathname.includes("/ocr/")) {
    e.respondWith(caches.open(FIXED).then(async (c) => {
      const hit = await c.match(e.request); if (hit) return hit;
      const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r;
    }));
    return;
  }
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {   // immer beim Server nachfragen, sonst mischt das iPhone alte und neue Dateien
    if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
});
