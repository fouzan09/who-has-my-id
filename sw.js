/*
 * Keeps the app working offline. It only ever fetches this app's own files,
 * and never sees your photos: they aren't requests.
 */
const CACHE = 'who-has-my-id';
const FILES = ['./', 'styles.css', 'js/core.js', 'js/i18n.js', 'js/render.js', 'js/pdf.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

const OWN = new Set(FILES.map((f) => new URL(f, self.location).pathname));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Newest version when online, saved version when not.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok && OWN.has(url.pathname)) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(url.pathname, copy))); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || Response.error()))
  );
});
