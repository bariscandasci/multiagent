/* BCD Ofis Progressive Web App service worker */
const CACHE = "bcd-ofis-shell-v3";
const PRECACHE = [
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/static/bcd-logo.png",
  "/favicon.ico",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { credentials: "same-origin", redirect: "follow" }).catch(() =>
        caches.match("/") || caches.match("/giris")
      )
    );
    return;
  }
  const url = new URL(request.url);
  if (url.origin === self.location.origin && (url.pathname.endsWith(".png") || url.pathname.endsWith(".ico") || url.pathname === "/manifest.json")) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
        return response;
      }))
    );
    return;
  }
  event.respondWith(fetch(request));
});
