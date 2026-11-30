// Service worker de MAHP (app instalable en Android / escritorio).
//
// A propósito NO guarda en caché el código ni los datos: cada visita
// pide todo a la red, así una versión nueva se ve de inmediato (ya
// hubo problemas de "sigo viendo lo anterior" por caché). Lo único
// guardado es offline.html, que se muestra si no hay conexión al abrir
// una página.
const CACHE = 'mahp-offline-v1';
const OFFLINE = 'offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Solo navegaciones (abrir una página); lo demás va directo a la red.
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(OFFLINE))
  );
});
