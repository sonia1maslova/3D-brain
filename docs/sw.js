/* 3D_brain Offline-First Service Worker */
const SHELL_CACHE = '3d-brain-shell-86634969-630fe1f4';
const DATA_CACHE = '3d-brain-data-v1';
const CORE_SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/favicon-64.png?v=2',
  './fonts/plex-sans.ttf',
  './assets/app.86634969.css',
  './assets/app.630fe1f4.js',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(CORE_SHELL_URLS.map(url => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(key => {
      if (key.startsWith('3d-brain-shell-') && key !== SHELL_CACHE) return caches.delete(key);
      return Promise.resolve();
    }));
    await self.clients.claim();
  })());
});

function isImmutableDataPath(pathname) {
  return (
    pathname.includes('/assets/') ||
    pathname.includes('/fonts/') ||
    pathname.includes('/icons/') ||
    pathname.includes('/atlases/') ||
    pathname.includes('/surface/') ||
    pathname.includes('/demo/') ||
    (pathname.includes('/analysis/') && !pathname.endsWith('/manifest.json'))
  );
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (url.pathname.includes('/downloads/')) return;

  // Navigation requests (including deep links like /?atlas=aal3&mni=-42,18,24):
  // Network-first so online users immediately see updates; offline falls back to cached index.html.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          const cache = await caches.open(SHELL_CACHE);
          cache.put('./index.html', response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // Immutable static & neuroimaging assets: Cache-First so returning visits & offline use open in 0ms.
  if (isImmutableDataPath(url.pathname)) {
    const targetCache = url.pathname.includes('/assets/') || url.pathname.includes('/fonts/') || url.pathname.includes('/icons/')
      ? SHELL_CACHE
      : DATA_CACHE;
    event.respondWith((async () => {
      const cache = await caches.open(targetCache);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })());
    return;
  }

  // Manifests & decoder index metadata: Stale-While-Revalidate / Network-First fallback.
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const response = await fetch(request);
      if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      return (await cache.match(request)) || Response.error();
    }
  })());
});
