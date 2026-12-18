/* Hours service worker. Scope is the directory that contains this file (`./`). */
const CACHE = "hours-v1";
const ASSETS = [
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/db.js",
  "./js/calc.js",
  "./js/export.js",
  "./icons/favicon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
];

const SCOPE_PATH = new URL("./", self.location.href).pathname;

function inScope(url) {
  return url.origin === self.location.origin && url.pathname.startsWith(SCOPE_PATH);
}

async function cacheable(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), {
    status: 200,
    statusText: "OK",
    headers: response.headers,
  });
}

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(ASSETS.map(async (path) => {
    const response = await fetch(path, { cache: "reload" });
    if (!response.ok) throw new Error(`Precache failed for ${path}: ${response.status}`);
    await cache.put(path, await cacheable(response));
  }));
  const index = await cache.match("./index.html");
  if (index) await cache.put("./", index.clone());
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) {
      const stored = await cacheable(fresh.clone());
      await cache.put("./index.html", stored.clone());
      await cache.put("./", stored);
    }
    return fresh;
  } catch {
    return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request).then(async (response) => {
    if (response.ok) await cache.put(request, await cacheable(response.clone()));
    return response;
  }).catch(() => null);
  if (cached) return cached;
  const fresh = await refresh;
  return fresh || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!inScope(url)) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});
