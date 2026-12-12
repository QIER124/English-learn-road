// ============================================================
// sw.js —— Service Worker：装到手机后断网也能打开
// 策略：
//   页面导航  network-first，失败回落到缓存的 index.html
//   静态资源  cache-first，后台更新
//   词库数据  stale-while-revalidate
// ============================================================

const VERSION = 'citu-v1.4.1';

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/app.css',
  './assets/app.js',
  './assets/core/db.js',
  './assets/core/srs.js',
  './assets/core/store.js',
  './assets/core/io.js',
  './assets/core/bank.js',
  './assets/core/version.js',
  './assets/core/state.js',
  './assets/core/theme.js',
  './assets/core/tts.js',
  './assets/core/achievements.js',
  './assets/ui/dom.js',
  './assets/views/study.js',
  './assets/views/library.js',
  './assets/views/sentences.js',
  './assets/views/stats.js',
  './assets/views/settings.js',
  './data/bank.json',
  './data/articles.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch((e) => console.warn('[sw] 预缓存失败', e))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 页面导航
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // 词库数据：先给旧缓存，同时后台刷新
  if (url.pathname.endsWith('/data/bank.json')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // 其余静态资源
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
    })
  );
});
