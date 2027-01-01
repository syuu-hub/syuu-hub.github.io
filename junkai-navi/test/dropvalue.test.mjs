// 降ろした先まで含めた乗車の価値（js/dropvalue.js）
import { postDropGaps, revenuePerMin, waitAfterDrop, dropValues, DV } from '../js/dropvalue.js';
import { DemandEngine } from '../js/demand.js';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'OK' : 'NG'}: ${m}`); if (!c) fails++; };
const CITY = [135.1955, 34.695], SUB = [135.10, 34.75]; // 三宮・郊外（約10km 北西）
// 60日、1日10件：半分は三宮で降ろして5分後に次、半分は郊外で降ろして40分後に次
const rides = [];
let t = new Date(2026, 9, 1, 8).getTime();
for (let d = 0; d < 60; d++) {
  t = new Date(2026, 9, 1 + d, 8).getTime();
  for (let i = 0; i < 10; i++) {
    const sub = i % 2 === 1, dur = sub ? 25 : 10;
    const te = t + dur * 60e3, drop = sub ? SUB : CITY;
    rides.push({ t, te, lng: CITY[0] + (i % 3) * 0.002, lat: CITY[1], dlng: drop[0], dlat: drop[1], fare: sub ? 4000 : 1200 });
    t = te + (sub ? 40 : 5) * 60e3;
  }
}
const gaps = postDropGaps(rides);
ok(gaps.length === 60 * 10 - 60 + 59 - 59 || gaps.length >= 540, `降ろしてから次に乗せるまでの記録 ${gaps.length}件（日をまたぐ長い空きは数えない）`);
ok(gaps.every((g) => g.gap <= DV.GAP_MAX), `休憩・入庫（${DV.GAP_MAX}分超）は数えない`);
const emptyMin = gaps.reduce((a, g) => a + g.gap, 0);
const g = revenuePerMin(rides, emptyMin);
ok(g > 50 && g < 150, `営業1分あたりの売上 ${Math.round(g)}円`);
const mean = gaps.reduce((a, x) => a + x.gap, 0) / gaps.length;
const wC = waitAfterDrop(gaps, mean, CITY, 12 * 60), wS = waitAfterDrop(gaps, mean, SUB, 12 * 60);
ok(wC < 8 && wS > 35, `三宮で降ろすと次まで ${wC.toFixed(1)}分、郊外だと ${wS.toFixed(1)}分`);
const far = waitAfterDrop(gaps, mean, [135.40, 34.90], 12 * 60);
ok(Math.abs(far - mean) < 0.5, '記録の無い所は全体の平均');
const r = dropValues(rides, rides, emptyMin);
const vC = r.dv.filter((_, i) => i % 2 === 0), vS = r.dv.filter((_, i) => i % 2 === 1);
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
ok(avg(vC) > 0 && avg(vS) < 0, `三宮へ降ろす乗車は +${Math.round(avg(vC))}円、郊外へは ${Math.round(avg(vS))}円`);
ok(Math.abs(avg(r.dv)) < 200, `平均はほぼ0（全体の水準は変えない。${Math.round(avg(r.dv))}円）`);
ok(1200 + avg(vC) > 0 && 4000 + avg(vS) < 4000, '郊外への乗車は運賃が高くても価値が下がる');
const few = dropValues(rides.slice(0, 10), rides.slice(0, 10), 50);
ok(few.dv.every((v) => v === 0), `記録が少ない（${DV.MIN_GAPS}件未満）うちは使わない`);
const noDrop = dropValues([{ t: 1, lng: 135, lat: 34.7, fare: 1000 }], rides, emptyMin);
ok(noDrop.dv[0] === 0, '降ろした所が分からない乗車は0');
// 需要の計算に入れる：運賃が同じでも、郊外へ行く乗車の多いエリアは運賃の見込みが下がる
{
  const A = [135.1955, 34.695], B = [135.1800, 34.688]; // 三宮・元町（約1.6km）
  // 1日6件を順に：三宮で乗せると三宮へ（次まで5分）、元町で乗せると郊外へ（次まで40分）
  const R = [];
  for (let d = 0; d < 40; d++) {
    let t = new Date(2026, 9, 1 + d, 9).getTime();
    for (let i = 0; i < 6; i++) {
      const toSub = i % 2 === 1, p = toSub ? B : A, drop = toSub ? SUB : CITY, te = t + 15 * 60e3;
      R.push({ t, te, lng: p[0], lat: p[1], dlng: drop[0], dlat: drop[1], fare: 2000, name: toSub ? '元町' : '三宮' });
      t = te + (toSub ? 40 : 5) * 60e3;
    }
  }
  const fareOf = (dv) => { const dm = new DemandEngine(); dm.csvRides = R; dm.rideDV = dv; dm.update(new Date(2026, 10, 12, 12), 1); const m = {}; for (const a of dm.areas.values()) if (a.name) m[a.name] = a.fare; return m; };
  const em = postDropGaps(R).reduce((a, g) => a + g.gap, 0);
  const base = fareOf(null), withDV = fareOf(dropValues(R, R, em).dv);
  ok(Math.abs(base['三宮'] - base['元町']) < 0.05, `運賃だけなら同じ（三宮 ${base['三宮'].toFixed(2)}・元町 ${base['元町'].toFixed(2)}）`);
  ok(withDV['三宮'] > withDV['元町'] + 0.2, `降ろした先まで考えると、三宮 ${withDV['三宮'].toFixed(2)} > 元町 ${withDV['元町'].toFixed(2)}（郊外へ行く乗車が多い）`);
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
