// よく手上げがある通り（乗務員の経験。営業ログにまだ表れていない所も含む、前もっての知識＝事前分布）
//
// 営業ログは自分が乗せた乗車だけなので、通ったことの少ない通りの手上げは見えない（観測の偏り）。
// 経験で「よく手が挙がる」とわかっている通りは、需要の見込みに足し、ルート上の手上げの色付けにも入れる。
// 座標は地図から読んだおおよその位置（地図に細い線で出すので、ずれていれば直す）
//
// prof：時間帯の傾向（0〜23時、0〜1）。w：特に多い所の強さの倍率（無ければ1）。day：平日・休日の倍率（無ければ1）
const DAY = [0.5, 0.4, 0.2, 0.1, 0.1, 0.1, 0.2, 0.4, 0.6, 0.7, 0.7, 0.7, 0.8, 0.8, 0.8, 0.8, 0.9, 0.9, 1.0, 1.0, 0.9, 0.8, 0.8, 0.7];
export const HAIL_STREETS = [
  { id: 'ikuta', name: '生田新道（ドン・キホーテ前→北野坂）', prof: DAY, path: [[135.1940, 34.6952], [135.1924, 34.6954], [135.1907, 34.6956]] },
  { id: 'flower', name: 'フラワーロード（神戸阪急→税関前・上下）', prof: DAY, path: [[135.1960, 34.6940], [135.1962, 34.6922], [135.1960, 34.6898], [135.1963, 34.6880], [135.1975, 34.6858]] },
  { id: 'chuo', name: '三宮中央通り（国際会館→大丸前）', prof: DAY, path: [[135.1958, 34.6919], [135.1915, 34.6911], [135.1880, 34.6903]] },
  { id: 'sakae', name: '栄町通', prof: DAY, path: [[135.1880, 34.6886], [135.1840, 34.6878], [135.1795, 34.6870]] },
  { id: 'chuo-s', name: '三宮中央通りの一つ南の通り', prof: DAY, path: [[135.1957, 34.6910], [135.1915, 34.6902], [135.1882, 34.6895]] },
  // 特に多い所（短い区間。w：強さの倍率）：神戸阪急の前と、フラワーロードをはさんだ反対側（センター街の入口側）
  { id: 'hankyu', name: '神戸阪急前', prof: DAY, w: 1.5, path: [[135.1965, 34.6940], [135.1966, 34.6928]] },
  { id: 'center', name: 'センター街側（神戸阪急の向かい）', prof: DAY, w: 1.5, path: [[135.1957, 34.6938], [135.1957, 34.6926]] },
  // 三宮プラザ → 元町 → ウインズ神戸（JRの高架の南側の道。競馬のあとのお客様も）
  { id: 'plaza-wins', name: '三宮プラザ→元町→ウインズ神戸', prof: DAY, day: { on: 0.9, off: 1.3 }, path: [[135.1930, 34.6934], [135.1900, 34.6918], [135.1866, 34.6898], [135.1840, 34.6868], [135.1812, 34.6828]] },
  // アトア（神戸ポートミュージアム・新港町）の前。ル・パン総本店（Lepan Main Branch）の前とも（水族館帰りの観光客）
  { id: 'atoa', name: 'アトア前・ル・パン総本店前', prof: DAY, w: 1.5, day: { on: 0.8, off: 1.3 }, path: [[135.1960, 34.6843], [135.1960, 34.6831]] },
];
export const STREET_M = 45; // 通りから45m以内（車線・歩道の幅と、位置のずれ）を「その通り」とみなす

const M_LAT = 110540;
const mLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
// 点 p から折れ線 path までの距離（m）
export function distToPath(p, path) {
  const kx = mLng(p[1]);
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const ax = (path[i][0] - p[0]) * kx, ay = (path[i][1] - p[1]) * M_LAT;
    const bx = (path[i + 1][0] - p[0]) * kx, by = (path[i + 1][1] - p[1]) * M_LAT;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
// その時刻の通りの手上げの強さ（0〜1）
// rel：営業ログから求めた、その時刻の手上げの起きやすさ（流しの乗車 ÷ 空車で走った時間。1日の一番高い時を1）。
// あれば手で置いた傾向の代わりに使う（経験の「どの通りか」と、データの「どの時間か」を組み合わせる）。0 にはしない（通りの知識は残す）
export function streetTime(s, date, off = false, rel = null) {
  if (rel) { const v = rel(date); if (v != null) return 0.3 + 0.7 * Math.max(0, Math.min(1, v)); }
  const h = date.getHours();
  let f = s.prof[h];
  if (off && s.prof === DAY && h >= 10 && h <= 19) f = Math.min(1, f * 1.15); // 休日の昼は観光・買い物の人で少し多く
  if (off && s.prof === DAY && (h === 7 || h === 8)) f *= 0.6; // 休日は朝の通勤が無い
  return f;
}
// 行き先に選ぶかを決める、その時刻・曜日の通りの需要の強さ（0〜）。streetTime と違って下限を置かない
// （営業ログで手上げが少ない時間・曜日は 0 に近くなり、行き先に選ばない）
export function streetDemand(s, date, off = false, rel = null) {
  let f;
  if (rel) { const v = rel(date); f = v == null ? null : Math.max(0, Math.min(1, v)); }
  if (f == null) f = streetTime(s, date, off, null);
  return f * (s.w || 1) * ((s.day && s.day[off ? 'off' : 'on']) || 1);
}
// 地点 p の、よく手上げがある通りの強さ：{ f：0〜1（通りからの距離で弱まる）, s：通り }。近くに無ければ null
export function streetAt(p, date, off = false, rel = null) {
  let best = null;
  for (const s of HAIL_STREETS) {
    const d = distToPath(p, s.path);
    if (d > 2 * STREET_M) continue;
    const f = Math.min(1, streetTime(s, date, off, rel) * (s.w || 1) * Math.exp(-(d * d) / (2 * STREET_M * STREET_M)));
    if (!best || f > best.f) best = { f, s, d };
  }
  return best;
}
// 通りに沿って間隔 stepM ごとの点（需要の見込みに足す点）
export function streetPoints(s, stepM = 80) {
  const out = [];
  for (let i = 0; i + 1 < s.path.length; i++) {
    const [a, b] = [s.path[i], s.path[i + 1]];
    const L = Math.hypot((b[0] - a[0]) * mLng(a[1]), (b[1] - a[1]) * M_LAT);
    const n = Math.max(1, Math.round(L / stepM));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  out.push(s.path[s.path.length - 1]);
  return out;
}
export const streetsGeoJSON = () => ({ type: 'FeatureCollection', features: HAIL_STREETS.map((s) => ({ type: 'Feature', properties: { name: s.name }, geometry: { type: 'LineString', coordinates: s.path } })) });
