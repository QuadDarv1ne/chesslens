// Service worker для PWA: офлайн-анализ шахматных партий.
// Стратегии:
//   /engine/*  — cache-first (WASM-бинарники Stockfish неизменяемы)
//   /          — network-first с fallback на кэшированный shell
//   статика    — cache-first (хэши Next.js, шрифты, иконки)
//   API        — без кэша (network only), чтобы не отдавать устаревшие/чувствительные данные
const VERSION = 'v2';
const SHELL_CACHE = `chesslens-shell-${VERSION}`;
const ENGINE_CACHE = `chesslens-engine-${VERSION}`;
const STATIC_CACHE = `chesslens-static-${VERSION}`;

// Минимальный набор для офлайн-запуска.
const SHELL_ASSETS = ['/', '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, ENGINE_CACHE, STATIC_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

/** Кладёт ответ в кэш, игнорируя ошибки (например, переполнение квоты). */
async function putInCache(cacheName, request, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  } catch {
    // тихо игнорируем ошибку записи в кэш
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Чужие origin (CDN шрифтов, api.chess.com, lichess) не перехватываем.
  if (url.origin !== self.location.origin) return;
  // Next.js HMR в dev может ломаться при интерцепте WebSocket-подобных запросов.
  if (url.pathname.startsWith('/_next/webpack-hmr')) return;
  // API всегда идёт напрямую — кэш авторизационных/платёжных данных небезопасен.
  if (url.pathname.startsWith('/api/')) return;

  // Движок Stockfish — cache-first.
  if (url.pathname.startsWith('/engine/')) {
    event.respondWith(
      caches.match(request, { cacheName: ENGINE_CACHE }).then(async (cached) => {
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) await putInCache(ENGINE_CACHE, request, response);
        return response;
      }),
    );
    return;
  }

  // Статика Next.js (хэшированные имена файлов неизменяемы) — cache-first.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request, { cacheName: STATIC_CACHE }).then(async (cached) => {
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) await putInCache(STATIC_CACHE, request, response);
        return response;
      }),
    );
    return;
  }

  // Навигация и остальное — network-first с офлайн-фолбэком на shell.
  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response.ok) await putInCache(SHELL_CACHE, request, response);
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('/');
          if (shell) return shell;
        }
        return new Response('Нет соединения. Подключитесь к сети и обновите страницу.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
  );
});
