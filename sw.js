/* BookTempo — mise en cache de l'application pour l'usage hors connexion.
   Les données de lecture ne passent jamais par ici : elles sont dans IndexedDB. */
const CACHE = 'booktempo-91345a5b4dc1';
const FILES = ["./", "./app.css", "./bg-automne.webp", "./bg-bibliotheque.webp", "./bg-carnaval.webp", "./bg-chandeleur.webp", "./bg-cocooning.webp", "./bg-cosy.webp", "./bg-epiphanie.webp", "./bg-ete.webp", "./bg-etoiles.webp", "./bg-foret.webp", "./bg-halloween.webp", "./bg-herbier.webp", "./bg-hiver.webp", "./bg-livre.webp", "./bg-magie.webp", "./bg-meres.webp", "./bg-muguet.webp", "./bg-musique.webp", "./bg-nicolas.webp", "./bg-noel.webp", "./bg-nouvelan.webp", "./bg-ocean.webp", "./bg-paques.webp", "./bg-parchemin.webp", "./bg-patrick.webp", "./bg-peres.webp", "./bg-printemps.webp", "./bg-quatorze.webp", "./bg-rentree.webp", "./bg-valentin.webp", "./books.js", "./charts.js", "./engine.js", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./index.html", "./look.js", "./main.js", "./manifest.webmanifest", "./omnibus.js", "./sans.woff", "./serif.woff", "./store.js", "./th-automne.webp", "./th-bibliotheque.webp", "./th-carnaval.webp", "./th-chandeleur.webp", "./th-cocooning.webp", "./th-cosy.webp", "./th-epiphanie.webp", "./th-ete.webp", "./th-etoiles.webp", "./th-foret.webp", "./th-halloween.webp", "./th-herbier.webp", "./th-hiver.webp", "./th-livre.webp", "./th-magie.webp", "./th-meres.webp", "./th-muguet.webp", "./th-musique.webp", "./th-nicolas.webp", "./th-noel.webp", "./th-nouvelan.webp", "./th-ocean.webp", "./th-paques.webp", "./th-parchemin.webp", "./th-patrick.webp", "./th-peres.webp", "./th-printemps.webp", "./th-quatorze.webp", "./th-rentree.webp", "./th-valentin.webp", "./ui-core.js", "./ui-drive.js", "./ui-forms.js", "./ui-look.js", "./ui-omnibus.js", "./ui-review.js", "./ui-views.js"];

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
