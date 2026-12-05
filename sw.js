var CACHE = 'pdfmemo-v24';
var LOCAL = ['./', './index.html', './manifest.json', './icon-180.png'];
var CDN = [
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@2.16.105/legacy/build/pdf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@2.16.105/legacy/build/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // アプリ本体は、ブラウザの古い控えを使わずに取り直す
    return c.addAll(LOCAL.map(function (u) { return new Request(u, { cache: 'reload' }); }).concat(CDN));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (req.url.indexOf(self.location.origin) === 0) {
    // アプリ本体：オンラインなら最新を取りに行き、だめなら保存してある版を使う（オフライン対応）
    e.respondWith(Promise.race([
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }),
      new Promise(function (_, rej) { setTimeout(rej, 4000); })
    ]).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || caches.match('./index.html'); });
    }));
    return;
  }
  // ライブラリ：保存してあるものを優先。なければ取りに行き、次のために保存する
  // （PDFの日本語フォント用データは、必要になったときに取るので、ここで保存される）
  e.respondWith(caches.match(req).then(function (r) {
    return r || fetch(req).then(function (res) {
      if (res && res.ok && req.url.indexOf('https://cdn.jsdelivr.net/npm/pdfjs-dist@') === 0) {
        var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    });
  }));
});
