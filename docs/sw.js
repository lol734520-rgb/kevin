const CACHE = "kevin-shell-v13";
const root = new URL("./", self.location.href);
const shell = [
  "./", "style.css", "app.js", "file-formats.mjs", "search-intent.mjs", "search-options.mjs", "voice-player.js", "config.js", "manifest.webmanifest",
  "tools/markdown.js",
  "icons/kevin-192.png", "icons/kevin-512.png",
].map((path) => new URL(path, root).href);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(shell)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("kevin-shell-") && key !== CACHE)
      .map((key) => caches.delete(key)),
  )));
});

self.addEventListener("fetch", (event) => {
  const {request} = event;
  if (request.method !== "GET") return;
  const key = request.mode === "navigate" ? root.href : request.url;
  if (!shell.includes(key)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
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
