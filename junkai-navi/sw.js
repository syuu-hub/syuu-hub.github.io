// 同じサイトの他アプリのキャッシュには触れない
// アプリ本体のみキャッシュ（地図タイル・ルート・需要データは常に最新を取得）
const CACHE = 'endless-navi-v96';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js?v=96', 'js/navcore.js?v=96', 'js/geo.js?v=96', 'js/valhalla.js?v=96', 'js/demand.js?v=96', 'js/sources.js?v=96', 'js/csv.js?v=96', 'js/places.js?v=96', 'js/profile.js?v=96', 'js/region.js?v=96', 'js/calendar.js?v=96', 'js/model.js?v=96', 'js/fit-worker.js?v=96', 'js/poi.js?v=96', 'js/life.js?v=96', 'js/streets.js?v=96', 'js/season.js?v=96', 'js/calib.js?v=96', 'js/fixgate.js?v=96', 'js/stops.js?v=96', 'js/zone.js?v=96', 'js/learn.js?v=96', 'js/today.js?v=96', 'js/dispatch.js?v=96', 'js/mapskin.js?v=96', 'js/dropvalue.js?v=96', 'js/experiment.js?v=96', 'js/rail.js?v=96', 'js/events.js?v=96', 'js/theme.js?v=96', 'js/roadgraph.js?v=96', 'js/localrouter.js?v=96', 'js/router.js?v=96', 'js/router-worker.js?v=96', 'js/roadtiles.js?v=96', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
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
