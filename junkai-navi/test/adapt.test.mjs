// TZ=Asia/Tokyo node test/adapt.test.mjs — 適応的なカーネル密度推定（乗車の多い所は場所の幅を狭く。Abramson 1982）
import { fitModel, fitModelExact, cvScoresExact, prep, adaptFactors, kern2, AD, localCounts } from '../js/model.js';
import { destination } from '../js/geo.js';
import { DemandEngine } from '../js/demand.js';
DemandEngine.useStreets = false;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };

// 同じ所（ホテルの玄関・病院の前）で何度も乗せる乗車と、まばらな乗車が混ざる街
function makeRides(n, seed, spread = 15) {
  let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const o = [135.19, 34.69], doors = Array.from({ length: 6 }, () => destination(o, rnd() * 360, rnd() * 2500));
  const t0 = Date.parse('2026-11-24T00:00:00+09:00');
  const rides = [];
  for (let i = 0; i < n; i++) {
    const p = rnd() < 0.6 ? destination(doors[Math.floor(rnd() * doors.length)], rnd() * 360, rnd() * spread) : destination(o, rnd() * 360, rnd() * 4000);
    rides.push({ lng: p[0], lat: p[1], t: t0 - (1 + Math.floor(rnd() * 40)) * 864e5 + (8 + Math.floor(rnd() * 12)) * 3600e3, fare: 1500 });
  }
  return rides.sort((a, b) => a.t - b.t);
}
// ① 幅の倍率
{
  const F = adaptFactors(Float64Array.from([1, 4, 16, 64]), 0.5);
  ok(F[0] > F[1] && F[1] > F[2] && F[2] > F[3], '乗車の多い所ほど幅が狭い');
  ok(Math.abs(F[0] / F[2] - 4) < 1e-9, '平方根の法則：密度が16倍なら幅は4分の1');
  ok(adaptFactors(Float64Array.from([1, 1e6]), 0.5)[1] === AD.LO && adaptFactors(Float64Array.from([1e-6, 1e6]), 0.5)[0] === AD.HI, `幅は ${AD.LO}〜${AD.HI} 倍に収める`);
  ok(adaptFactors(Float64Array.from([1, 9]), 0).every((v) => v === 1), 'ad=0 なら今までどおり');
  ok(Math.abs(kern2(0, 100) - 1 / (2 * Math.PI * 1e4)) < 1e-15 && kern2(16e4 + 1, 100) === 0, 'カーネルは確率の密度で、4h より遠いと0');
}
// ② 交差検証：同じ所で何度も乗せる街では使い、速い計算とそのままの計算が一致
for (const seed of [3, 17]) {
  const rides = makeRides(220, seed);
  const fa = fitModel(rides), ex = fitModelExact(rides);
  ok(fa.params.ad === 0.5 && fa.adapt.verdict === 'better', `seed ${seed}：同じ所で何度も乗せる街では使う（当たる確率 ${fa.adapt.gain.toFixed(2)}倍）`);
  ok(ex.params.ad === 0.5, `seed ${seed}：そのままの計算でも使う`);
  const P = prep(rides), days = [...new Set(P.map((p) => p.day))];
  const folds = days.map((d) => ({ test: P.map((p, i) => (p.day === d ? i : -1)).filter((i) => i >= 0), train: P.map((p, i) => (p.day !== d ? i : -1)).filter((i) => i >= 0) }));
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  const llEx = cvScoresExact(P, folds, area, fa.params.hs, [fa.params])[0] / P.length;
  ok(Math.abs(llEx - fa.score) < 1e-9, `seed ${seed}：適応的な幅でも、速い交差検証の点数がそのままの計算と一致（${fa.score.toFixed(6)} と ${llEx.toFixed(6)}）`);
}
// ③ まばらな乗車ばかりの街では、差が小さければ使わない（固定の幅のまま）
{
  let x = 9; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const t0 = Date.parse('2026-11-24T00:00:00+09:00');
  const rides = Array.from({ length: 200 }, () => { const p = destination([135.19, 34.69], rnd() * 360, Math.sqrt(rnd()) * 3000); return { lng: p[0], lat: p[1], t: t0 - (1 + Math.floor(rnd() * 40)) * 864e5 + (8 + Math.floor(rnd() * 12)) * 3600e3 }; }).sort((a, b) => a.t - b.t);
  const fa = fitModel(rides);
  ok(fa.params.ad === 0 || fa.adapt.gain < 1.02, `一様にまばらな街：使わないか、効き目はわずか（${fa.adapt.verdict}・${fa.params.ad}）`);
}
// ④ 需要の計算（端末）：適応的な幅を使うと、何度も乗せた玄関のエリアがはっきり高くなる
{
  const rides = makeRides(220, 3, 5);
  const D = new DemandEngine();
  D.csvRides = rides;
  const now = new Date(rides[rides.length - 1].t + 864e5);
  now.setHours(12);
  D.model = { params: { ...fitModel(rides).params, ad: 0 } }; D.update(now, 1);
  const fixed = Math.max(...[...D.areas.values()].map((a) => a.dens)) / D.refDens();
  D.model = { params: { ...D.model.params, ad: 0.5 } }; D.areas = new Map(); D.update(now, 1);
  const adapt = Math.max(...[...D.areas.values()].map((a) => a.dens)) / D.refDens();
  ok(adapt > fixed, `一番需要の高いエリアと中くらいのエリアの差が開く（${fixed.toFixed(1)}倍 → ${adapt.toFixed(1)}倍）`);
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
