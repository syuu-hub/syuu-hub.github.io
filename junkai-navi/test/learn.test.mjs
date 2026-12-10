// 記録を読み込むたびに学ぶ（js/learn.js・model.js の forwardEval と古さの効き方 tau）
import { mergeRides, addHours } from '../js/learn.js';
import { forwardEval, fitModel, DEFAULT_PARAMS } from '../js/model.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
// ① 足し合わせ：同じ乗車は1つに、全期間のファイルなら superset
const r = (t, lat = 34.69, lng = 135.19) => ({ t, lat, lng });
const A = [r(1), r(2), r(3)];
const m1 = mergeRides(A, [r(3), r(4), r(5)]);
ok(m1.rides.length === 5 && m1.added === 2 && !m1.superset, `一部の期間のファイル：前の乗車を残して足す（${m1.rides.length}件・新しく${m1.added}件）`);
const m2 = mergeRides(A, [r(1), r(2), r(3), r(4)]);
ok(m2.rides.length === 4 && m2.added === 1 && m2.superset, '全期間のファイル：前の乗車をすべて含む');
ok(mergeRides([], A).added === 3, 'はじめての読み込み');
const h = addHours({ on: [10, 0], off: [0, 5] }, { on: [4, 2], off: [0, 0] }, 0.5);
ok(h.on[0] === 12 && h.on[1] === 1 && h.off[1] === 5, '空車で走った時間は、新しく入った分だけ足す');

// ② 学ぶほど当たる：乗車の場所が時刻で決まる街（朝は駅・夜は繁華街・昼はいろいろ）。学んだ日数が多いほど、次の週の乗車を当てられる
const base = new Date(2026, 8, 1).getTime();
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const PLACES = { 駅: [135.195, 34.694], 繁華街: [135.19, 34.692], 病院: [135.18, 34.70], ホテル: [135.205, 34.688] };
const SPOTS = Array.from({ length: 40 }, (_, i) => [135.15 + (i % 8) * 0.012, 34.66 + Math.floor(i / 8) * 0.012]); // 街のあちこち（めったに無い所）
const ride = (day, hour) => {
  const t = base + day * 864e5 + hour * 3600e3 + Math.floor(rnd() * 3600e3);
  const p = rnd() < 0.15 ? SPOTS[Math.floor(rnd() * SPOTS.length)] : hour < 11 ? PLACES.駅 : hour >= 19 ? PLACES.繁華街 : rnd() < 0.5 ? PLACES.病院 : PLACES.ホテル;
  return { t, lng: p[0] + (rnd() - 0.5) * 0.002, lat: p[1] + (rnd() - 0.5) * 0.002, fare: 1000 };
};
const days = (from, to) => { const out = []; for (let d = from; d < to; d++) for (const hr of [7, 8, 9, 12, 14, 16, 20, 21, 22, 23]) out.push(ride(d, hr)); return out; };
const all = days(0, 70);
const test = all.filter((x) => x.t >= base + 63 * 864e5);
const score = (nDays) => { const train = all.filter((x) => x.t >= base + (63 - nDays) * 864e5 && x.t < base + 63 * 864e5); return forwardEval(train, test, fitModel(train).params); };
const s3 = score(3), s30 = score(30);
ok(s30.hit > s3.hit && s30.fresh < s3.fresh, `学んだ日数が多いほど当たる：3日分 ${Math.round(s3.hit * 100)}% → 30日分 ${Math.round(s30.hit * 100)}%（初めての場所 ${Math.round(s3.fresh * 100)}% → ${Math.round(s30.fresh * 100)}%）`);
ok(s30.hit >= s30.base - 0.05, `時刻を見ても、回数の順と同じくらいかそれ以上に当たる（${Math.round(s30.hit * 100)}%・回数の順 ${Math.round(s30.base * 100)}%）`);

// ③ 古さの効き方：はやりの場所が途中で変わった（前半は A、後半は B）→ 新しい乗車を重く見る tau が選ばれる
seed = 11;
const PA = [135.17, 34.70], PB = [135.21, 34.69];
const drift = [];
for (let d = 0; d < 60; d++) for (let k = 0; k < 6; k++) {
  const t = base + d * 864e5 + (8 + k * 2) * 3600e3, p = d < 30 ? PA : PB, q = rnd() < 0.7 ? p : SPOTS[Math.floor(rnd() * SPOTS.length)];
  drift.push({ t, lng: q[0] + (rnd() - 0.5) * 0.002, lat: q[1] + (rnd() - 0.5) * 0.002, fare: 1000 });
}
const md = fitModel(drift);
ok(md.tau && md.tau.verdict === 'better' && md.params.tau > 0 && md.params.tau < DEFAULT_PARAMS.tau, `はやりが変わる街：古い乗車を早く弱める（tau ${md.params.tau}日）`);
seed = 5;
const steady = days(0, 40);
const ms = fitModel(steady);
ok(ms.params.tau >= DEFAULT_PARAMS.tau || ms.params.tau === 0, `変わらない街：古い乗車も使う（tau ${ms.params.tau}日・${ms.tau.verdict}）`);
ok(fitModel(days(0, 10)).tau.verdict === 'few', '営業ログが3週間に満たない時は初期値');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
