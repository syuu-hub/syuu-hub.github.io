// 営業区域（神戸市域交通圏・A地域）と拠点エリア（神戸市・各区・各市）：data/kobe-area.json（tools/make_area.py で作る）
//   { name, bbox, polygons: [[外の輪, 穴…]], areas: [{ name, polygons }] }  輪は [[経度, 緯度], …]
import { fetchT } from './sources.js?v=101';

export const AREA_URL = new URL('../data/kobe-area.json', import.meta.url).href;
const M_LAT = 111320;

// 多角形の中か（偶奇の規則。穴も同じ数え方で抜ける）
function inRings(rings, x, y) {
  let c = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}
const bboxOf = (polys) => {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [w, s, e, n];
};

// 形（多角形の集まり）：contains(p)・dist(p)（中なら0、外なら一番近い境い目までの m）・nearest(p)（一番近い境い目の点）
export class Shape {
  constructor(name, polygons) {
    this.name = name; this.polygons = polygons || []; this.bbox = bboxOf(this.polygons);
    // 代表の点：多角形の頂点の平均に一番近い、中の点（大きい多角形の外の輪の頂点の平均。中に無ければ中の格子点）
    this.center = this.findCenter();
  }
  contains([x, y]) {
    const [w, s, e, n] = this.bbox;
    if (x < w || x > e || y < s || y > n) return false;
    return this.polygons.some((p) => inRings(p, x, y));
  }
  nearest([x, y]) {
    const kx = M_LAT * Math.cos((y * Math.PI) / 180);
    let best = null, bd = Infinity;
    for (const p of this.polygons) for (const r of p) {
      for (let i = 1; i < r.length; i++) {
        const ax = (r[i - 1][0] - x) * kx, ay = (r[i - 1][1] - y) * M_LAT, bx = (r[i][0] - x) * kx, by = (r[i][1] - y) * M_LAT;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        const px = ax + t * dx, py = ay + t * dy, d = px * px + py * py;
        if (d < bd) { bd = d; best = [x + px / kx, y + py / M_LAT]; }
      }
    }
    return { point: best, dist: Math.sqrt(bd) };
  }
  dist(p) { return this.contains(p) ? 0 : this.nearest(p).dist; }
  findCenter() {
    if (!this.polygons.length) return null;
    let big = this.polygons[0];
    for (const p of this.polygons) if (p[0].length > big[0].length) big = p;
    let sx = 0, sy = 0;
    for (const [x, y] of big[0]) { sx += x; sy += y; }
    const c = [sx / big[0].length, sy / big[0].length];
    if (this.contains(c)) return c;
    const [w, s, e, n] = this.bbox;
    let best = null, bd = Infinity;
    for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
      const q = [w + ((e - w) * i) / 20, s + ((n - s) * j) / 20];
      const d = (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2;
      if (d < bd && this.contains(q)) { bd = d; best = q; }
    }
    return best || c;
  }
}

// 読み込んだ区域：zone（営業区域）、areas（拠点エリアに選べる形の一覧）
export function parseArea(j) {
  if (!j || !Array.isArray(j.polygons)) return null;
  return { zone: new Shape(j.name || '営業区域', j.polygons), areas: (j.areas || []).map((a) => new Shape(a.name, a.polygons)) };
}
export async function loadArea(url = AREA_URL) {
  try {
    const res = await fetchT(url, {}, 20000);
    return res.ok ? parseArea(await res.json()) : null;
  } catch { return null; }
}

// 拠点エリアの使い方：off＝使わない、return＝拠点へ向かいながら途中の需要エリアを回る（着いたらその中で巡回）、stay＝拠点の中だけで巡回
export const HOME_MODES = { off: '使わない', return: '拠点に向かって帰りながら巡回', stay: '拠点の中で巡回' };
export const HOME = { PROGRESS_M: 300 }; // 帰りながら：行き先は今より PROGRESS_M 以上、拠点に近づく所だけ
