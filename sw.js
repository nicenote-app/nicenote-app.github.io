var CACHE = 'pdfmemo-v66';
// アプリ本体と、PDFを扱う部品。すべてこのサイト自身に置いてある（外部のサーバーは使わない）
var LOCAL = ['./', './index.html', './manifest.json', './icon-180.png', './tutorial.html', './changes.html',
  './lib/pdfjs/pdf.min.js', './lib/pdfjs/pdf.worker.min.js', './lib/pdf-lib/pdf-lib.min.js', './lib/goodnotes-import.js?v=66', './lib/goodnotes-export.js?v=66'];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // ブラウザの古い控えを使わずに取り直す
    return c.addAll(LOCAL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || req.url.indexOf(self.location.origin) !== 0) return; // ほかのサイトへの通信には手を出さない
  if (req.url.indexOf('/lib/') >= 0) {
    // 部品と、PDFの日本語フォント用データ：中身が変わらないので、保存してあればそれを使う。なければ取りに行って保存する
    e.respondWith(caches.match(req).then(function (r) {
      return r || fetch(req).then(function (res) {
        if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
        return res;
      });
    }));
    return;
  }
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
});
