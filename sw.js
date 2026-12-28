// Service Worker: App-Hülle offline verfügbar.
const CACHE = "pbd-v31";
const FIXED = "pbd-ocr-1";   // Texterkennung (7 MB): einmal laden, danach immer vom Gerät. Bei neuer Version Nummer erhöhen.
const KEEP = [CACHE, FIXED, "pbd-bilder"];   // pbd-bilder: Trade-Bilder, verwaltet app.js
const SHELL = ["./", "./index.html", "./ocr.js?v=31", "./app.js?v=31", "./style.css?v=31", "./fonts/titel.woff2", "./icons/kopf.webp", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Mitteilung nach dem Teilen eines Screenshots. Sie gehört zum Journal, deshalb öffnet Antippen immer die richtige App.
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* ohne Inhalt */ }
  e.waitUntil(self.registration.showNotification(d.title || "Journal", { body: d.body || "Bild ist im Journal.", tag: "bild", icon: "./icons/icon-192.png" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    if (!cs.length) return self.clients.openWindow(self.registration.scope);
    cs[0].postMessage("neues-bild"); return cs[0].focus();   // nicht neu laden: Eine Eingabe bleibt erhalten
  }));
});
// Gerät zuerst: Alle Dateien einer Version liegen zusammen im Cache, die App startet ohne Warten auf das Netz.
// Eine neue Version lädt im Hintergrund, danach lädt app.js die Seite einmal neu. API nie cachen.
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
  const key = e.request.mode === "navigate" ? "./index.html" : e.request;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(key)) || fetch(e.request, { cache: "no-cache" }).then((r) => {
    if (r.ok) c.put(key, r.clone());
    return r;
  })));
});
