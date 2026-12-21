// Network first, so updates show up when online. Cache when offline.
const CACHE = 'weighin-v9';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'alerts.js', 'analysis.js', 'body.js', 'calories.js', 'diary.js', 'food.js', 'foodstore.js', 'gauges.js', 'phone.js', 'protocol.js', 'ranges.js', 'workouts.js',
  'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'fonts/barlow-condensed-500.woff2', 'fonts/barlow-condensed-600.woff2',
  'fonts/ibm-plex-sans.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  // Only remove this app's caches: other sites can share the same address.
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('weighin-') && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then(async (response) => {
        if (response.ok) await (await caches.open(CACHE)).put(event.request, response.clone());
        return response;
      })
      .catch(async () => (await (await caches.open(CACHE)).match(event.request, { ignoreSearch: true })) || Response.error()),
  );
});
