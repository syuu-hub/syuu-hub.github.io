// 巡回ナビ：道路網（tools/build_graph.py が作る1つのファイル）を、約3.5km四方のタイルに分ける
//   node tools/split_graph.mjs data/kobe-roads.bin.gz data/roads
// スマホはGPSのまわりと、ルートが通る範囲のタイルだけを読む（js/roadtiles.js）
//
// タイル（gzip）'JKRT' の中身（リトルエンディアン。4バイトごとにそろえる）
//   'JKRT'・版・点の数 nV・辺の数 nE・区間の数 nG・途中の点の数 nS・右左折禁止の数 nR・名前のバイト数
//   点：全体の番号・経度・緯度（100万分の1度）
//   辺：始点・終点（タイルの中の点の番号）・区間（タイルの中の番号。最上位ビット＝逆向き）・全体の番号
//   区間：全体の番号・長さ・名前（タイルの中の番号）・途中の点の最初の番号（nG+1）・種類・印、途中の点（差）
//   右左折禁止：来る辺・行く辺（全体の番号）・「〜へしか行けない」か、名前（改行区切り）
// タイルには、タイルにかかる（点がひとつでも入る）区間を丸ごと入れる（隣のタイルとは区間・点の全体の番号でつなぐ）
// index.json：{ version, stamp（中身の印）, tile: [幅, 高さ]（度）, origin: [西, 南], bbox, tiles: { "x_y": [点の数, バイト数] }, vertices }
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseGraph, REV } from '../js/roadgraph.js';

export const TILE = [0.04, 0.03];
export const ORIGIN = [134.8, 34.4];
export function splitGraph(G, tile = TILE, origin = ORIGIN) {
  const tileOf = (x, y) => `${Math.floor((x - origin[0]) / tile[0])}_${Math.floor((y - origin[1]) / tile[1])}`;
  // 区間ごとに、かかるタイル
  const segTiles = new Map(); // tile → Set(g)
  for (let g = 0; g < G.nG; g++) {
    const p0 = G.gp0[g], n = G.gp0[g + 1] - p0;
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(tileOf(G.gpt[2 * (p0 + i)], G.gpt[2 * (p0 + i) + 1]));
    for (const t of seen) { let s = segTiles.get(t); if (!s) segTiles.set(t, (s = new Set())); s.add(g); }
  }
  // 来る辺 → 右左折禁止
  const rByFrom = new Map();
  for (let i = 0; i < G.nR; i++) { const a = rByFrom.get(G.rfrom[i]) || []; a.push(i); rByFrom.set(G.rfrom[i], a); }
  const out = new Map();
  for (const [t, set] of segTiles) {
    const segs = [...set].sort((a, b) => a - b);
    const vmap = new Map(), vs = [];
    const V = (v) => { let i = vmap.get(v); if (i == null) { i = vs.length; vmap.set(v, i); vs.push(v); } return i; };
    const gl = new Map(segs.map((g, i) => [g, i]));
    const edges = [];
    for (const g of segs) for (const e of [G.gfwd[g], G.grev[g]]) if (e >= 0) edges.push([V(G.esource[e]), V(G.etarget[e]), gl.get(g) | ((G.egeom[e] & REV) ? REV : 0), e]);
    const names = [], nmap = new Map();
    const N = (s) => { let i = nmap.get(s); if (i == null) { i = names.length; nmap.set(s, i); names.push(s); } return i; };
    const shape = [], soff = [0];
    for (const g of segs) { for (let s = G.gshape[g]; s < G.gshape[g + 1]; s++) shape.push(G.shape[2 * s], G.shape[2 * s + 1]); soff.push(shape.length / 2); }
    const restr = [];
    for (const [, , , e] of edges) for (const i of rByFrom.get(e) || []) restr.push([G.rfrom[i], G.rto[i], G.ronly[i]]);
    out.set(t, encodeTile({ vs, vlon: vs.map((v) => G.vlon[v]), vlat: vs.map((v) => G.vlat[v]), edges, segs, glen: segs.map((g) => G.glen[g]), gname: segs.map((g) => N(G.names[G.gname[g]] || '')), soff, gclass: segs.map((g) => G.gclass[g]), gflags: segs.map((g) => G.gflags[g]), shape, restr, names }));
  }
  return out;
}

function encodeTile(T) {
  const nV = T.vs.length, nE = T.edges.length, nG = T.segs.length, nS = T.shape.length / 2, nR = T.restr.length;
  const nameBytes = Buffer.from(T.names.join('\n'), 'utf8');
  const parts = [];
  const head = Buffer.alloc(32); head.write('JKRT', 0, 'latin1');
  [1, nV, nE, nG, nS, nR, nameBytes.length].forEach((v, i) => head.writeUInt32LE(v, 4 + i * 4));
  parts.push(head);
  const arr = (T2, a) => { const x = T2.from(a); const b = Buffer.from(x.buffer, x.byteOffset, x.byteLength); parts.push(b); const pad = -b.length & 3; if (pad) parts.push(Buffer.alloc(pad)); };
  arr(Uint32Array, T.vs); arr(Int32Array, T.vlon); arr(Int32Array, T.vlat);
  arr(Uint32Array, T.edges.map((e) => e[0])); arr(Uint32Array, T.edges.map((e) => e[1])); arr(Uint32Array, T.edges.map((e) => e[2] >>> 0)); arr(Uint32Array, T.edges.map((e) => e[3]));
  arr(Uint32Array, T.segs); arr(Float32Array, T.glen); arr(Uint32Array, T.gname); arr(Uint32Array, T.soff); arr(Uint8Array, T.gclass); arr(Uint8Array, T.gflags);
  arr(Int32Array, T.shape);
  arr(Uint32Array, T.restr.map((r) => r[0])); arr(Uint32Array, T.restr.map((r) => r[1])); arr(Uint8Array, T.restr.map((r) => r[2]));
  parts.push(nameBytes);
  return { buf: gzipSync(Buffer.concat(parts), { level: 9 }), nV };
}

if (process.argv[1] && process.argv[1].endsWith('split_graph.mjs')) {
  const [src, dst] = process.argv.slice(2);
  const b = gunzipSync(readFileSync(src));
  const G = parseGraph(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const tiles = splitGraph(G);
  if (existsSync(dst)) rmSync(dst, { recursive: true });
  mkdirSync(dst, { recursive: true });
  const idx = { version: G.version, tile: TILE, origin: ORIGIN, bbox: G.bbox, vertices: G.nV, tiles: {} };
  // stamp：中身が変わった時だけ変わる印（スマホは ?s=stamp で読むので、同じ週のタイルは保存した物をすぐ使える）
  const h = createHash('sha1');
  for (const [t, { buf }] of [...tiles].sort()) { h.update(t); h.update(buf); }
  idx.stamp = h.digest('hex').slice(0, 12);
  let bytes = 0, maxB = 0;
  for (const [t, { buf, nV }] of [...tiles].sort()) { writeFileSync(join(dst, `${t}.bin.gz`), buf); idx.tiles[t] = [nV, buf.length]; bytes += buf.length; maxB = Math.max(maxB, buf.length); }
  writeFileSync(join(dst, 'index.json'), JSON.stringify(idx));
  console.error(`タイル ${tiles.size}・合計 ${Math.round(bytes / 1024)}KB・最大 ${Math.round(maxB / 1024)}KB`);
}
