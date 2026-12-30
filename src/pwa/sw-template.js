/* My Doc service worker: keeps the app shell available offline.
 * Only same-origin build files are cached; documents live in IndexedDB and never pass through here. */
const CACHE = 'mydoc-__VERSION__';
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('mydoc-') && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Network first so deploys show up; the cached shell when offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          // The privacy page is a page of its own; caching it here would replace the offline app.
          if (res.ok && !url.pathname.startsWith('/privacy')) {
            const copy = res.clone();
            void caches.open(CACHE).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html', { cacheName: CACHE })),
    );
    return;
  }
  if (url.pathname.startsWith('/pdfjs/')) {
    // PDF fonts, character maps and decoders: large, rarely needed, so cached on first use.
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(req, { ignoreVary: true }).then(
          (hit) =>
            hit ||
            fetch(req).then((res) => {
              if (res.ok) void cache.put(req, res.clone());
              return res;
            }),
        ),
      ),
    );
    return;
  }
  // These are this app's static files. Precache requests and module requests can
  // carry different Origin headers; a server's Vary: Origin must not hide a
  // cached same-origin script or stylesheet when the device is offline.
  event.respondWith(
    caches.match(req, { cacheName: CACHE, ignoreVary: true }).then((hit) => hit || fetch(req)),
  );
});
