// 道路網のタイル（tools/split_graph.mjs・js/roadtiles.js）：分けて、必要な所だけまとめ直しても、ルートは全部の時と同じ
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseGraph } from '../js/roadgraph.js';
import { parseTile, mergeTiles, routeTiles, focusTiles, tilesInBox } from '../js/roadtiles.js';
import { LocalRouter } from '../js/localrouter.js';
import { splitGraph, TILE, ORIGIN } from '../tools/split_graph.mjs';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const load = (p) => parseGraph(ab(gunzipSync(readFileSync(new URL(p, import.meta.url)))));
const same = (a, b) => Math.abs(a.length - b.length) < 0.5 && Math.abs(a.time - b.time) < 0.5 && a.maneuvers.length === b.maneuvers.length;

// ① 小さな道路網（右左折禁止・一方通行あり）を細かいタイルに分ける
{
  const G = load('./fixtures/grid.bin.gz');
  const tile = [0.0012, 0.0009], origin = [135.18, 34.68];
  const tiles = splitGraph(G, tile, origin);
  const T = new Map([...tiles].map(([k, v]) => [k, parseTile(ab(gunzipSync(v.buf)))]));
  ok(T.size >= 4, `タイル ${T.size}個に分かれる`);
  const M = mergeTiles([...T.values()], G.bbox);
  ok(M.nV === G.nV && M.nE === G.nE && M.nG === G.nG && M.nR === G.nR, `全部まとめると元と同じ（点 ${M.nV}/${G.nV}・辺 ${M.nE}/${G.nE}・右左折禁止 ${M.nR}/${G.nR}）`);
  const full = new LocalRouter(G), merged = new LocalRouter(M);
  const pts = []; for (let i = 0; i < G.nV; i += Math.max(1, Math.floor(G.nV / 12))) pts.push([G.vlon[i] / 1e6, G.vlat[i] / 1e6]);
  let n = 0, eq = 0;
  for (const a of pts) for (const b of pts) {
    if (a === b) continue;
    let f = null, m = null;
    try { f = full.routeSync({ point: a, heading: null }, b, { alternates: 0 })[0]; } catch { /* 道が無い */ }
    try { m = merged.routeSync({ point: a, heading: null }, b, { alternates: 0 })[0]; } catch { /* 道が無い */ }
    n++; if ((!f && !m) || (f && m && same(f, m))) eq++;
  }
  ok(eq === n, `全部まとめた道路網のルートが元と同じ（${eq}/${n}）`);
}
// ② 実際の道路網（あれば）：ルートが通る範囲のタイルだけで、全部の時と同じルート
{
  let G = null;
  try { G = load('../data/kobe-roads.bin.gz'); } catch { /* 無い */ }
  if (G) {
    const tiles = splitGraph(G);
    const idx = { tile: TILE, origin: ORIGIN, tiles: Object.fromEntries([...tiles].map(([k, v]) => [k, [v.nV, v.buf.length]])) };
    const get = (k) => parseTile(ab(gunzipSync(tiles.get(k).buf)));
    const full = new LocalRouter(G);
    const P = { 三宮: [135.195, 34.694], 元町: [135.187, 34.69], 灘: [135.22, 34.705], 西宮北口: [135.358, 34.745], 宝塚駅: [135.36, 34.809], 明石駅: [134.993, 34.649], 須磨: [135.13, 34.645] };
    for (const [a, b] of [['三宮', '元町'], ['三宮', '灘'], ['西宮北口', '宝塚駅'], ['明石駅', '須磨']]) {
      const ks = routeTiles(idx, [P[a], P[b]]);
      const r = new LocalRouter(mergeTiles(ks.map(get))).routeSync({ point: P[a], heading: null }, P[b], {})[0];
      const f = full.routeSync({ point: P[a], heading: null }, P[b], {})[0];
      ok(same(r, f) && ks.length < tiles.size / 5, `${a}→${b}：${ks.length}タイル（全${tiles.size}）だけで同じルート（${Math.round(r.length)}m）`);
    }
    const fk = focusTiles(idx, P.三宮, 90);
    ok(fk.length >= 9 && fk.length <= 30, `GPSのまわり（4km）と進む先：${fk.length}タイル`);
    ok(tilesInBox(idx, [139, 35, 140, 36]).length === 0, '範囲の外にはタイルが無い');
  } else console.log('（実際の道路網が無いので②は飛ばす）');
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
