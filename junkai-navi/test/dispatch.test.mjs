// TZ=Asia/Tokyo node test/dispatch.test.mjs — 配車を待つ走り方（js/dispatch.js・navcore.js の waitTarget）
import { waitZone, zigzagPoint, isDispatch, dispatchRel, WAIT } from '../js/dispatch.js';
import { pickupRateByTime } from '../js/model.js';
import { DemandEngine } from '../js/demand.js';
import { EndlessNavigator } from '../js/navcore.js';
import { haversine, destination } from '../js/geo.js';
import { isOffDay } from '../js/calendar.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseGraph } from '../js/roadgraph.js';
import { LocalRouter } from '../js/localrouter.js';
DemandEngine.useStreets = false;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };

// 平日の夕方（17〜19時）は三宮のまわりで配車が多く、昼はあちこちでまばら
const SAN = [135.1955, 34.6950];
let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rides = [];
const day0 = new Date(2026, 10, 2); // 月曜
for (let d = 0; d < 28; d++) {
  const day = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + d);
  if (isOffDay(day)) continue; // 平日だけ（祝日も除く）
  for (let k = 0; k < 3; k++) { const p = destination(SAN, rnd() * 360, rnd() * 600); rides.push({ lng: p[0], lat: p[1], t: day.getTime() + (17 + rnd() * 2) * 3600e3, kind: k ? 'GO' : 'Uber', app: k ? 'GO' : 'Uber', name: '三宮' }); }
  const p = destination(SAN, rnd() * 360, 2000 + rnd() * 4000);
  rides.push({ lng: p[0], lat: p[1], t: day.getTime() + (10 + rnd() * 5) * 3600e3, kind: 'GO', app: 'GO' });
  const q = destination(SAN, rnd() * 360, rnd() * 3000);
  rides.push({ lng: q[0], lat: q[1], t: day.getTime() + 12 * 3600e3, kind: '流し', app: '' }); // 流しは数えない
}
const wd = (h, m = 0) => new Date(2026, 11, 2, h, m); // 水曜

// ① 配車の乗車
ok(isDispatch({ kind: 'GO', app: 'GO', lat: 1, lng: 1 }) && isDispatch({ kind: '無線', app: '', lat: 1, lng: 1 }), 'アプリ配車・無線は配車');
ok(!isDispatch({ kind: '流し', app: '', lat: 1, lng: 1 }) && !isDispatch({ kind: '乗り場', app: '', lat: 1, lng: 1 }) && !isDispatch({ kind: '予約', app: '', lat: 1, lng: 1 }), '流し・乗り場・予約は入れない');

// ② 配車が多い時間・エリア
{
  const z = waitZone(rides, wd(18));
  ok(z && haversine(z.center, SAN) < 300, `平日18時：三宮のまわり（中心から${z ? Math.round(haversine(z.center, SAN)) : '-'}m）を待つ範囲にする`);
  ok(z && z.rel > 1 && z.share > 0.8 && z.name === '三宮', `配車の多い時間（平均の${z && z.rel.toFixed(1)}倍）・その${z && Math.round(z.share * 100)}%が範囲の中`);
  ok(!waitZone(rides, wd(11)), '平日11時：配車が少ない時間なので待たない（ふつうの巡回）');
  ok(!waitZone(rides, new Date(2026, 11, 5, 18)), '休日18時：平日の夕方の配車は弱く数える → 待たない');
  ok(!waitZone(rides.filter((r) => r.kind === '流し'), wd(18)), '配車の記録が無ければ待たない');
  // 日報の空車の時間から、時間帯ごとの配車の数（空車1時間あたり）で決める
  const hours = { on: new Array(24).fill(0), off: new Array(24).fill(0) };
  for (let h = 9; h < 20; h++) hours.on[h] = 20 * 60; // 平日の9〜19時に、それぞれ20時間ずつ空車で走った
  const rate = pickupRateByTime(rides.filter(isDispatch), hours);
  ok(waitZone(rides, wd(18), { rate }) && !waitZone(rides, wd(11), { rate }), `空車の時間あたりで見ても、18時は待つ・11時は待たない（18時は平均の${dispatchRel(rides.filter(isDispatch), wd(18), rate).toFixed(1)}倍）`);
  // 配車があちこちに散らばっている時は待たない
  const spread = rides.filter(isDispatch).map((r, i) => { const p = destination(SAN, (i * 137) % 360, 1500 + (i % 7) * 900); return { ...r, lng: p[0], lat: p[1] }; });
  ok(!waitZone(spread, wd(18)), '配車が多い時間でも、1か所に集まっていなければ待たない');
}

// ③ 南北のジグザグ
{
  const z = { center: SAN, r: WAIT.R_M }, st = { ew: 1 };
  let p = SAN;
  const pts = [];
  for (let i = 0; i < 12; i++) { p = zigzagPoint(z, p, st); pts.push(p); }
  const ns = pts.map((q) => Math.sign(q[1] - SAN[1]));
  ok(ns.every((v, i) => i === 0 || v === -ns[i - 1]), '北 → 南 → 北 … と交互');
  ok(pts.every((q) => haversine(q, SAN) <= WAIT.R_M * WAIT.ZIG * 1.5), `配車の多い所の真ん中の近く（約${Math.round(WAIT.R_M * WAIT.ZIG)}m）で回り、範囲の端まで行かない`);
  const xs = new Set(pts.map((q) => q[0].toFixed(4)));
  ok(xs.size >= 5, `1回ごとに東西にずらす（同じ道ばかり走らない。${xs.size}本の筋）`);
}

// ④ ナビ：待つ時間・エリアでは、遠くの需要エリアではなく範囲の中のジグザグへ
{
  const D = new DemandEngine();
  D.spots = [{ id: 1, name: '遠くの駅', lng: 135.24, lat: 34.70, cat: 'station' }];
  D.dispatchRides = rides.filter(isDispatch);
  let now = wd(18).getTime();
  D.update(new Date(now), 1);
  const nav = new EndlessNavigator({ router: {}, demand: D, now: () => now, settings: {} });
  const start = { point: destination(SAN, 0, 300), bearing: 0 };
  const plans = await nav.candidatePlans('initial', start);
  ok(plans.length === 1 && plans[0][0].wait && plans[0][0].center[1] < SAN[1], '三宮の北にいる → 範囲の南へ（遠くの駅へは行かない）');
  const next = nav.waitTarget({ point: plans[0][0].center, bearing: 180 });
  ok(next && next.center[1] > SAN[1], '南に着いたら、次は北へ');
  ok(D.areaName(next) === '配車待ち（三宮周辺）', `名前：${D.areaName(next)}`);
  const far = nav.waitTarget({ point: destination(SAN, 90, 2500), bearing: 0 });
  ok(far && far.go && haversine(far.center, SAN) < 300, '範囲の外（2.5km）にいる時は、範囲の中心へ向かう');
  ok(!nav.waitTarget({ point: destination(SAN, 90, 5000), bearing: 0 }), '遠い（5km）時は、ふつうの巡回');
  nav.areaOpts = { zone: { contains: () => false } };
  ok(!nav.waitTarget(start), '営業区域の外の範囲では待たない');
  nav.areaOpts = null;
  nav.s.waitMode = false;
  ok(!nav.waitTarget(start), '設定で切れば、待つ走り方にしない');
  nav.s.waitMode = true;
  now = wd(11).getTime();
  const p2 = await nav.candidatePlans('initial', start).catch(() => null);
  ok(!nav.waitTarget(start, true) && (!p2 || !p2.length || !p2[0][0].wait), '11時（配車が少ない）：ふつうの巡回に戻る');
}
// ⑤ 大通りに沿って走らないルート（神戸の道路網）
{
  const b = gunzipSync(readFileSync(new URL('../data/kobe-roads.bin.gz', import.meta.url)));
  const rt = new LocalRouter(parseGraph(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  for (const [a, c, nm] of [[[135.192, 34.701], [135.199, 34.6915], '三宮の北 → 南東'], [[135.180, 34.688], [135.189, 34.696], '元町の南西 → 北東']]) {
    const n = rt.routeSync({ point: a, heading: null }, c, { alternates: 0 })[0], k = rt.routeSync({ point: a, heading: null }, c, { alternates: 0, calm: true })[0];
    ok(k.mainM < n.mainM * 0.5 && k.time < n.time * 1.5, `${nm}：大通りに沿って走る長さ ${Math.round(n.mainM)}m → ${Math.round(k.mainM)}m（時間 ${Math.round(n.time)}秒 → ${Math.round(k.time)}秒）`);
  }
  const nav = new EndlessNavigator({ router: {}, demand: new DemandEngine(), now: () => 0, settings: {} });
  const r = { maneuvers: [], mainM: 500 };
  const e0 = nav.routeEffortSec(r); nav._calm = true; const e1 = nav.routeEffortSec(r);
  ok(Math.abs(e1 - e0 - 60) < 1e-9, 'ルート案の比べ：待つ走り方の間は、大通りに沿って500m走る案を1分ぶん減点');
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
