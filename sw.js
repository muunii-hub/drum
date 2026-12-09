/* 드럼 악보 자동 넘김 — 오프라인용 서비스 워커
   앱 파일을 처음 열 때 모두 저장해 두고, 이후에는 인터넷 없이 저장본으로 엽니다.
   앱을 고친 뒤에는 VERSION 이름을 바꿔야 아이패드가 새 파일을 받습니다.
   (악보·음원·넘김 기록은 이 저장본과 별개의 공간에 있어 업데이트해도 지워지지 않습니다.) */
const VERSION = 'drum-turner-v3.0.0';
const FILES = [
  './',
  './index.html',
  './pdf.min.js',
  './pdf.worker.min.js',
  './pdfjs-data.json',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './analysis-worker.js',
  './run.js',
  './scoreparse.js',
  './extract.js',
  './align.js',
  './mupdf.js',
  './mupdf-wasm.js',
  './mupdf-wasm.wasm',
  './LICENSE-mupdf.txt'
];

self.addEventListener('install', event => {
  /* cache: 'reload' — 서버 쪽 임시 저장본이 아니라 방금 올린 파일을 받아 오게 함 */
  event.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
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
