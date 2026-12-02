/**
 * sw.js — Service Worker لتطبيق مجلس القرآن الكريم (الإصدار 3.2.0)
 * استراتيجية Network-First مع كاش ذكي للعمل دون إنترنت وتحديث فوري
 */

const CACHE_NAME = 'majliss-v4.0.3';
const STATIC_ASSETS = [
  './',
  './index.html',
  './offline.html',
  './css/tokens.css?v=4.0.3',
  './css/animations.css?v=4.0.3',
  './css/components.css?v=4.0.3',
  './css/styles.css?v=4.0.3',
  './css/mobile.css?v=4.0.3',
  './css/buttons.css?v=4.0.3',
  './js/config.js?v=4.0.3',
  './js/bundle.js?v=4.0.3',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/chart.umd.min.js?v=4.0.3'
];

// 1. التثبيت والتخزين المسبق للأصول
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return Promise.allSettled(
          STATIC_ASSETS.map(url =>
            cache.add(url).catch(err => console.warn(`تخطي كاش ${url}:`, err))
          )
        );
      })
  );
});

// 2. التنشيط وحذف كافة الإصدارات القديمة للكاش
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => {
          console.log('[SW] حذف كاش قديم:', key);
          return caches.delete(key);
        })
      )
    ).then(() => self.clients.claim())
  );
});

// 3. اعتراض الطلبات وتوفير الدعم بدون إنترنت (Network-First للبرمجيات والتصاميم)
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // طلبات Apps Script ومزامنة Google Sheets — لا تُخزّن بالكاش أبداً
  if (url.href.includes('script.google.com') || url.href.includes('googleusercontent.com')) {
    return;
  }

  // Cross-origin requests (Google Fonts, CDN, etc.) — do NOT intercept
  // The SW cannot fetch them without violating the CSP connect-src directive
  if (url.origin !== self.location.origin) {
    return;
  }

  // للأكواد البرمجية وملفات التصميم والتنقل: الشبكة أولاً مع كاش احتياطي
  if (
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.html') ||
    event.request.mode === 'navigate' ||
    url.pathname === '/'
  ) {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(c => c.put(event.request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request)
            .then(cached => cached || caches.match('./index.html') || caches.match('./offline.html'));
        })
    );
    return;
  }

  // بقية الأصول (الصور والخطوط): كاش أولاً ثم شبكة
  event.respondWith(
    caches.match(event.request)
      .then(cached => {
        if (cached) return cached;

        return fetch(event.request)
          .then(networkResponse => {
            if (networkResponse && networkResponse.ok && event.request.method === 'GET') {
              const toCache = networkResponse.clone();
              caches.open(CACHE_NAME).then(c => c.put(event.request, toCache)).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => {
            return new Response('', { status: 408, statusText: 'Offline' });
          });
      })
  );
});

// 4. الاستماع لرسائل التحديث الفوري
self.addEventListener('message', (event) => {
  if (event.data && event.data.action === 'skipWaiting') {
    self.skipWaiting();
  }
});
