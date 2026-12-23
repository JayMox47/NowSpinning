const CACHE_NAME = "now-spinning-v3";
const APP_SHELL = ["/", "/manifest.webmanifest", "/config.js", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(APP_SHELL);
      // The first page load isn't controlled yet. Keep the built JS and CSS with its HTML.
      const html = await (await cache.match("/")).text();
      const assets = [...html.matchAll(/(?:src|href)="(\/(?:assets|_next\/static)\/[^"]+\.(?:js|css))"/g)];
      await cache.addAll([...new Set(assets.map((match) => match[1]))]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("now-spinning-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/.netlify/functions/")) return;
  const navigation = request.mode === "navigate";
  const immutable = /^\/(?:album-covers|assets|_next\/static)\//.test(url.pathname);
  if (!navigation && !immutable && !APP_SHELL.includes(url.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const key = navigation ? "/" : request;
      const cached = await cache.match(key);
      if (cached && immutable) return cached;
      try {
        const response = await fetch(request);
        if (!response.ok) return cached || response;
        if (!immutable || !response.headers.get("Content-Type")?.includes("text/html")) {
          await cache.put(key, response.clone()).catch(() => {});
        }
        return response;
      } catch (error) {
        if (cached) return cached;
        throw error;
      }
    })(),
  );
});
