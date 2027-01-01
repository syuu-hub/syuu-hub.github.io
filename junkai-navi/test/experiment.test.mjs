// 効き目を確かめる実験（js/experiment.js）
import { armFor, expResults, ratioCI, mergeEmptyDays, expText, ymd } from '../js/experiment.js';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'OK' : 'NG'}: ${m}`); if (!c) fails++; };
const exp = { feature: 'dropValue', seed: 'abc123', start: '2026-10-01' };
ok(armFor(exp, new Date(2026, 8, 30, 12)) === null, '始める前の日は実験しない');
ok(armFor(exp, new Date(2026, 9, 5, 12)) === armFor(exp, new Date(2026, 9, 5, 20)), '同じ営業日は同じ割り当て');
ok(armFor(exp, new Date(2026, 9, 6, 3)) === armFor(exp, new Date(2026, 9, 5, 12)), '朝5時までは前の日の続き');
let on = 0; for (let d = 0; d < 200; d++) if (armFor(exp, new Date(2026, 9, 1 + d, 12)) === 'on') on++;
ok(on > 75 && on < 125, `使う日・使わない日がおよそ半分ずつ（200日で使う日 ${on}日）`);
ok(armFor(null, new Date()) === null && armFor({ feature: 'x', seed: 'a', start: '2020-01-01' }, new Date()) === null, '実験していない・知らない機能');
ok(JSON.stringify(mergeEmptyDays({ a: 100, b: 50 }, { b: 80, c: 10 })) === JSON.stringify({ a: 100, b: 80, c: 10 }), '日ごとの空車の時間を合わせる（同じ日は長い方）');
// 使う日は売上が2割多い、という作り物の記録（日ごとの揺れあり）
function sim(effect, days = 60, seed = 1) {
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const rides = [], empty = {}, run = {};
  for (let d = 0; d < days; d++) {
    const date = new Date(2026, 9, 1 + d, 12), k = ymd(date), arm = armFor(exp, date);
    const emptyMin = 300 + 120 * rnd(), mult = (arm === 'on' ? effect : 1) * (0.8 + 0.4 * rnd());
    const n = Math.round((emptyMin / 60) * 2 * mult);
    for (let i = 0; i < n; i++) { const t = date.getTime() - 3 * 3600e3 + i * 20 * 60e3; rides.push({ t, te: t + 15 * 60e3, fare: 1500 }); }
    empty[k] = Math.round(emptyMin); run[k] = 200;
  }
  return { rides, empty, run };
}
const A = sim(1.3);
const rA = expResults(exp, A.rides, A.empty, A.run);
ok(rA.on.days + rA.off.days === 60 && rA.verdict === 'better', `効いている時：${rA.verdict}（売上 ×${rA.revenue.ratio.toFixed(2)}、幅 ${rA.revenue.lo.toFixed(2)}〜${rA.revenue.hi.toFixed(2)}）`);
const B = sim(1.0, 60, 7);
const rB = expResults(exp, B.rides, B.empty, B.run);
ok(rB.verdict === 'unclear' && rB.revenue.lo < 1 && rB.revenue.hi > 1, `差が無い時：はっきりしない（×${rB.revenue.ratio.toFixed(2)}、幅 ${rB.revenue.lo.toFixed(2)}〜${rB.revenue.hi.toFixed(2)}）`);
const C = sim(0.7, 60, 3);
ok(expResults(exp, C.rides, C.empty, C.run).verdict === 'worse', '逆効果の時');
const D = sim(1.3, 4);
ok(expResults(exp, D.rides, D.empty, D.run).verdict === 'wait', '日が少ないうちは判定しない');
const E = sim(1.3); for (const k of Object.keys(E.run)) E.run[k] = 10;
const rE = expResults(exp, E.rides, E.empty, E.run);
ok(rE.on.days === 0 && rE.skipped.noApp === 60, '巡回ナビを使っていない日は数えない');
ok(ratioCI([{ o: 1, e: 1 }], [{ o: 1, e: 1 }]) === null, '1日ずつでは幅を出さない');
ok(/効いています/.test(expText(rA, 'dropValue')) && /降ろした先まで考える/.test(expText(rA, 'dropValue')), `説明：${expText(rA, 'dropValue').slice(0, 60)}…`);
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
