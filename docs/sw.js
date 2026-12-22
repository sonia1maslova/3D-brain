/* 3D_brain Offline-First Service Worker */
const SHELL_CACHE = '3d-brain-shell-fbf81e74-65ecb114';
const DATA_CACHE = '3d-brain-data-v2';
const CORE_SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/favicon-64.png?v=2',
  './fonts/plex-sans.ttf',
  './assets/app.fbf81e74.css',
  './assets/app.65ecb114.js',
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
    const staleKeys = keys.filter(key =>
      (key.startsWith('3d-brain-shell-') && key !== SHELL_CACHE) ||
      (key.startsWith('3d-brain-data-') && key !== DATA_CACHE)
    );
    await Promise.all(staleKeys.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isShellAssetPath(pathname) {
  return (
    pathname.includes('/assets/') ||
    pathname.includes('/fonts/') ||
    pathname.includes('/icons/')
  );
}

function isNeuroDataPath(pathname) {
  return (
    pathname.includes('/atlases/') ||
    pathname.includes('/surface/') ||
    pathname.includes('/demo/') ||
    (pathname.includes('/analysis/') && !pathname.endsWith('/manifest.json'))
  );
}

function shouldBypassCache(request) {
  return ['reload', 'no-cache', 'no-store'].includes(request.cache);
}

async function pruneSupersededDataEntries(cache, pathname, keepUrl) {
  let entries;
  try {
    entries = await cache.keys();
  } catch {
    return;
  }
  const superseded = entries.filter(entry =>
    new URL(entry.url).pathname === pathname && entry.url !== keepUrl
  );
  await Promise.all(superseded.map(entry => cache.delete(entry)));
}

async function fetchAndCache(request, cache, versionedDataPath) {
  const response = await fetch(request);
  if (response?.ok && response.type === 'basic') {
    try {
      await cache.put(request, response.clone());
      if (versionedDataPath) {
        await pruneSupersededDataEntries(cache, versionedDataPath, request.url);
      }
    } catch {
      // A cache write or cleanup failure must still allow the online response through.
    }
  }
  return response;
}

async function readAsset(request, cacheName, versionedDataPath) {
  const cache = await caches.open(cacheName);
  if (cacheName === DATA_CACHE && !versionedDataPath) {
    try {
      return await fetchAndCache(request, cache);
    } catch {
      return (await cache.match(request)) || Response.error();
    }
  }
  if (!shouldBypassCache(request)) {
    const cached = await cache.match(request);
    if (cached) return cached;
  }
  return fetchAndCache(request, cache, versionedDataPath);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (url.pathname.includes('/downloads/')) return;

  // Navigation requests (including deep links like /?atlas=aal3&mni=-42,18,24 or /animal/):
  // Network-first so online users immediately see updates; offline falls back to the edition shell.
  if (request.mode === 'navigate') {
    const isStudioRoute = url.pathname === '/studio' || url.pathname.startsWith('/studio/');
    const isAnimalRoute = url.pathname === '/animal' || url.pathname.startsWith('/animal/');
    let shellFallback = './index.html';
    if (isStudioRoute) {
      shellFallback = './studio/index.html';
    } else if (isAnimalRoute) {
      shellFallback = './animal/index.html';
    }
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(shellFallback, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const cachedEdition = await cache.match(shellFallback);
        if (cachedEdition) return cachedEdition;
        if (isStudioRoute) {
          return new Response(
            '<!doctype html><meta charset="utf-8"><title>3D_brain Studio 离线</title>' +
            '<body style="font-family:sans-serif;padding:40px;color:#192325;">' +
            '<h2>3D_brain Studio 当前处于离线状态</h2>' +
            '<p>请联网访问一次 /studio/ 以完成本地离线缓存。</p></body>',
            { status: 503, headers: { 'content-type': 'text/html;charset=utf-8' } }
          );
        }
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  if (isShellAssetPath(url.pathname)) {
    event.respondWith(readAsset(request, SHELL_CACHE));
    return;
  }

  if (isNeuroDataPath(url.pathname)) {
    const versionedDataPath = url.searchParams.has('v') ? url.pathname : undefined;
    event.respondWith(readAsset(request, DATA_CACHE, versionedDataPath));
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
