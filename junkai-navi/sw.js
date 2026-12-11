// 同じサイトの他アプリのキャッシュには触れない
// アプリ本体のみキャッシュ（地図タイル・ルート・需要データは常に最新を取得）
const CACHE = 'endless-navi-v84';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js?v=84', 'js/navcore.js?v=84', 'js/geo.js?v=84', 'js/valhalla.js?v=84', 'js/demand.js?v=84', 'js/sources.js?v=84', 'js/csv.js?v=84', 'js/places.js?v=84', 'js/profile.js?v=84', 'js/region.js?v=84', 'js/calendar.js?v=84', 'js/model.js?v=84', 'js/fit-worker.js?v=84', 'js/poi.js?v=84', 'js/life.js?v=84', 'js/streets.js?v=84', 'js/season.js?v=84', 'js/calib.js?v=84', 'js/fixgate.js?v=84', 'js/stops.js?v=84', 'js/zone.js?v=84', 'js/learn.js?v=84', 'js/today.js?v=84', 'js/events.js?v=84', 'js/theme.js?v=84', 'js/roadgraph.js?v=84', 'js/localrouter.js?v=84', 'js/router.js?v=84', 'js/router-worker.js?v=84', 'js/roadtiles.js?v=84', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('endless-navi-') && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// 道路網のタイル（data/roads/*.bin.gz?s=印）：中身が変わると印が変わるので、保存した物を先に使う（電波が弱くても止まらない）
// 別の印（前の週）のタイルは捨てる
const ROADS = 'junkai-roads';
let roadsStamp = null;
function roadTile(e, url) {
  const s = url.searchParams.get('s');
  e.respondWith(caches.open(ROADS).then(async (c) => {
    if (s && s !== roadsStamp) {
      roadsStamp = s;
      for (const k of await c.keys()) if (new URL(k.url).searchParams.get('s') !== s) c.delete(k);
    }
    const hit = await c.match(e.request);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) c.put(e.request, res.clone());
    return res;
  }));
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  if (url.pathname.includes('/data/roads/') && url.pathname.endsWith('.bin.gz') && url.searchParams.has('s')) return roadTile(e, url);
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
