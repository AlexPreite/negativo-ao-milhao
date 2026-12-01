const CACHE_NAME = 'dnm-v4';
const APP_SHELL_FILES = [
  './',
  './index.html',
  './app.js',
  './sw.js',
  './manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL_FILES)).catch(err => {
      console.warn('[SW] Falha ao pré-cachear App Shell:', err);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(cacheNames =>
      Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

// Permite que o app force ativação imediata da nova versão do SW
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isAppShellRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const pathname = url.pathname;
  return (
    pathname.endsWith('/') ||
    pathname.endsWith('/index.html') ||
    pathname.endsWith('/app.js') ||
    pathname.endsWith('/sw.js') ||
    pathname.endsWith('/manifest.json')
  );
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Nunca interceptar origens externas dinâmicas (Firebase, Firestore, Auth, Gemini, CDNs)
  if (url.origin !== self.location.origin) return;

  // Network-First para App Shell e navegações (garante atualização imediata no PWA)
  if (isAppShellRequest(req, url)) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => {
          if (res && res.status === 200) {
            const resClone = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, resClone)).catch(err => console.warn('[SW] Falha ao atualizar cache:', err));
          }
          return res;
        })
        .catch(() => caches.match(req).then(cached => cached || caches.match('./index.html') || caches.match('./')))
    );
    return;
  }

  // Cache-First com atualização em segundo plano para demais assets estáticos locais (ex.: ícones)
  e.respondWith(
    caches.match(req).then(cached => {
      if (cached) return cached;
      return fetch(req).then(res => {
        if (res && res.status === 200) {
          const resClone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, resClone)).catch(err => console.warn('[SW] Falha ao salvar asset em cache:', err));
        }
        return res;
      });
    })
  );
});
