// TZ=Asia/Tokyo node test/today.test.mjs — 今日の営業から学ぶ（js/today.js）・昼の社会の暦（年金支給日・五十日）
import { TodayLearner, TODAY } from '../js/today.js';
import { DemandEngine } from '../js/demand.js';
import { dayCalendar } from '../js/calendar.js';
import { timeFactor } from '../js/poi.js';
DemandEngine.useStreets = false;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const T0 = new Date(2026, 11, 10, 10, 0).getTime();

// ① ガンマ・ポアソンの更新
{
  const L = new TodayLearner();
  ok(L.factor('a', T0) === 1, '記録が無いエリアは1倍');
  L.expose(T0, 'a', 1 / 40, 20); // 見込み 0.5件分を空振り
  const f1 = L.factor('a', T0);
  ok(Math.abs(f1 - TODAY.A / (TODAY.A + 0.5)) < 1e-9 && f1 > 0.85, `見込み0.5件分の空振り：少しだけ弱く（×${f1.toFixed(2)}）`);
  L.expose(T0, 'a', 1 / 40, 140); // 合わせて4件分
  ok(Math.abs(L.factor('a', T0) - 0.5) < 1e-9, '見込み4件分の空振りで0.5倍');
  L.expose(T0, 'a', 1, 100);
  ok(L.factor('a', T0) === TODAY.LO, `下限 ${TODAY.LO}倍`);
  L.expose(T0, 'b', 1 / 40, 20); L.pickup(T0, 'b');
  ok(L.factor('b', T0) > 1, `見込みより早く乗せたエリアは少し強く（×${L.factor('b', T0).toFixed(2)}）`);
  L.expose(T0, 'd', 1 / 40, 160);
  ok(Math.abs(L.factor('d', T0 + 120 * 60e3) - TODAY.A / (TODAY.A + 2)) < 1e-9, '2時間たつと空振りの記録は半分（新しいお客様が来る）');
  const next = new Date(2026, 11, 11, 6, 0).getTime();
  ok(L.factor('a', next) === 1 && L.factor('b', next) === 1, '日が変わったら（朝5時）消える');
  const L2 = new TodayLearner(JSON.parse(JSON.stringify(new TodayLearner().toJSON())));
  L2.expose(T0, 'c', 0.1, 30);
  const L3 = new TodayLearner(JSON.parse(JSON.stringify(L2)));
  ok(Math.abs(L3.factor('c', T0) - L2.factor('c', T0)) < 1e-12, '端末に残して、読み込み直しても続きから');
}

// ② 限界値定理：同じ需要の2つのエリアのうち、空振りが続いた方から移る
{
  const D = new DemandEngine();
  D.spots = [{ id: 1, name: 'A駅', lng: 135.19, lat: 34.69, cat: 'station' }, { id: 2, name: 'B駅', lng: 135.21, lat: 34.69, cat: 'station' }];
  const now = new Date(T0);
  D.update(now, 1);
  const from = [135.20, 34.69];
  const pick = () => D.rank(from, null, { now: T0, minDistM: 0 })[0].area.name;
  const first = pick();
  const k = [...D.areas.values()].find((a) => a.name === first).key;
  D.today.expose(T0, k, D.rateAt([...D.areas.values()].find((a) => a.name === first).center), 60);
  D.areas = new Map(); D.update(now, 1);
  const second = pick();
  ok(first !== second, `空振りが続いた ${first} から ${second} へ移る（待った時間は次の乗車を近づけない）`);
  const a = [...D.areas.values()].find((x) => x.name === first);
  ok(a.why && a.why.today && a.why.today.f < 1, `候補のエリアの画面に理由が出る（×${a.why.today.f.toFixed(2)}）`);
}

// ③ 昼の社会の暦
{
  const at = (y, m, d, h) => new Date(y, m - 1, d, h, 0);
  ok(dayCalendar(at(2026, 12, 15, 10)).key.includes('pension'), '年金支給日：12月15日（火）の昼');
  ok(!dayCalendar(at(2026, 12, 15, 16)) || !dayCalendar(at(2026, 12, 15, 16)).key.includes('pension'), '年金支給日：15時からは入れない');
  ok(!dayCalendar(at(2026, 11, 16, 10)) || !dayCalendar(at(2026, 11, 16, 10)).key.includes('pension'), '奇数月は年金支給日ではない');
  ok(dayCalendar(at(2028, 4, 14, 10)).key.includes('pension'), '年金支給日：2028年4月15日は土曜なので前の金曜（14日）');
  ok(dayCalendar(at(2026, 12, 10, 11)).key === 'gotobi', '五十日：12月10日（木）');
  ok(dayCalendar(at(2026, 12, 4, 11)).key === 'gotobi', '五十日：12月5日は土曜なので前の金曜（4日）');
  ok(!dayCalendar(at(2026, 12, 5, 11)), '休日には入れない');
  ok(!dayCalendar(at(2026, 12, 10, 20)), '夜には入れない（夜は夜の暦）');
  const r = timeFactor('station', at(2026, 12, 10, 11)) / timeFactor('station', at(2026, 12, 9, 11));
  ok(Math.abs(r - 1.1) < 1e-9, `五十日の昼は駅を ×${r.toFixed(2)}`);
  const h = timeFactor('hospital', at(2026, 12, 15, 10)) / timeFactor('hospital', at(2026, 12, 16, 10));
  ok(h > 1.14, `年金支給日の昼は病院を ×${h.toFixed(2)}`);
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
