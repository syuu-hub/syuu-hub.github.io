// GPSの位置の選別（js/fixgate.js）と、間があいた時のルート上の位置の合わせ直し
import { FixGate } from '../js/fixgate.js';
import { EndlessNavigator } from '../js/navcore.js';
import { DemandEngine } from '../js/demand.js';
import { cumulative, destination } from '../js/geo.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const P0 = [135.1955, 34.6950];
const east = (m) => destination(P0, 90, m);
{
  const g = new FixGate();
  const T = 1_000_000;
  ok(g.accept({ point: P0, accuracy: 8, t: T }, T).ok, '最初の位置は使う');
  ok(g.accept({ point: east(10), accuracy: 8, t: T + 1000 }, T + 1000).gap === false, 'ふつうに進んだ位置（間はあいていない）');
  ok(!g.accept({ point: east(5), accuracy: 8, t: T + 1000 }, T + 1100).ok, '時刻が同じ・古い位置は捨てる');
  ok(!g.accept({ point: east(900), accuracy: 8, t: T + 2000 }, T + 2000).ok, '1秒で890m跳んだ位置は捨てる');
  ok(g.accept({ point: east(20), accuracy: 8, t: T + 3000 }, T + 3000).ok, '跳んだあとの正しい位置は使う');
  // バックグラウンドに5分 → 戻す
  const R = T + 300e3;
  g.resume(R);
  ok(!g.accept({ point: east(30), accuracy: 8, t: T + 4000 }, R + 100).ok, '戻した時に届いた、バックグラウンド中の古い位置は捨てる');
  ok(!g.accept({ point: east(2500), accuracy: 900, t: R + 500 }, R + 500).ok, '戻した直後の精度の悪い位置（900m）は捨てる');
  ok(!g.accept({ point: east(2400), accuracy: 80, t: R + 3000 }, R + 3000).ok, '戻して10秒までは精度50mより悪い位置は捨てる');
  const r = g.accept({ point: east(2400), accuracy: 12, t: R + 4000 }, R + 4000);
  ok(r.ok && r.gap, '精度の良い新しい位置は「間があいた」として使う（5分で2.4km進んだのは跳びではない）');
  ok(g.accept({ point: east(2410), accuracy: 120, t: R + 25000 }, R + 25000).ok, '20秒たてば精度の制限は戻す');
  // 跳びが3回続けば本当に動いたとみなす
  const h = new FixGate(); h.accept({ point: P0, accuracy: 5, t: 0 }, 0);
  const a1 = h.accept({ point: east(2000), accuracy: 5, t: 1000 }, 1000), a2 = h.accept({ point: east(2010), accuracy: 5, t: 2000 }, 2000), a3 = h.accept({ point: east(2020), accuracy: 5, t: 3000 }, 3000);
  ok(!a1.ok && !a2.ok && a3.ok && a3.gap, '同じ所へ3回続けて跳べば、その位置を使う');
}
// ルート（東へ3km）を走っていて、バックグラウンドの間に2km先へ進んだ → 戻した時にルート上の位置を合わせ直す
{
  const coords = []; for (let i = 0; i <= 120; i++) coords.push(east(i * 25));
  const route = { coords, cum: cumulative(coords), length: 3000, time: 540, maneuvers: [] };
  const demand = new DemandEngine();
  const nav = new EndlessNavigator({ router: { route: async () => route }, demand, now: () => 300e3 });
  nav.route = route; nav.along = 100; nav.onRoute = true; nav.pos = east(100); nav.track.push({ p: east(100), t: 0 }); nav.lastPlanAt = 300e3; nav.nextTryAt = 1e12;
  nav.update({ point: east(2100), accuracy: 10, t: 300e3, speed: null, heading: null }, true);
  ok(nav.onRoute && Math.abs(nav.along - 2100) < 10 && nav.offCount === 0, `戻した時：ルート上の位置を ${Math.round(nav.along)}m に合わせ直す（外れた扱いにしない）`);
  ok(nav.heading == null || Math.abs(nav.heading - 90) < 1, '間があいた時は前の位置からの向きを使わない');
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
