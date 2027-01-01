// 配車を待つ走り方：ふだんアプリ配車（GO・Uber など）や無線の配車が多い時間・エリアでは、
// 遠くの需要エリアへ移っていかず、配車の多い範囲（半径約1km）の中を南北にジグザグに走って待つ
//
// 根拠
//  ・配車アプリは、依頼のまわりの空車から、迎えに着くまでの時間が短い車を選ぶ（Uber は数秒ためて、まとめて組み合わせる。
//    Uber Marketplace「Matching」）。配車の多い範囲から離れると、選ばれる機会そのものが減る
//  ・同じ範囲の中を小さく回ると、どの方向の依頼にも近い（大通りを一方向へ流すと、後ろの依頼は着くまでが長い）
//  ・神戸は東西に細長く、大通り（国道2号・43号・山手幹線）は東西に通る。南北に動くと、短い距離で何本もの大通りを渡れる
//    （南北のジグザグは乗務員の経験。効き目は、空車になってから配車が来るまでの時間で確かめる）
//  ・大通りには中央分離帯のある所が多く、沿って走ると反対側の依頼へは回り込みが要る。待つ間のルートは、大通りに沿って
//    走らない（横切るだけ）ようにする（js/localrouter.js の calm。大通りの辺を3倍遅いとみなし、ルート案の比べでも沿って走る長さを減点）
// 決め方（営業ログから。決め打ちの場所は使わない）
//  ・今の時刻の前後（幅 ST 分）・同じ日の種類（平日／休日）の配車の乗車を重く数え、乗車地の密度（幅 H_M）が一番高い所を中心にする
//  ・「配車が多い時間」：空車で走った時間あたりの配車の数が、1日の平均以上（日報に空車の時間が無い時は、配車の時刻の集まり具合で）
//  ・「配車が多いエリア」：その時刻の配車のうち SHARE 以上が、中心から半径 R_M の中で、MIN_RIDES 件分以上。
//    そのうち同じ日の種類（平日／休日）の配車が MIN_SAME 件分以上（平日の記録だけで休日に待たない）
import { rideType } from './csv.js?v=101';
import { isOffDay } from './calendar.js?v=101';
import { haversine } from './geo.js?v=101';

export const WAIT = { R_M: 1000, H_M: 500, ST: 60, MIN_RIDES: 3, MIN_SAME: 2, SHARE: 0.3, MIN_REL: 1, GO_M: 3000, ZIG: 0.4, STEP_M: 250, MAIN_SEC: 0.12, OTHER_DAY: 0.3 };
// 配車の乗車（アプリ配車・無線。予約は時刻を決めて迎えに行くので入れない）
export const isDispatch = (r) => rideType(r) === 'app' && !/予約/.test(r.kind || '') && Number.isFinite(r.lat) && Number.isFinite(r.lng);
const todOf = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const gauss = (a, b, st) => { const m = Math.abs(a - b) % 1440, d = Math.min(m, 1440 - m); return Math.exp(-(d * d) / (2 * st * st)); };

// 今の時刻・日の種類での、配車の乗車の重み
export function dispatchWeights(rides, now, st = WAIT.ST) {
  const tod = now.getHours() * 60 + now.getMinutes(), off = isOffDay(now);
  return rides.map((r) => gauss(todOf(r.t), tod, st) * (isOffDay(new Date(r.t)) === off ? 1 : WAIT.OTHER_DAY));
}

// 今が「配車が多い時間」か：rel ＝ 今の配車の起きやすさ ÷ 1日の平均（1以上なら多い）
// rate：model.js の pickupRateByTime（配車の乗車・空車の時間から）。無ければ、配車の時刻の集まり具合（乗車のあった時刻の平均と比べる）
export function dispatchRel(rides, now, rate = null) {
  if (rate) {
    const r = rate(now);
    return rate.mean > 0 ? r / rate.mean : 0;
  }
  if (!rides.length) return 0;
  const tods = rides.map((r) => todOf(r.t));
  const I = (t) => tods.reduce((s, x) => s + gauss(x, t, WAIT.ST), 0);
  const mean = tods.reduce((s, t) => s + I(t), 0) / tods.length;
  return mean > 0 ? I(now.getHours() * 60 + now.getMinutes()) / mean : 0;
}

// 配車を待つ範囲：{ key, center, r, n（その時刻の配車の件数分）, share, rel, name } か null
export function waitZone(rides, now, { rate = null } = {}) {
  const D = rides.filter(isDispatch);
  if (D.length < WAIT.MIN_RIDES) return null;
  const rel = dispatchRel(D, now, rate);
  if (rel < WAIT.MIN_REL) return null;
  const w = dispatchWeights(D, now);
  const tot = w.reduce((s, v) => s + v, 0);
  if (tot < WAIT.MIN_RIDES) return null;
  // 乗車地の密度が一番高い配車の乗車地
  let bi = -1, bs = -1;
  const k2 = 2 * WAIT.H_M * WAIT.H_M;
  for (let i = 0; i < D.length; i++) {
    if (w[i] < 0.05) continue;
    let s = 0;
    for (let j = 0; j < D.length; j++) { const d = haversine([D[i].lng, D[i].lat], [D[j].lng, D[j].lat]); if (d < 3 * WAIT.H_M) s += w[j] * Math.exp(-(d * d) / k2); }
    if (s > bs) { bs = s; bi = i; }
  }
  if (bi < 0) return null;
  const p0 = [D[bi].lng, D[bi].lat];
  let n = 0, same = 0, x = 0, y = 0;
  const names = new Map(), off = isOffDay(now);
  D.forEach((r, j) => {
    if (haversine(p0, [r.lng, r.lat]) > WAIT.R_M) return;
    n += w[j]; x += r.lng * w[j]; y += r.lat * w[j];
    if (isOffDay(new Date(r.t)) === off) same += w[j];
    if (r.name) names.set(r.name, (names.get(r.name) || 0) + w[j]);
  });
  const share = n / tot;
  if (n < WAIT.MIN_RIDES || same < WAIT.MIN_SAME || share < WAIT.SHARE) return null;
  const center = [x / n, y / n];
  const name = [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return { key: `${center[0].toFixed(3)},${center[1].toFixed(3)}`, center, r: WAIT.R_M, n, share, rel, name };
}

// 次に向かうジグザグの点：今いる所が範囲の中心より北なら南へ、南なら北へ（範囲の ZIG＝4割、約400m の所まで）。
// 配車は「迎えに着くまでの時間が一番短い車」に打診される（GO は車両の向き・迎車ルートなどを点数にする）ので、
// 範囲の端まで行かず、配車の多い所の真ん中の近くで回る（端にいると、反対側の依頼までが長い）。
// 1回ごとに東か西へ STEP_M ずらし、範囲の端（ZIG）まで行ったら向きを変える（同じ道ばかり走らない）
// st：{ ew: 1|−1 }（呼ぶたびに書きかえる）
export function zigzagPoint(zone, p, st) {
  const c = zone.center, kx = 111320 * Math.cos((c[1] * Math.PI) / 180), ky = 110540;
  const x = (p[0] - c[0]) * kx, y = (p[1] - c[1]) * ky, lim = WAIT.ZIG * zone.r;
  const ns = y >= 0 ? -1 : 1;
  let nx = x + st.ew * WAIT.STEP_M;
  if (Math.abs(nx) >= lim) { nx = Math.sign(nx) * lim; st.ew = -st.ew; } // 端で止めて、次から逆へ（筋が毎回ずれる）
  return [c[0] + nx / kx, c[1] + (ns * lim) / ky];
}
