// 記録（日報）を読み込むたびに学ぶ：前回までの乗車に今回の乗車を足す（js/main.js の CSV の読み込みから）
// 予測の答え合わせは js/model.js の forwardEval
// 乗車を足し合わせる：同じ乗車（乗せた時刻と場所が同じ）は新しい物に置き換える。superset：今回のファイルが前回の乗車をすべて含む
export const rideKey = (r) => `${r.t}|${(+r.lat).toFixed(4)}|${(+r.lng).toFixed(4)}`;
export function mergeRides(old, incoming) {
  const m = new Map();
  for (const r of old || []) m.set(rideKey(r), r);
  const before = m.size;
  let covered = 0;
  for (const r of incoming) { if (m.has(rideKey(r))) covered++; m.set(rideKey(r), r); }
  const rides = [...m.values()].sort((a, b) => a.t - b.t);
  return { rides, added: m.size - before, superset: covered === before };
}
export function addHours(a, b, share) {
  if (!a) return b || null;
  if (!b) return a;
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k], y = b[k];
    out[k] = Array.isArray(x) && Array.isArray(y) ? x.map((v, i) => (v || 0) + (y[i] || 0) * share) : x ?? y;
  }
  return out;
}
