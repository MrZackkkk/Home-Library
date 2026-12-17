// ShelfScale Offline PWA Service Worker
// Caches the app shell (including self-hosted fonts) and caches GET /api/library
// with a network-first + offline-fallback strategy so Reader & Fit Check work offline.

const CACHE_VERSION = '__SHELFSCALE_CACHE_VERSION__';
const SHELL_CACHE = `shelfscale-shell-${CACHE_VERSION}`;
const API_CACHE = 'shelfscale-api-v1';

const BASE_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

const BUILD_ASSETS = __SHELFSCALE_PRECACHE_ASSETS__;

self.addEventListener('install', (event) => {
  const urlsToCache = Array.from(new Set([...BASE_SHELL_URLS, ...BUILD_ASSETS]));
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all(
          urlsToCache.map((url) =>
            cache.add(url).catch(() => {
              // Ignore individual optional precache misses
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('shelfscale-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_API_CACHE') {
    event.waitUntil(caches.delete(API_CACHE));
  }
});

async function handleLibraryRequest(request) {
  const cache = await caches.open(API_CACHE);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      await cache.put('/api/library', networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached = await cache.match('/api/library');
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('X-ShelfScale-Offline', '1');
      const body = await cached.blob();
      return new Response(body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
    return new Response(
      JSON.stringify({
        error: 'You are offline and no cached library snapshot is available yet.',
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}

async function handleNavigationRequest(request) {
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put('/index.html', networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    const cachedIndex = (await cache.match('/index.html')) || (await cache.match('/'));
    if (cachedIndex) return cachedIndex;
    return new Response('Offline — open ShelfScale once while online to cache the app.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function handleStaticAssetRequest(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const networkResponse = await fetch(request);
  if (networkResponse && networkResponse.ok) {
    await cache.put(request, networkResponse.clone());
  }
  return networkResponse;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with offline cache fallback for /api/library
  if (url.pathname === '/api/library') {
    event.respondWith(handleLibraryRequest(request));
    return;
  }

  // Never cache other API routes (/api/admin/*, /api/auth/*, /api/health, etc.)
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Navigation requests (SPA shell)
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  // Static app shell & bundled assets (JS, CSS, self-hosted fonts, icons, manifest)
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname === '/manifest.json' ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.woff')
  ) {
    event.respondWith(handleStaticAssetRequest(request));
  }
});
