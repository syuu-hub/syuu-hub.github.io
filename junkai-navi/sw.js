// 同じサイトの他アプリのキャッシュには触れない
// アプリ本体のみキャッシュ（地図タイル・ルート・需要データは常に最新を取得）
const CACHE = 'endless-navi-v75';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js?v=75', 'js/navcore.js?v=75', 'js/geo.js?v=75', 'js/valhalla.js?v=75', 'js/demand.js?v=75', 'js/sources.js?v=75', 'js/csv.js?v=75', 'js/places.js?v=75', 'js/profile.js?v=75', 'js/region.js?v=75', 'js/calendar.js?v=75', 'js/model.js?v=75', 'js/fit-worker.js?v=75', 'js/poi.js?v=75', 'js/life.js?v=75', 'js/streets.js?v=75', 'js/season.js?v=75', 'js/calib.js?v=75', 'js/fixgate.js?v=75', 'js/stops.js?v=75', 'js/events.js?v=75', 'js/theme.js?v=75', 'js/roadgraph.js?v=75', 'js/localrouter.js?v=75', 'js/router.js?v=75', 'js/router-worker.js?v=75', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('endless-navi-') && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  // ネット優先・失敗時にキャッシュ（更新がすぐ反映されるように）
  // ブラウザのHTTPキャッシュ（GitHub Pages は最大10分）に古い版が残っていても、必ずサーバーに確認する。
  // 画面（HTML）とプログラム（JS）の版がずれると起動時にエラーになるため
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});
