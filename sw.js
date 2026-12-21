// With every change bump VERSION here and the ?v= numbers here and in index.html, so installed apps update.
const IMAGES = 'reelpick-images', MAX_IMAGES = 600;
const VERSION = 'reelpick-5';
const FILES = [
  './', 'app.css?v=5', 'app.js?v=5', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'fonts/inter-latin-wght-normal.woff2',
  'fonts/instrument-serif-latin-400-normal.woff2', 'fonts/instrument-serif-latin-400-italic.woff2'
];
self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('reelpick-') && k !== VERSION && k !== IMAGES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (/^((upload|thumb)\.wikimedia\.org|image\.tmdb\.org)$/.test(url.hostname) && e.request.destination === 'image' && e.request.mode === 'cors') {
    e.respondWith(poster(e.request));
    return;
  }
  if (url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    // Network first, so a new version shows at once; cached copy when offline.
    e.respondWith(fetch(e.request.url, {cache: 'no-cache'}).then(r => r.ok ? r : caches.match('./').then(c => c || r)).catch(() => caches.match('./')));
    return;
  }
  // Anything not in FILES (extended Latin fonts) is kept the first time it is needed.
  e.respondWith(caches.match(e.request).then(c => c || fetch(e.request).then(r => {
    if (r.ok && url.pathname.includes('/fonts/')) { const copy = r.clone(); caches.open(VERSION).then(v => v.put(e.request, copy)); }
    return r;
  })));
});
async function poster(req) {
  const c = await caches.open(IMAGES), hit = await c.match(req.url);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    c.put(req.url, r.clone()).then(async () => {
      const keys = await c.keys();
      if (keys.length > MAX_IMAGES) await Promise.all(keys.slice(0, keys.length - MAX_IMAGES).map(k => c.delete(k)));
    }).catch(() => {});
  }
  return r;
}
