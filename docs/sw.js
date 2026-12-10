const CACHE = "kevin-shell-v15";
const root = new URL("./", self.location.href);
const shell = [
  "./", "style.css?v=15", "app.js?v=15", "file-formats.mjs", "search-intent.mjs", "search-options.mjs", "voice-player.js", "config.js", "manifest.webmanifest",
  "tools/markdown.js",
  "icons/kevin-192.png", "icons/kevin-512.png",
].map((path) => new URL(path, root).href);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(shell.map((url) => new Request(url, {cache: "reload"})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("kevin-shell-") && key !== CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const {request} = event;
  if (request.method !== "GET") return;
  const key = request.mode === "navigate" ? root.href : request.url;
  if (!shell.includes(key)) return;
  event.respondWith((async () => {
    try {
      const target = request.mode === "navigate" ? request.url : request;
      const response = await fetch(target, {cache: "no-cache"});
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(key, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(key, {cacheName: CACHE})) || Response.error();
    }
  })());
});
