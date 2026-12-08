// 同じサイトの他アプリのキャッシュには触れない
// アプリ本体のみキャッシュ（地図タイル・ルート・需要データは常に最新を取得）
const CACHE = 'endless-navi-v74';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js?v=74', 'js/navcore.js?v=74', 'js/geo.js?v=74', 'js/valhalla.js?v=74', 'js/demand.js?v=74', 'js/sources.js?v=74', 'js/csv.js?v=74', 'js/places.js?v=74', 'js/profile.js?v=74', 'js/region.js?v=74', 'js/calendar.js?v=74', 'js/model.js?v=74', 'js/fit-worker.js?v=74', 'js/poi.js?v=74', 'js/life.js?v=74', 'js/streets.js?v=74', 'js/season.js?v=74', 'js/calib.js?v=74', 'js/fixgate.js?v=74', 'js/events.js?v=74', 'js/theme.js?v=74', 'js/roadgraph.js?v=74', 'js/localrouter.js?v=74', 'js/router.js?v=74', 'js/router-worker.js?v=74', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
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
