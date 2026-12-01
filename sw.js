/* BookTempo — mise en cache de l'application pour l'usage hors connexion.
   Les données de lecture ne passent jamais par ici : elles sont dans IndexedDB. */
const CACHE = 'booktempo-b1c3f6a03838';
const FILES = ["./", "./app.css", "./books.js", "./charts.js", "./engine.js", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./index.html", "./main.js", "./manifest.webmanifest", "./omnibus.js", "./sans.woff", "./serif.woff", "./store.js", "./ui-core.js", "./ui-drive.js", "./ui-forms.js", "./ui-omnibus.js", "./ui-review.js", "./ui-views.js"];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('booktempo-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); } catch (error) {
      if (req.mode === 'navigate') { const page = await cache.match('./index.html'); if (page) return page; }
      throw error;
    }
  }));
});
