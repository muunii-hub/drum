/* 드럼 악보 자동 넘김 — 오프라인용 서비스 워커
   앱 파일을 처음 열 때 모두 저장해 두고, 이후에는 인터넷 없이 저장본으로 엽니다.
   앱을 고친 뒤에는 VERSION 숫자를 올려야 아이패드가 새 파일을 받습니다. */
const VERSION = 'drum-turner-v1';
const FILES = [
  './',
  './index.html',
  './pdf.min.js',
  './pdf.worker.min.js',
  './pdfjs-data.json',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.match('./index.html');
      return fetch(req);
    })
  );
});
