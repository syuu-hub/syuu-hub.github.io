// 道路網のタイル（tools/split_graph.mjs が作る data/roads/）を、GPSのまわりとルートが通る範囲だけ読み、1つの道路網にまとめる
// まとめた道路網は roadgraph.js の parseGraph と同じ形（LocalRouter がそのまま使える）
import { prepare, REV } from './roadgraph.js?v=101';

export function parseTile(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'JKRT') throw new Error('道路網のタイルではありません');
  const u = (i) => dv.getUint32(4 + i * 4, true);
  const nV = u(1), nE = u(2), nG = u(3), nS = u(4), nR = u(5), nameBytes = u(6);
  let off = 32;
  const take = (T, n) => { const a = new T(buf, off, n); off += n * T.BYTES_PER_ELEMENT; off += -off & 3; return a; };
  const T = {
    nV, nE, nG, nS, nR,
    vgid: take(Uint32Array, nV), vlon: take(Int32Array, nV), vlat: take(Int32Array, nV),
    esrc: take(Uint32Array, nE), etgt: take(Uint32Array, nE), egeom: take(Uint32Array, nE), egid: take(Uint32Array, nE),
    ggid: take(Uint32Array, nG), glen: take(Float32Array, nG), gname: take(Uint32Array, nG), gshape: take(Uint32Array, nG + 1),
    gclass: take(Uint8Array, nG), gflags: take(Uint8Array, nG),
    shape: take(Int32Array, 2 * nS),
    rfrom: take(Uint32Array, nR), rto: take(Uint32Array, nR), ronly: take(Uint8Array, nR),
  };
  T.names = new TextDecoder().decode(new Uint8Array(buf, off, nameBytes)).split('\n');
  return T;
}

// タイルの集まり → 道路網（点・区間・辺は全体の番号で重ならないようにまとめる。右左折禁止は両方の辺がある物だけ）
// 点・区間・辺は全体の番号の順に並べる（全部のタイルをまとめると元の道路網とまったく同じになり、同じ長さの道の選び方も変わらない）
export function mergeTiles(tiles, bbox = null) {
  const V = new Map(), S = new Map(), E = new Map(), R = [];
  for (const T of tiles) {
    for (let i = 0; i < T.nV; i++) if (!V.has(T.vgid[i])) V.set(T.vgid[i], [T.vlon[i], T.vlat[i]]);
    for (let i = 0; i < T.nG; i++) if (!S.has(T.ggid[i])) S.set(T.ggid[i], [T, i]);
    for (let i = 0; i < T.nE; i++) if (!E.has(T.egid[i])) E.set(T.egid[i], [T.vgid[T.esrc[i]], T.vgid[T.etgt[i]], T.ggid[T.egeom[i] & ~REV], (T.egeom[i] & REV) !== 0]);
    for (let i = 0; i < T.nR; i++) R.push([T.rfrom[i], T.rto[i], T.ronly[i]]);
  }
  const num = (m) => Float64Array.from(m.keys()).sort();
  const vk = num(V), sk = num(S), ek = num(E);
  const vi = new Map(), si = new Map(), ei = new Map();
  vk.forEach((k, i) => vi.set(k, i)); sk.forEach((k, i) => si.set(k, i)); ek.forEach((k, i) => ei.set(k, i));
  const nV = vk.length, nG = sk.length;
  const vlon = new Int32Array(nV), vlat = new Int32Array(nV);
  vk.forEach((k, i) => { const p = V.get(k); vlon[i] = p[0]; vlat[i] = p[1]; });
  const names = [], nmap = new Map();
  const glen = new Float32Array(nG), gname = new Uint32Array(nG), gclass = new Uint8Array(nG), gflags = new Uint8Array(nG), gshape = new Uint32Array(nG + 1);
  let nS = 0;
  sk.forEach((k, i) => { const [T, j] = S.get(k); nS += T.gshape[j + 1] - T.gshape[j]; gshape[i + 1] = nS; });
  const shape = new Int32Array(2 * nS);
  sk.forEach((k, i) => {
    const [T, j] = S.get(k);
    glen[i] = T.glen[j]; gclass[i] = T.gclass[j]; gflags[i] = T.gflags[j];
    const nm = T.names[T.gname[j]] || '';
    let ni = nmap.get(nm); if (ni == null) { ni = names.length; nmap.set(nm, ni); names.push(nm); }
    gname[i] = ni;
    shape.set(T.shape.subarray(2 * T.gshape[j], 2 * T.gshape[j + 1]), 2 * gshape[i]);
  });
  // 辺は全体の番号の順（＝始点の順。元の道路網は始点ごとに並んでいる）。念のため始点の順に数え直す
  const nE = ek.length;
  const first = new Uint32Array(nV + 1);
  const src = new Uint32Array(nE);
  ek.forEach((k, i) => { src[i] = vi.get(E.get(k)[0]); first[src[i] + 1]++; });
  for (let v = 0; v < nV; v++) first[v + 1] += first[v];
  const pos = first.slice(0, nV), newId = new Uint32Array(nE);
  const etarget = new Uint32Array(nE), egeom = new Uint32Array(nE);
  ek.forEach((k, i) => {
    const [, t, g, rev] = E.get(k), at = pos[src[i]]++;
    newId[i] = at; etarget[at] = vi.get(t); egeom[at] = (si.get(g) | (rev ? REV : 0)) >>> 0;
  });
  const G = { version: 1, nV, nE, nG, nS, vlon, vlat, first, etarget, egeom, glen, gname, gshape, gclass, gflags, shape, names };
  const seen = new Set(), rf = [], rt = [], ro = [];
  for (const [a, b, only] of R) {
    const ea = ei.get(a), eb = ei.get(b);
    if (ea == null || eb == null) continue;
    const k = `${a}:${b}`; if (seen.has(k)) continue; seen.add(k);
    rf.push(newId[ea]); rt.push(newId[eb]); ro.push(only);
  }
  G.nR = rf.length; G.rfrom = Uint32Array.from(rf); G.rto = Uint32Array.from(rt); G.ronly = Uint8Array.from(ro);
  if (bbox) G.bbox = bbox;
  else {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (let i = 0; i < nV; i++) { w = Math.min(w, vlon[i]); e = Math.max(e, vlon[i]); s = Math.min(s, vlat[i]); n = Math.max(n, vlat[i]); }
    G.bbox = nV ? [w / 1e6, s / 1e6, e / 1e6, n / 1e6] : [0, 0, 0, 0];
  }
  return prepare(G);
}

// ===== どのタイルを読むか =====
const M_LAT = 111320;
export const tileKey = (idx, x, y) => `${Math.floor((x - idx.origin[0]) / idx.tile[0])}_${Math.floor((y - idx.origin[1]) / idx.tile[1])}`;
// 範囲 [西, 南, 東, 北] にかかるタイル（あるものだけ）
export function tilesInBox(idx, [w, s, e, n]) {
  const out = [];
  const x0 = Math.floor((w - idx.origin[0]) / idx.tile[0]), x1 = Math.floor((e - idx.origin[0]) / idx.tile[0]);
  const y0 = Math.floor((s - idx.origin[1]) / idx.tile[1]), y1 = Math.floor((n - idx.origin[1]) / idx.tile[1]);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = `${x}_${y}`; if (idx.tiles[k]) out.push(k); }
  return out;
}
export function boxAround(points, marginM) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of points) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const dy = marginM / M_LAT, dx = marginM / (M_LAT * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dx, s - dy, e + dx, n + dy];
}
// GPSのまわり（半径 R_M）と、進む向きの先（AHEAD_M 先を中心に半径 R_M）
export const TILES = { R_M: 4000, AHEAD_M: 4000, ROUTE_MARGIN_M: 2000, KEEP: 60 };
export function focusTiles(idx, p, heading = null) {
  const set = new Set(tilesInBox(idx, boxAround([p], TILES.R_M)));
  if (heading != null && Number.isFinite(heading)) {
    const r = (heading * Math.PI) / 180, d = TILES.AHEAD_M;
    const q = [p[0] + (d * Math.sin(r)) / (M_LAT * Math.cos((p[1] * Math.PI) / 180)), p[1] + (d * Math.cos(r)) / M_LAT];
    for (const k of tilesInBox(idx, boxAround([q], TILES.R_M))) set.add(k);
  }
  return [...set];
}
// ルートが通りそうな範囲：出発・行き先・経由地を囲む四角を、長さの15%（最低2km）広げた所
export function routeTiles(idx, points) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of points) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const span = Math.hypot((e - w) * M_LAT * Math.cos((((s + n) / 2) * Math.PI) / 180), (n - s) * M_LAT);
  return tilesInBox(idx, boxAround(points, Math.max(TILES.ROUTE_MARGIN_M, span * 0.15)));
}
