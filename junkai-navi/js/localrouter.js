// スマホの中でルートを計算する（公開のルートサーバーを使わない）。道路網は js/roadgraph.js
//
// ・ルートサーバー（Valhalla）と同じ形で答える：route(from, to, { alternates, via }) → ルート案の配列、matrix(from, targets) → 道のりの距離
// ・探し方：辺（道の区間の向き）ごとのダイクストラ法に、残りの直線距離の見込みを足す A* 探索
//   辺ごとに探すので、右左折の向きで時間を変えたり（右折は対向車を待つ）、右左折禁止・Uターン禁止をそのまま入れられる
// ・時間：道の種類ごとの速さ（市街地の流し。混み具合は入らない）＋ 曲がる時間 ＋ 曲がる回数を減らすための重み（Valhalla の maneuver_penalty と同じ考え）
// ・別ルート案：使った道を少し遅いとみなして探し直す（ペナルティ法）。重なりの多い案は捨てる
import { MANEUVER, RouterError } from './valhalla.js?v=101';
import { REV, F_SERVICE_MINOR, brg } from './roadgraph.js?v=101';

// 道の種類ごとの速さ（km/h）：0 国道（trunk）・1 主要地方道・2 県道・3 市道（幹線）・4 その他・5 住宅地・6 生活道路・7 敷地内の道
export const SPEED = [38, 34, 30, 26, 22, 18, 12, 12];
export const MAX_SPEED = 38;
export const COST = {
  maneuver: 15, // 曲がる（45度以上）ごと（秒）。曲がる回数を減らす
  right: 12, // 右折で対向車を待つ時間（秒）。日本は左側通行
  left: 5, // 左折
  slight: 2,
  uturn: 90, // 行き止まりでしかしない
  service: 30, // 敷地内の道に入る（ホテルの車寄せなど。通り抜けに使わない）
};
// 大通り（国道・主要地方道）に沿って走らない時（配車を待つ走り方。calm）：大通りの辺を CALM_MULT 倍遅いとみなす。
// 大通りは中央分離帯のある所が多く、沿って走ると反対側の依頼へ着くまでが長い（js/dispatch.js）。横切るだけなら短いので効かない
export const CALM_MULT = 3, MAIN_CLASS = 1, MAIN_RUN_M = 100;
const R = 6371008.8, RAD = Math.PI / 180;
const hav = (ax, ay, bx, by) => {
  const s = Math.sin(((by - ay) * RAD) / 2) ** 2 + Math.cos(ay * RAD) * Math.cos(by * RAD) * Math.sin(((bx - ax) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
};
const angle = (a, b) => { let d = (b - a + 540) % 360 - 180; return d; }; // a の向きから b の向きへ、右回りが正（度）

// 最小ヒープ（キーは数、値は辺の番号）
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], last = k.length - 1;
    const lk = k[last], lv = v[last];
    k.pop(); v.pop();
    if (last > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= last) break;
        if (c + 1 < last && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
  topKey() { return this.k[0]; }
}

export class LocalRouter {
  constructor(G) {
    this.G = G;
    const n = G.nE;
    this.dist = new Float64Array(n);
    this.len = new Float64Array(n);
    this.prev = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.done = new Uint32Array(n);
    this.gen = 0;
  }

  // 範囲の中か（範囲の外は、ルートサーバーに任せる）
  covers(p, marginM = 300) {
    const [w, s, e, n] = this.G.bbox, d = marginM / 111000;
    return p[0] >= w - d && p[0] <= e + d && p[1] >= s - d && p[1] <= n + d;
  }

  // ===== 辺の形 =====
  geomOf(e) { const G = this.G; return G.egeom[e] & ~REV; }
  isRev(e) { return (this.G.egeom[e] & REV) !== 0; }
  edgeLen(e) { return this.G.glen[this.geomOf(e)]; }
  // 辺の点（始点 → 終点）
  edgeCoords(e) {
    const G = this.G, g = this.geomOf(e), p0 = G.gp0[g], n = G.gp0[g + 1] - p0, out = new Array(n);
    for (let i = 0; i < n; i++) { const j = this.isRev(e) ? n - 1 - i : i; out[i] = [G.gpt[2 * (p0 + j)], G.gpt[2 * (p0 + j) + 1]]; }
    return out;
  }
  // 辺の点を、始点からの距離 a〜b（m）の部分だけ
  edgeSlice(e, a, b) {
    const c = this.edgeCoords(e), out = [];
    let acc = 0;
    for (let i = 0; i + 1 < c.length; i++) {
      const d = hav(c[i][0], c[i][1], c[i + 1][0], c[i + 1][1]);
      const s0 = acc, s1 = acc + d;
      const at = (s) => { const t = d > 0 ? (s - s0) / d : 0; return [c[i][0] + (c[i + 1][0] - c[i][0]) * t, c[i][1] + (c[i + 1][1] - c[i][1]) * t]; };
      if (s1 >= a && s0 <= b) {
        if (!out.length) out.push(at(Math.max(a, s0)));
        out.push(at(Math.min(b, s1)));
      }
      acc = s1;
      if (acc > b) break;
    }
    if (!out.length) out.push(c[0]);
    return out;
  }
  speedOf(e) { return SPEED[this.G.gclass[this.geomOf(e)]] / 3.6; }
  // 辺を走る時間（秒）
  edgeTime(e, frac = 1) { return (this.edgeLen(e) * frac) / this.speedOf(e); }
  twin(e) { const G = this.G, g = this.geomOf(e); return this.isRev(e) ? G.gfwd[g] : G.grev[g]; }

  // 辺 e から辺 f へ進めるか・進む時の時間（秒）と、ルート探しの重み。進めなければ null
  turn(e, f) {
    const G = this.G;
    const rs = G.restr.get(e);
    if (rs) {
      let only = false, ok = false;
      for (const r of rs) { if (r.only) { only = true; if (r.to === f) ok = true; } else if (r.to === f) return null; }
      if (only && !ok) return null;
    }
    const v = G.etarget[e];
    if (f === this.twin(e)) {
      // Uターン：ほかに進める道が無い（行き止まり）時だけ
      for (let x = G.first[v]; x < G.first[v + 1]; x++) if (x !== f) return null;
      return { time: COST.uturn, pen: COST.uturn };
    }
    const a = angle(G.eb1[e], G.eb0[f]), ad = Math.abs(a);
    let time = 0, pen = 0;
    if (ad >= 45) { time = a > 0 ? COST.right : COST.left; pen = COST.maneuver; }
    else if (ad >= 20) time = COST.slight;
    const gf = this.geomOf(f), ge = this.geomOf(e);
    if (G.gclass[gf] === 7 && G.gclass[ge] !== 7) pen += COST.service * ((G.gflags[gf] & F_SERVICE_MINOR) ? 2 : 1);
    return { time, pen };
  }

  // ===== 道に合わせる =====
  // p に近い道（radius m 以内）。heading があれば、その向きに走れる辺を優先する。戻り値 [{ e, off（辺の始点からの距離）, d（道までの距離）, pt }]
  snap(p, heading = null, radius = 120) {
    const G = this.G, cands = new Map();
    const cx = Math.floor(p[0] / G.cellX), cy = Math.floor(p[1] / G.cellY);
    const kx = Math.cos(p[1] * RAD) * 111320, ky = 110540;
    const reach = Math.max(1, Math.ceil(radius / 160));
    for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) {
      const arr = G.cells.get(G.cellKey(cx + dx, cy + dy));
      if (!arr) continue;
      for (const g of arr) {
        if (cands.has(g)) continue;
        const p0 = G.gp0[g], n = G.gp0[g + 1] - p0;
        let best = null, acc = 0;
        for (let i = 0; i + 1 < n; i++) {
          const ax = G.gpt[2 * (p0 + i)], ay = G.gpt[2 * (p0 + i) + 1], bx = G.gpt[2 * (p0 + i + 1)], by = G.gpt[2 * (p0 + i + 1) + 1];
          const Ax = (ax - p[0]) * kx, Ay = (ay - p[1]) * ky, Bx = (bx - p[0]) * kx, By = (by - p[1]) * ky;
          const DX = Bx - Ax, DY = By - Ay, L2 = DX * DX + DY * DY;
          const t = L2 > 0 ? Math.max(0, Math.min(1, -(Ax * DX + Ay * DY) / L2)) : 0;
          const d = Math.hypot(Ax + t * DX, Ay + t * DY), segLen = hav(ax, ay, bx, by);
          if (!best || d < best.d) best = { d, along: acc + t * segLen, pt: [ax + (bx - ax) * t, ay + (by - ay) * t], b: brg([ax, ay], [bx, by]) };
          acc += segLen;
        }
        cands.set(g, best);
      }
    }
    const out = [];
    for (const [g, c] of cands) {
      if (!c || c.d > radius) continue;
      const L = G.glen[g];
      const sv = G.gclass[g] === 7 ? 15 : 0; // 敷地内の道は、近くに普通の道があれば選ばない
      if (G.gfwd[g] >= 0) out.push({ e: G.gfwd[g], off: Math.min(L, c.along), d: c.d, pt: c.pt, b: c.b, score: c.d + sv });
      if (G.grev[g] >= 0) out.push({ e: G.grev[g], off: Math.max(0, L - c.along), d: c.d, pt: c.pt, b: (c.b + 180) % 360, score: c.d + sv });
    }
    // 向き：一番近い道から25m以内の道の中で、向きの合う辺を選ぶ（向きのために遠くの道へ飛ばない。GPS の向きは乱れることもある）
    if (heading != null && out.length) {
      const dmin = Math.min(...out.map((o) => o.d));
      for (const o of out) { const hd = Math.abs(angle(heading, o.b)); o.score += (o.d > dmin + 25 ? 2000 : 0) + (hd > 60 ? 1000 : hd * 0.3); } // 向きの合う辺が無ければ、一番近い道
    }
    out.sort((a, b) => a.score - b.score);
    return out;
  }

  // 行き先の辺：一番近い道（とその両方の向き）だけ。遠い道のほうが早く着くからといって、そちらに合わせない
  snapTarget(p, radius = 150) {
    const c = this.snap(p, null, radius);
    if (!c.length) return c;
    const dmin = c[0].d;
    return c.filter((o) => o.d <= dmin + 8).slice(0, 4);
  }

  // ===== 探す =====
  // starts：[{ e, off }]（off から辺の終わりまで走る）。targets：[{ e, off }]（辺の始めから off まで走る）。
  // 戻り値：{ cost, time, len, edges（通る辺の順）, s（使った出発）, t（使った到着）}。見つからなければ null
  search(starts, targets, { heur = null, limit = Infinity, extra = null } = {}) {
    const G = this.G, gen = ++this.gen;
    const { dist, len, prev, stamp, done } = this;
    const h = heur || (() => 0);
    const heap = new Heap();
    const tmap = new Map();
    for (const t of targets) { const a = tmap.get(t.e) || []; a.push(t); tmap.set(t.e, a); }
    let best = null;
    // 同じ辺の上で、出発より先に到着がある時はそのまま
    for (const s of starts) for (const t of tmap.get(s.e) || []) {
      if (t.off >= s.off) {
        const fr = (t.off - s.off) / Math.max(1e-9, this.edgeLen(s.e));
        const c = this.edgeTime(s.e, fr);
        if (!best || c < best.cost) best = { cost: c, time: c, len: t.off - s.off, edges: [s.e], s, t };
      }
    }
    const mult = (e) => (extra ? extra(e) : 1);
    for (const s of starts) {
      const L = this.edgeLen(s.e), fr = L > 0 ? (L - s.off) / L : 0;
      const c = this.edgeTime(s.e, fr) * mult(s.e);
      if (stamp[s.e] !== gen || c < dist[s.e]) {
        stamp[s.e] = gen; dist[s.e] = c; len[s.e] = L - s.off; prev[s.e] = -1;
        heap.push(c + h(G.etarget[s.e]), s.e);
      }
    }
    const startOf = new Map(starts.map((s) => [s.e, s]));
    while (heap.size) {
      if (best && heap.topKey() >= best.cost) break;
      const e = heap.pop();
      if (done[e] === gen) continue;
      done[e] = gen;
      const de = dist[e];
      if (de > limit) break;
      const v = G.etarget[e];
      for (let f = G.first[v]; f < G.first[v + 1]; f++) {
        const tr = this.turn(e, f);
        if (!tr) continue;
        const base = de + tr.time + tr.pen;
        const ts = tmap.get(f);
        if (ts) for (const t of ts) {
          const L = this.edgeLen(f), c = base + this.edgeTime(f, L > 0 ? t.off / L : 0) * mult(f);
          if (!best || c < best.cost) best = { cost: c, last: e, f, t, len: len[e] + t.off };
        }
        const nd = base + this.edgeTime(f) * mult(f);
        if (stamp[f] !== gen || nd < dist[f]) {
          if (done[f] === gen) continue;
          stamp[f] = gen; dist[f] = nd; len[f] = len[e] + this.edgeLen(f); prev[f] = e;
          heap.push(nd + h(G.etarget[f]), f);
        }
      }
    }
    if (!best) return null;
    if (best.edges) return best; // 同じ辺の上
    const edges = [best.f];
    for (let e = best.last; e >= 0; e = prev[e]) edges.push(e);
    edges.reverse();
    best.edges = edges;
    best.s = startOf.get(edges[0]);
    return best;
  }

  // 1つ先へ進む探し（1対多）：今いる所から各地点までの道のり（m）。matrix 用
  manyTargets(starts, targetsList, limitSec = 3600) {
    const G = this.G, gen = ++this.gen;
    const { dist, len, stamp, done } = this;
    const heap = new Heap();
    const want = new Map(); // 辺 → [{ i, off }]
    targetsList.forEach((ts, i) => ts.forEach((t) => { const a = want.get(t.e) || []; a.push({ i, off: t.off }); want.set(t.e, a); }));
    const res = targetsList.map(() => null), cost = targetsList.map(() => Infinity);
    let left = targetsList.length;
    for (const s of starts) {
      for (const w of want.get(s.e) || []) if (w.off >= s.off) { const c = this.edgeTime(s.e, (w.off - s.off) / Math.max(1e-9, this.edgeLen(s.e))); if (c < cost[w.i]) { cost[w.i] = c; res[w.i] = w.off - s.off; } }
      const L = this.edgeLen(s.e), c = this.edgeTime(s.e, L > 0 ? (L - s.off) / L : 0);
      if (stamp[s.e] !== gen || c < dist[s.e]) { stamp[s.e] = gen; dist[s.e] = c; len[s.e] = L - s.off; heap.push(c, s.e); }
    }
    const fixed = new Uint8Array(targetsList.length);
    while (heap.size && left > 0) {
      const top = heap.topKey();
      // まだ決まっていない地点のうち、今の最小より安いものは決まり
      cost.forEach((c, i) => { if (!fixed[i] && c <= top) { fixed[i] = 1; left--; } });
      if (top > limitSec) break;
      const e = heap.pop();
      if (done[e] === gen) continue;
      done[e] = gen;
      const v = G.etarget[e];
      for (let f = G.first[v]; f < G.first[v + 1]; f++) {
        const tr = this.turn(e, f);
        if (!tr) continue;
        const base = dist[e] + tr.time + tr.pen;
        for (const w of want.get(f) || []) {
          const L = this.edgeLen(f), c = base + this.edgeTime(f, L > 0 ? w.off / L : 0);
          if (c < cost[w.i]) { cost[w.i] = c; res[w.i] = len[e] + w.off; }
        }
        const nd = base + this.edgeTime(f);
        if (done[f] !== gen && (stamp[f] !== gen || nd < dist[f])) { stamp[f] = gen; dist[f] = nd; len[f] = len[e] + this.edgeLen(f); heap.push(nd, f); }
      }
    }
    return res;
  }

  heurTo(p) {
    const G = this.G, v = MAX_SPEED / 3.6;
    return (vtx) => hav(G.vlon[vtx] / 1e6, G.vlat[vtx] / 1e6, p[0], p[1]) / v;
  }

  // ===== ルート =====
  async route(from, to, { alternates = 2, via = [], calm = false } = {}) {
    return this.routeSync(from, to, { alternates, via, calm });
  }
  isMain(e) { return this.G.gclass[this.geomOf(e)] <= MAIN_CLASS; }
  routeSync(from, to, { alternates = 2, via = [], calm = false } = {}) {
    const calmX = calm ? (e) => (this.isMain(e) ? CALM_MULT : 1) : null;
    const s0 = this.snap(from.point, from.heading ?? null, 150);
    if (!s0.length) throw this.err(171, '近くに通れる道が見つかりませんでした');
    // 向きに合う辺（無ければ一番近い辺）から。向きが分からない時は、近い両方の向きから
    const starts = from.heading != null ? [s0[0]] : s0.filter((c) => c.d <= s0[0].d + 5).slice(0, 2);
    const stops = [...via, to];
    if (via.length) {
      // 通り抜ける地点を順に：前の区間の到着の辺からそのまま続ける（Uターンしない）
      let cur = starts, parts = [];
      for (let i = 0; i < stops.length; i++) {
        const ts = this.snapTarget(stops[i], i < via.length ? 200 : 150);
        if (!ts.length) { if (i < via.length) continue; throw this.err(171, '近くに通れる道が見つかりませんでした'); }
        const r = this.search(cur, ts, { heur: this.heurTo(stops[i]), extra: calmX });
        if (!r) throw this.err(442, 'この場所からは道が見つかりませんでした');
        parts.push(r);
        cur = [{ e: r.t.e, off: r.t.off, pt: r.t.pt }];
      }
      return [this.toTrip(parts, from.point, to)];
    }
    const ts = this.snapTarget(to, 150);
    if (!ts.length) throw this.err(171, '近くに通れる道が見つかりませんでした');
    const heur = this.heurTo(to);
    const first = this.search(starts, ts, { heur, extra: calmX });
    if (!first) throw this.err(442, 'この場所からは道が見つかりませんでした');
    const trips = [this.toTrip([first], from.point, to)];
    // 別ルート案：使った道を遅いとみなして探し直す。重なりが7割を超える案・2割以上遅い案は使わない
    const used = new Map();
    const mark = (r) => r.edges.forEach((e) => { const g = this.geomOf(e); used.set(g, (used.get(g) || 0) + 1); });
    mark(first);
    const results = [first];
    for (let k = 0; k < alternates * 2 && trips.length <= alternates; k++) {
      const pen = 1.4 + 0.3 * k;
      const r = this.search(starts, ts, { heur, extra: (e) => (used.has(this.geomOf(e)) ? pen : 1) * (calmX ? calmX(e) : 1) });
      if (!r) break;
      mark(r);
      const realT = this.pathTime(r);
      const lenR = r.edges.reduce((s, e) => s + this.edgeLen(e), 0);
      const overlap = Math.max(...results.map((q) => { const set = new Set(q.edges.map((e) => this.geomOf(e))); return r.edges.reduce((s, e) => s + (set.has(this.geomOf(e)) ? this.edgeLen(e) : 0), 0) / Math.max(1, lenR); }));
      if (overlap > 0.7 || realT > 1.2 * this.pathTime(first)) continue;
      results.push(r);
      trips.push(this.toTrip([r], from.point, to));
    }
    return trips;
  }

  // 経路の時間（秒。重みは入れない）
  pathTime(r) {
    const E = r.edges;
    if (E.length === 1) return this.edgeTime(E[0], Math.max(0, r.t.off - (r.s ? r.s.off : 0)) / Math.max(1e-9, this.edgeLen(E[0])));
    let t = this.edgeTime(E[0], (this.edgeLen(E[0]) - r.s.off) / Math.max(1e-9, this.edgeLen(E[0])));
    for (let i = 1; i < E.length; i++) {
      const tr = this.turn(E[i - 1], E[i]);
      t += (tr ? tr.time : 0) + (i === E.length - 1 ? this.edgeTime(E[i], r.t.off / Math.max(1e-9, this.edgeLen(E[i]))) : this.edgeTime(E[i]));
    }
    return t;
  }

  // ===== 答えの形（Valhalla の parseTrip と同じ）=====
  toTrip(parts, fromPt, toPt) {
    const coords = [];
    const push = (pts) => { for (const p of pts) { const l = coords[coords.length - 1]; if (!l || Math.abs(l[0] - p[0]) > 1e-9 || Math.abs(l[1] - p[1]) > 1e-9) coords.push(p); } };
    const marks = []; // [辺, その辺の始まりの coords の番号]
    let time = 0, mainM = 0, run = 0; // mainM：大通りに沿って続けて MAIN_RUN_M 以上走る長さ（横切るだけの所は数えない）
    const endRun = () => { if (run >= MAIN_RUN_M) mainM += run; run = 0; };
    for (const r of parts) {
      const E = r.edges;
      time += this.pathTime(r);
      for (let i = 0; i < E.length; i++) {
        const L = this.edgeLen(E[i]);
        const a = i === 0 ? r.s.off : 0, b = i === E.length - 1 ? r.t.off : L;
        if (this.isMain(E[i])) run += Math.max(0, b - a); else endRun();
        if (i > 0) marks.push([E[i - 1], E[i], coords.length - 1]);
        push(this.edgeSlice(E[i], a, Math.max(a, b)));
      }
    }
    endRun();
    if (coords.length < 2) push([coords[0] || fromPt, toPt]);
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
    return { coords, cum, length: cum[cum.length - 1], time, maneuvers: this.maneuvers(marks, cum, parts), hwyM: 0, tollM: 0, mainM, startOn: false, local: true };
  }

  nameOf(e) { return this.G.names[this.G.gname[this.geomOf(e)]] || ''; }

  // 曲がる所の案内：交差点（ほかにも進める道がある所）で、45度以上曲がる時。
  // 20〜45度の分かれ道は、ほかにもっとまっすぐな道があり、しかも通りの名前が変わる時だけ「右方向・左方向」
  maneuvers(marks, cum, parts) {
    const G = this.G, out = [];
    for (const [e, f, idx] of marks) {
      const v = G.etarget[e];
      let options = 0, straighter = false;
      const a = angle(G.eb1[e], G.eb0[f]), ad = Math.abs(a);
      for (let x = G.first[v]; x < G.first[v + 1]; x++) {
        if (x === this.twin(e) || !this.turn(e, x)) continue;
        options++;
        if (x !== f && Math.abs(angle(G.eb1[e], G.eb0[x])) < ad) straighter = true;
      }
      let type = null;
      if (f === this.twin(e)) type = 12;
      else if (options < 2 && !(ad >= 60 && this.nameOf(e) !== this.nameOf(f))) continue; // 道なり（ほかに進める道が無く、同じ通りが曲がっているだけ）
      else if (ad >= 150) type = a > 0 ? 11 : 14;
      else if (ad >= 45) type = a > 0 ? 10 : 15;
      else if (ad >= 20 && straighter && this.nameOf(e) !== this.nameOf(f)) type = a > 0 ? 9 : 16;
      if (type == null) continue;
      const def = MANEUVER[type];
      // 曲がった先の通りの名前（名前の無い短い区間なら、その先の名前）
      let street = this.nameOf(f);
      out.push({ at: cum[Math.min(idx, cum.length - 1)], type, kind: def.kind, ja: def.ja, action: def.action, right: !!def.right, uturn: !!def.uturn, street, announced: null });
    }
    void parts;
    return out;
  }

  // ===== 道のりの距離（matrix）=====
  async matrix(from, targets) { return this.matrixSync(from, targets); }
  matrixSync(from, targets) {
    const s0 = this.snap(from.point, from.heading ?? null, 150);
    if (!s0.length) throw this.err(171, '近くに通れる道が見つかりませんでした');
    const starts = from.heading != null ? [s0[0]] : s0.slice(0, 2);
    const tl = targets.map((p) => this.snapTarget(p, 200));
    const res = this.manyTargets(starts, tl);
    return res.map((m) => (m == null ? null : m));
  }

  err(code, msg) { const e = new RouterError(msg); e.code = code; return e; }
}
