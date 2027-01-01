// スマホの中のルート計算（js/localrouter.js）を、画面とは別の処理（Web Worker）で行う（地図の動きが止まらないように）
// 道路網は全部は読まない：GPSのまわり（と進む向きの先）・ルートが通る範囲のタイルだけを読み（js/roadtiles.js）、1つにまとめて使う
// 時速60kmでも先のタイルを前もって読む（focus）。読むのも、まとめ直すのも、この Worker の中なので画面は止まらない
import { LocalRouter } from './localrouter.js?v=101';
import { parseTile, mergeTiles, focusTiles, routeTiles, TILES } from './roadtiles.js?v=101';

let base = '', idx = null, idxLoading = null;
const cache = new Map(); // タイル → { T（読んだタイル）, used（最後に使った時刻） }
const pending = new Map(); // 読んでいる途中のタイル → Promise
let graphKeys = new Set(), router = null, focusKeys = [];

async function gunzipBuf(buf) {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] === 0x1f && b[1] === 0x8b) return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return buf;
}
async function loadIndex(url) {
  if (idx) return idx;
  if (!idxLoading) {
    base = new URL('.', url).href;
    idxLoading = fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`道路網を読み込めません (${res.status})`);
      idx = await res.json();
      return idx;
    }).catch((e) => { idxLoading = null; throw e; });
  }
  return idxLoading;
}
function loadTile(k) {
  const c = cache.get(k);
  if (c) { c.used = Date.now(); return Promise.resolve(c.T); }
  if (!pending.has(k)) {
    pending.set(k, (async () => {
      let last;
      for (let i = 0; i < 3; i++) { // 電波の弱い所でも：3回まで試す
        try {
          const res = await fetch(`${base}${k}.bin.gz?s=${idx.stamp || idx.version}`); // 印が同じ間は、保存した物を使う（sw.js）
          if (!res.ok) throw new Error(`道路網のタイルを読み込めません (${res.status})`);
          const T = parseTile(await gunzipBuf(await res.arrayBuffer()));
          cache.set(k, { T, used: Date.now() });
          return T;
        } catch (e) { last = e; await new Promise((r) => setTimeout(r, 500 * (i + 1))); }
      }
      throw last;
    })().finally(() => pending.delete(k)));
  }
  return pending.get(k);
}
// keys のタイルがすべて入った道路網にする（足りなければ読んで、GPSのまわりの分と合わせてまとめ直す）
async function ensure(keys) {
  const need = new Set([...keys, ...focusKeys]);
  await Promise.all([...need].map(loadTile));
  if (router && [...need].every((k) => graphKeys.has(k))) return router;
  const use = [...need].filter((k) => cache.has(k));
  router = new LocalRouter(mergeTiles(use.map((k) => cache.get(k).T), idx.bbox));
  graphKeys = new Set(use);
  // 使っていないタイルは、多すぎたら古い順に捨てる（電池・メモリの節約）
  if (cache.size > TILES.KEEP) {
    const old = [...cache].filter(([k]) => !graphKeys.has(k)).sort((a, b) => a[1].used - b[1].used);
    for (const [k] of old.slice(0, cache.size - TILES.KEEP)) cache.delete(k);
  }
  return router;
}

// 仕事は1つずつ順に（まとめ直している途中に別の計算が割り込まないように）。GPSのまわりの先読みは新しい物だけ
let queue = Promise.resolve(), focusSeq = 0;
const run = (fn) => (queue = queue.then(fn, fn));

self.onmessage = (ev) => {
  const { id, op, args, url } = ev.data || {};
  const reply = (p) => p.then((result) => self.postMessage({ id, result }), (e) => self.postMessage({ id, error: { message: String((e && e.message) || e), code: e && e.code } }));
  if (op === 'focus') {
    const my = ++focusSeq;
    // タイルを読む（通信）のは順番待ちの外で（ルートの計算を待たせない）。まとめ直すだけを順番に
    reply((async () => {
      await loadIndex(url);
      const [p, heading] = args;
      const keys = focusTiles(idx, p, heading);
      await Promise.all(keys.map((k) => loadTile(k).catch(() => null))); // 読めなかったタイルは、ルートを計算する時にもう一度読む
      if (my !== focusSeq) return { skipped: true };
      return run(async () => {
        if (my !== focusSeq) return { skipped: true };
        focusKeys = keys.filter((k) => cache.has(k));
        await ensure([]).catch(() => {});
        return { tiles: graphKeys.size, vertices: router ? router.G.nV : 0 };
      });
    })());
    return;
  }
  reply(run(async () => {
    await loadIndex(url);
    if (op === 'load') return { bbox: idx.bbox, vertices: idx.vertices, tiles: Object.keys(idx.tiles).length, version: idx.version, loaded: graphKeys.size };
    if (op === 'route') {
      const [from, to, opts] = args;
      const r = await ensure(routeTiles(idx, [from.point, to, ...((opts && opts.via) || [])]));
      return r.routeSync(...args);
    }
    if (op === 'matrix') {
      const [from, targets] = args;
      const r = await ensure(routeTiles(idx, [from.point, ...targets.map((t) => t.point || t)]));
      return r.matrixSync(...args);
    }
    throw new Error(`unknown op ${op}`);
  }));
};
