/* Offline-Unterstützung: App-Dateien werden beim ersten Öffnen gespeichert.
   Bei jeder neuen Version die Nummer in CACHE erhöhen. */
const CACHE = 'bauleiter-app-v1.1.0';
const SHELL = [
  './', 'index.html', 'buero.html', 'js/buero.js', 'manifest.webmanifest', 'css/app.css',
  'js/db.js', 'js/bom.js', 'js/ocr.js', 'js/app.js',
  'vendor/fflate.js', 'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js',
  'icons/logo.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const path = new URL(req.url).pathname;
  const fresh = /\/config\.json$/.test(path) || /\/boms\//.test(path); // Listen und BOMs: immer zuerst aus dem Netz
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (fresh) {
      try { const res = await fetch(req); if (res.ok) cache.put(req.url.split('?')[0], res.clone()); return res; }
      catch (err) { const old = await cache.match(req.url.split('?')[0]); if (old) return old; throw err; }
    }
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone()); // z. B. Texterkennungs-Dateien beim ersten Laden
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return cache.match('index.html');
      throw err;
    }
  })());
});
