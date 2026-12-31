// Wakora Lab service worker: push notifications only (no caching, so app updates stay instant).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (er) { d = { title: "Something new", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Something new", { body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag, icon: "icon-192.png", badge: "icons/mono-192.png", data: { url: d.url || "./" } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil((async () => { const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if ("focus" in c) { c.postMessage({ type: "open", url }); return c.focus(); } }
    return self.clients.openWindow(url); })());
});

/* opening the app with no signal: always try the network first, and only use the saved copy when that fails. version.txt and all data are never saved */
const SHELL = "wakora-shell";
self.addEventListener("fetch", e => {
  const q = e.request; if (q.method !== "GET") return; const u = new URL(q.url), here = u.origin === location.origin, nav = q.mode === "navigate" && here && new URL(self.registration.scope).pathname === u.pathname.replace(/index\.html$/, "");
  const part = here ? /\/(app|config)\.js$|\/fonts\/\w+\.woff2$/.test(u.pathname) : /^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname);
  if (!nav && !part) return;
  e.respondWith((async () => { const key = nav ? self.registration.scope : q.url; let net;
    try { net = await fetch(q); } catch (er) { const c = await caches.open(SHELL), hit = await c.match(key) || (here && await c.match(key, { ignoreSearch: true })); if (hit) return hit; throw er; }
    if (net.ok || net.type === "opaque") { const copy = net.clone(); e.waitUntil(caches.open(SHELL).then(async c => { if (here && !nav) await c.delete(key, { ignoreSearch: true }); await c.put(key, copy); }).catch(() => {})); }
    return net; })());
});
