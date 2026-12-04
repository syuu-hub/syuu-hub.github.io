// TZ=Asia/Tokyo node test/model.test.mjs — 速い交差検証（fitModel）が、そのままの計算（fitModelExact）と同じ答えになるか・速さ
import { fitModel, fitModelExact, prep, cvScoresExact, localCounts, nightShares, SpatialGrid, spotsToXY, poiDensity, dropsToXY, lifeDensity } from '../js/model.js';
import { destination } from '../js/geo.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('NG:', m); } else console.log('OK:', m); };

// 乗車のデータを作る（seed ごとに違う、街のような偏り）
function makeRides(n, seed, days = 40) {
  let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const o = [135.19, 34.69], hubs = Array.from({ length: 12 }, () => destination(o, rnd() * 360, rnd() * 3000));
  const hubHour = hubs.map(() => 8 + Math.floor(rnd() * 14));
  const t0 = Date.parse('2026-11-24T00:00:00+09:00');
  const rides = [];
  for (let i = 0; i < n; i++) {
    const h = Math.floor(rnd() ** 1.5 * hubs.length), p = destination(hubs[h], rnd() * 360, rnd() * 250);
    const hour = rnd() < 0.6 ? hubHour[h] : 7 + Math.floor(rnd() * 16);
    rides.push({ lng: p[0], lat: p[1], t: t0 - (1 + Math.floor(rnd() * days)) * 864e5 + hour * 3600e3 + Math.floor(rnd() * 60) * 60e3, fare: 1000 + rnd() * 3000 });
  }
  return rides.sort((a, b) => a.t - b.t);
}

// 格子で探しても、全部比べるのと同じ
{
  const P = prep(makeRides(300, 5));
  const brute = (hs) => P.map((p) => P.reduce((s, q) => { const d2 = (p.x - q.x) ** 2 + (p.y - q.y) ** 2; return d2 < (3 * hs) ** 2 ? s + Math.exp(-d2 / (2 * hs * hs)) : s; }, 0));
  for (const hs of [120, 450]) {
    const a = localCounts(P, hs), b = brute(hs);
    ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9), `空間の格子：近くの乗車の数が全部比べるのと一致（幅 ${hs}m）`);
  }
  const g = new SpatialGrid(P, 100); let cnt = 0; g.near(P[0].x, P[0].y, () => cnt++);
  ok(cnt < P.length, `格子で見るのは近くだけ（${P.length}件のうち ${cnt}件）`);
}

// 同じ設定なら、速い交差検証の点数は、そのままの計算と同じ（抜いた日の分を引き算しても答えは変わらない）
for (const seed of [3, 11, 29]) {
  const rides = makeRides(220, seed);
  const ex = fitModelExact(rides), fa = fitModel(rides);
  const P = prep(rides);
  const days = [...new Set(P.map((p) => p.day))];
  const folds = days.map((d) => ({ test: P.map((p, i) => (p.day === d ? i : -1)).filter((i) => i >= 0), train: P.map((p, i) => (p.day !== d ? i : -1)).filter((i) => i >= 0) }));
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  // 速い方が選んだ設定を、そのままの計算で採点し直す
  const llFastByExact = cvScoresExact(P, folds, area, fa.params.hs, [fa.params])[0] / P.length;
  ok(Math.abs(llFastByExact - fa.score) < 1e-9, `seed ${seed}：同じ設定の点数が一致（${fa.score.toFixed(6)} と ${llFastByExact.toFixed(6)}）`);
  ok(fa.score >= ex.score - 0.005 * Math.abs(ex.score), `seed ${seed}：選んだ設定の点数が、すべて調べた時と同じか0.5%以内（速い ${fa.score.toFixed(4)}・全部 ${ex.score.toFixed(4)}、評価 ${fa.evals}回）`);
}

// 地区の時刻の傾向（階層ベイズ）：1回だけの場所ばかりでも、地区ごとに時刻の違いがあれば使い、無ければ使わない
{
  const mk = (structured, seed) => {
    let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const N = [135.19, 34.695], D = [135.215, 34.68]; // 夜の街・昼の街（約2.8km離れている）
    const t0 = Date.parse('2026-11-24T00:00:00+09:00'), rides = [];
    for (let i = 0; i < 240; i++) {
      const night = rnd() < 0.5;
      const c = structured ? (night ? N : D) : (rnd() < 0.5 ? N : D);
      const p = destination(c, rnd() * 360, 100 + rnd() * 500); // 地区の中のばらばらの場所（同じ場所はほぼ無い）
      const hour = night ? 20 + Math.floor(rnd() * 4) : 10 + Math.floor(rnd() * 6);
      rides.push({ lng: p[0], lat: p[1], t: t0 - (1 + Math.floor(rnd() * 40)) * 864e5 + hour * 3600e3 + Math.floor(rnd() * 60) * 60e3 });
    }
    return rides.sort((a, b) => a.t - b.t);
  };
  const a = fitModel(mk(true, 21)), b = fitModel(mk(false, 21));
  ok(a.params.K2 > 0 && a.gainRegion > 1.05, `地区ごとに時刻の違いがある：地区の傾向を使う（K2=${a.params.K2}、当たる確率 ${a.gainRegion.toFixed(2)}倍）`);
  ok(b.gainRegion < 1.03, `地区ごとの時刻の違いが無い：使ってもほぼ変わらない（${b.gainRegion.toFixed(3)}倍、K2=${b.params.K2}）`);
}

// 街の成り立ちを混ぜる（混合モデル）：乗車が少なくても、駅・繁華街の時刻の傾向で当たりやすくなるなら混ぜ、関係なければ混ぜない
{
  const mkCity = (related, seed) => {
    let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const o = [135.19, 34.69];
    const stations = [0, 1, 2, 3].map((i) => destination(o, i * 90, 1500)), bars = [0, 1, 2].map((i) => destination(o, 45 + i * 120, 1200));
    // 繁華街は、実際の地図のデータのように、店（飲食店・バー）の点がたくさん集まった所として
    const spots = [...stations.map((p, i) => ({ lng: p[0], lat: p[1], cat: 'station', name: `駅${i}` })), ...bars.flatMap((b, i) => Array.from({ length: 25 }, () => { const p = destination(b, rnd() * 360, rnd() * 150); return { lng: p[0], lat: p[1], cat: 'nightlife', name: `繁華街${i}` }; }))];
    const t0 = Date.parse('2026-11-24T00:00:00+09:00'), rides = [];
    for (let i = 0; i < 30; i++) {
      const night = rnd() < 0.5, hour = night ? 21 + Math.floor(rnd() * 3) : 7 + Math.floor(rnd() * 2);
      const base = related ? (night ? bars[Math.floor(rnd() * 3)] : stations[Math.floor(rnd() * 4)]) : destination(o, rnd() * 360, 2600 + rnd() * 800);
      const p = destination(base, rnd() * 360, rnd() * 200);
      let d = 1 + Math.floor(rnd() * 30); while (new Date(t0 - d * 864e5).getDay() % 6 === 0) d++; // 平日だけ
      rides.push({ lng: p[0], lat: p[1], t: t0 - d * 864e5 + hour * 3600e3 + Math.floor(rnd() * 60) * 60e3 });
    }
    return { rides: rides.sort((a, b) => a.t - b.t), spots };
  };
  const A = mkCity(true, 5), B = mkCity(false, 5);
  const ma = fitModel(A.rides, undefined, { spots: A.spots }), mb = fitModel(B.rides, undefined, { spots: B.spots });
  ok(ma.params.lam > 0 && ma.gainPoi > 1.05, `乗車が駅・繁華街のまわりで、その時刻の傾向どおり：混ぜる（${Math.round(ma.params.lam * 100)}%、当たる確率 ${ma.gainPoi.toFixed(2)}倍）`);
  ok(mb.params.lam === 0 && mb.gainPoi <= 1.0001, `乗車が駅・繁華街と関係ない所：混ぜない（${Math.round(mb.params.lam * 100)}%）`);
  // そのままの計算と同じ点数（街の地点を混ぜても）
  const P = prep(A.rides);
  const days = [...new Set(P.map((p) => p.day))];
  const folds = days.map((d) => ({ test: P.map((p, i) => (p.day === d ? i : -1)).filter((i) => i >= 0), train: P.map((p, i) => (p.day !== d ? i : -1)).filter((i) => i >= 0) }));
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  const SXY = spotsToXY(A.spots, [A.rides[0].lng, A.rides[0].lat]);
  const poi = P.map((q) => poiDensity(SXY, q.x, q.y, new Date(q.t)));
  const llExact = cvScoresExact(P, folds, area, ma.params.hs, [ma.params], poi)[0] / P.length;
  ok(Math.abs(llExact - ma.score) < 1e-9, `街の地点を混ぜても、速い交差検証の点数がそのままの計算と一致（${ma.score.toFixed(6)}）`);
}

// お客様の1日を混ぜる：午後にホテルへ降ろし、翌朝そのホテルのまわりで乗せるなら混ぜ、関係なければ混ぜない
{
  const mkLife = (related, seed) => {
    let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const o = [135.19, 34.69], hotels = [0, 1, 2, 3, 4, 5].map((i) => destination(o, i * 60, 1500 + rnd() * 1500));
    const t0 = Date.parse('2026-11-24T00:00:00+09:00'), rides = [], drops = [];
    for (let d = 1; d <= 30; d++) {
      const h = hotels[Math.floor(rnd() * hotels.length)];
      drops.push({ lng: h[0], lat: h[1], t: t0 - d * 864e5 + 15 * 3600e3 + Math.floor(rnd() * 120) * 60e3, cat: 'hotel' });
      // 翌朝、そのホテルのまわりで乗せる（関係ない時は、ばらばらの場所）
      const p = related ? destination(h, rnd() * 360, rnd() * 120) : destination(o, rnd() * 360, 500 + rnd() * 3500);
      rides.push({ lng: p[0], lat: p[1], t: t0 - (d - 1) * 864e5 + 9 * 3600e3 + Math.floor(rnd() * 60) * 60e3 });
      const q = destination(o, rnd() * 360, rnd() * 3000); // ほかの時間の乗車
      rides.push({ lng: q[0], lat: q[1], t: t0 - d * 864e5 + 13 * 3600e3 });
    }
    return { rides: rides.sort((a, b) => a.t - b.t), drops };
  };
  const A = mkLife(true, 7), B = mkLife(false, 7);
  const ma = fitModel(A.rides, undefined, { drops: A.drops }), mb = fitModel(B.rides, undefined, { drops: B.drops });
  ok(ma.params.mu > 0 && ma.gainLife > 1.05, `ホテルに降ろした翌朝、そのまわりで乗せる：混ぜる（${Math.round(ma.params.mu * 100)}%、当たる確率 ${ma.gainLife.toFixed(2)}倍）`);
  ok(mb.params.mu === 0, `関係ない時：混ぜない（${Math.round(mb.params.mu * 100)}%）`);
  // そのままの計算と同じ点数（当てる日の降車は使わない）
  const P = prep(A.rides);
  const days = [...new Set(P.map((p) => p.day))];
  const folds = days.map((d) => ({ test: P.map((p, i) => (p.day === d ? i : -1)).filter((i) => i >= 0), train: P.map((p, i) => (p.day !== d ? i : -1)).filter((i) => i >= 0) }));
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  const DXY = dropsToXY(A.drops, [A.rides[0].lng, A.rides[0].lat]);
  const life = P.map((q) => lifeDensity(DXY, q.x, q.y, q.tod, q.day, undefined, q.off));
  const llExact = cvScoresExact(P, folds, area, ma.params.hs, [ma.params], null, life)[0] / P.length;
  ok(Math.abs(llExact - ma.score) < 1e-9, `お客様の1日を混ぜても、速い交差検証の点数がそのままの計算と一致（${ma.score.toFixed(6)}）`);
}

// 速さ：1年分ほど（2500件）でも数秒（全部の組み合わせを日ごとに数え直すと数分以上）
{
  const rides = makeRides(2500, 7, 300);
  const t = performance.now();
  const m = fitModel(rides);
  const ms = performance.now() - t;
  ok(m.fitted && ms < 15000, `2500件・300日分で ${(ms / 1000).toFixed(1)}秒（当てた乗車 ${m.tested}件・評価 ${m.evals}回）`);
}

console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
