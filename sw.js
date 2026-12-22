const CACHE_NAME = "system-v2.4-shell-v2";
const CACHE_PREFIX = "system-v2.4-shell-";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./pwa.js",
  "./icons/hamza-industries-192.png",
  "./icons/hamza-industries-512.png"
];

function cacheResponse(request, response) {
  if (!response.ok) return Promise.resolve();
  return caches.open(CACHE_NAME)
    .then(cache => cache.put(request, response.clone()))
    .catch(error => console.warn("SYSTEM v2.4 offline cache write failed:", error));
}

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_ASSETS))
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        return cacheResponse(request, response).then(() => response);
      }).catch(async () => {
        const cached = await caches.match(request);
        return cached || caches.match(new URL("./index.html", self.registration.scope));
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        return cacheResponse(request, response).then(() => response);
      });
    })
  );
});
