// 需要の見込みの答え合わせ（js/calib.js）
import { emptyLog, recordExposure, evaluate, calibFactor, pruneLog, CALIB } from '../js/calib.js';
import { DemandEngine, cellKey } from '../js/demand.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const J = (s) => new Date(s + '+09:00').getTime();
const A = [135.1955, 34.6950], B = [135.1700, 34.6800]; // 三宮・別のエリア
const kA = cellKey(A), kB = cellKey(B);
// 1日分：A に 30分（見込み 1分あたり 0.05 → 1.5件）、B に 30分（0.05 → 1.5件）。A で4回、B で0回乗せた
const drive = (log, day) => {
  for (let m = 0; m < 30; m++) recordExposure(log, J(`${day}T10:00:00`) + m * 60e3, kA, A, 0.05, 1);
  for (let m = 0; m < 30; m++) recordExposure(log, J(`${day}T11:00:00`) + m * 60e3, kB, B, 0.05, 1);
};
const ridesOf = (day) => [5, 12, 20, 28].map((m) => ({ t: J(`${day}T10:00:00`) + m * 60e3, lng: A[0] + 0.0005, lat: A[1] }))
  .concat([{ t: J(`${day}T13:00:00`), lng: B[0], lat: B[1] }]); // 13時の B の乗車は、B にいた時間の外なので数えない
const log = emptyLog();
drive(log, '2026-12-01');
// 日報がまだ記録の日まで入っていなければ、答え合わせしない
let r = evaluate(log, [{ t: J('2026-11-30T10:00:00'), lng: A[0], lat: A[1] }]);
ok(r.days === 0 && Object.keys(log.days).length === 1, '日報にまだ入っていない日は待つ');
r = evaluate(log, ridesOf('2026-12-01'));
ok(r.days === 1 && r.O === 4 && Math.abs(r.E - 3) < 1e-9, `1日分の答え合わせ：見込み ${r.E.toFixed(1)}件・実際 ${r.O}件`);
ok(calibFactor(log.stats, kA) === 1 && calibFactor(log.stats, kB) === 1, '1日（1回）の記録では変えない');
// 同じ日報をもう一度読み込んでも数え直さない。答え合わせが済んだ日には記録を足さない
r = evaluate(log, ridesOf('2026-12-01'));
recordExposure(log, J('2026-12-01T15:00:00'), kA, A, 0.05, 1);
ok(r.days === 0 && log.stats[kA].days === 1 && !log.days['2026-12-01'], '同じ日を2回数えない');
// 2日目
drive(log, '2026-12-02');
r = evaluate(log, ridesOf('2026-12-01').concat(ridesOf('2026-12-02')));
const fA = calibFactor(log.stats, kA), fB = calibFactor(log.stats, kB);
ok(r.days === 1 && fA > 1.3 && fB < 0.6, `2日分で調整：よく乗せたエリア ×${fA.toFixed(2)}・乗せなかったエリア ×${fB.toFixed(2)}`);
ok(fA <= CALIB.HI && fB >= CALIB.LO, '倍率は0.5〜2に収める');
// 需要エリアに効く
const mk = (stats) => { const d = new DemandEngine(); d.spots.push({ id: 'a', name: '駅A', lng: A[0], lat: A[1], cat: 'station' }, { id: 'b', name: '駅B', lng: B[0], lat: B[1], cat: 'station' }); d.calibStats = stats; d.update(new Date(J('2026-12-03T10:00:00')), 1); return d; };
DemandEngine.useStreets = false;
const d0 = mk(null), d1 = mk(log.stats);
const ratio = (d) => d.rateAt(A) / d.rateAt(B);
ok(ratio(d1) > 2 * ratio(d0), `需要の比（A÷B）：調整前 ${ratio(d0).toFixed(2)} → 調整後 ${ratio(d1).toFixed(2)}`);
ok(Math.abs(d1.calibAt(A) - fA) < 1e-9, '記録する見込みは調整前の値に戻せる');
const why = [...d1.areas.values()].find((a) => a.why && a.why.calib);
ok(why && why.why.calib.days === 2, '候補エリアの理由に答え合わせを出す');
// 古い記録は消す
const old = emptyLog(); recordExposure(old, J('2026-09-01T10:00:00'), kA, A, 0.05, 1); pruneLog(old, J('2026-12-08T10:00:00'));
ok(!Object.keys(old.days).length, `答え合わせできないまま${CALIB.KEEP_DAYS}日たった記録は消す`);
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
