// TZ=Asia/Tokyo node test/demand.test.mjs — 現在地の印をルートに合わせる・祝日・乗車実績の重み付け
import { EndlessNavigator } from '../js/navcore.js';
import { DemandEngine, expectedRevenueRate, tourRate, passProb, pickupWithin, routeHailSegments } from '../js/demand.js';
import { dropCategory, returnWeight, simulateReturns } from '../js/life.js';
import { HAIL_STREETS, distToPath, streetAt, streetDemand } from '../js/streets.js';
import { timeFactor } from '../js/poi.js';
import { venueKey, eventWindow, activeVenues, learnWindow, DEFAULT_WIN } from '../js/events.js';
import { readFileSync, existsSync } from 'node:fs';
import { importAnalyzerCsv, decodeCsv } from '../js/csv.js';
import { rideType } from '../js/csv.js';
import { fitModel, timeWeight, nowInfo, prep, pickupRate } from '../js/model.js';
import { isHoliday, isOffDay, isPreOffNight, socialCalendar, payday } from '../js/calendar.js';
import { hatsumode, luminarie, tempFactor, weatherBoost, rainPeriphery, seasonSpotsAt } from '../js/season.js';
import { readWeather } from '../js/sources.js';
import { cumulative, destination, haversine, snapToRoute } from '../js/geo.js';
DemandEngine.useStreets = false; // よく手上げがある通り（神戸）は下の専用のテストで確かめる

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('NG:', m); } else console.log('OK:', m); };

// ===== 現在地の印はルートの線の上 =====
{
  const start = [135.195, 34.695];
  const coords = [start];
  for (let i = 1; i <= 20; i++) coords.push(destination(coords[i - 1], i <= 10 ? 90 : 0, 50)); // 東へ500m → 北へ500m
  const cum = cumulative(coords);
  const route = { coords, cum, length: cum[cum.length - 1], maneuvers: [] };
  const nav = new EndlessNavigator({ router: {}, demand: new DemandEngine(), now: () => 0, settings: { lookAheadM: 0, lookAheadSec: 0 } });
  nav.tick = () => {}; nav.announce = () => {};
  nav.route = route; nav.onRoute = true;
  let t = 0, worst = 0, worstRaw = 0;
  for (let a = 0; a <= 900; a += 15) {
    // GPS の誤差：道の横へ ±18m 揺らす
    let i = 0; while (i < coords.length - 2 && cum[i + 1] < a) i++;
    const seg = a <= 500 ? 90 : 0;
    const truth = destination(coords[i], seg, a - cum[i]);
    const gps = destination(truth, seg + 90, (a / 15) % 2 ? 18 : -18);
    nav.update({ point: gps, speed: 15, heading: seg, accuracy: 10, t: (t += 1000) });
    const dp = nav.displayPos();
    worst = Math.max(worst, snapToRoute(route, dp.point).dist);
    worstRaw = Math.max(worstRaw, snapToRoute(route, gps).dist);
  }
  ok(worst < 0.5 && worstRaw > 15, `GPSが道の横に${worstRaw.toFixed(0)}mずれても、印はルート上（最大 ${worst.toFixed(2)}m）`);
  const dp = nav.displayPos();
  ok(Math.abs(dp.bearing - 0) < 3 || Math.abs(dp.bearing - 360) < 3, `印の向きはルートの向き（${dp.bearing.toFixed(0)}°）`);
  // ルートから大きく外れたら GPS の位置
  const far = destination(dp.point, 90, 150);
  nav.update({ point: far, speed: 15, heading: 90, accuracy: 10, t: (t += 1000) });
  ok(haversine(nav.displayPos().point, far) < 1 && nav.displayPos().route == null, 'ルートから外れた時は GPS の位置に出す');
}

// ===== 祝日 =====
ok(isHoliday(new Date(2026, 10, 3)) && isHoliday(new Date(2026, 8, 22)) && isHoliday(new Date(2026, 4, 6)), '文化の日・国民の休日（9/22）・振替休日（5/6）');
ok(!isHoliday(new Date(2026, 10, 4)) && isOffDay(new Date(2026, 11, 31)) && !isOffDay(new Date(2026, 10, 24)), '平日・年末は休日扱い');

// ===== 乗車実績の重み（カーネル・経験ベイズの縮小） =====
const T = (s) => new Date(s).getTime();
const now = new Date('2026-11-24T10:00:00+09:00');
{
  const nw = nowInfo(now);
  const [r1, r2, r3, r4] = prep([T('2026-11-17T10:20:00+09:00'), T('2026-11-17T15:00:00+09:00'), T('2026-11-03T10:00:00+09:00'), T('2026-11-04T10:00:00+09:00')].map((t) => ({ lng: 135.2, lat: 34.7, t })));
  const near = timeWeight(r1, nw, 60, 1, 0.5), far = timeWeight(r2, nw, 60, 1, 0.5), weak = timeWeight(r2, nw, 60, 1 / 9, 0.5);
  ok(near > 5 * far && far < 0.1, `時刻が近い乗車ほど重い（20分差 ${near.toFixed(2)}・5時間差 ${far.toFixed(2)}）`);
  ok(weak > 0.8, `近くの乗車が少ない場所は時刻の傾向を弱く使う（5時間差でも ${weak.toFixed(2)}）`);
  ok(timeWeight(r3, nw, 60, 1, 0.5) < timeWeight(r4, nw, 60, 1, 0.5), '祝日の乗車は平日の需要には弱く効く');
}
{
  // 何度も乗せた場所は時刻の傾向を強く：朝ばかりのA（8件）は夜に大きく下がり、1件だけのBはあまり変わらない
  const dm = new DemandEngine();
  const A = [135.19, 34.69], B = [135.25, 34.72];
  for (let d = 10; d < 18; d++) dm.csvRides.push({ lng: A[0], lat: A[1], t: T(`2026-11-${d}T08:00:00+09:00`), name: 'A' });
  dm.csvRides.push({ lng: B[0], lat: B[1], t: T('2026-11-12T08:00:00+09:00'), name: 'B' });
  const sc = (when) => { dm.areas = new Map(); dm.update(new Date(when), 1); const m = {}; for (const a of dm.areas.values()) m[a.name] = a.score; return m; };
  const am = sc('2026-11-24T08:00:00+09:00'), pm = sc('2026-11-24T22:00:00+09:00');
  ok(am.A > am.B, '朝は朝に何度も乗せた場所が上');
  ok(pm.A / am.A < 0.8 && pm.B / am.B > 0.9, `夜の下がり方：何度も乗せたA ${(pm.A / am.A).toFixed(2)}倍・1件だけのB ${(pm.B / am.B).toFixed(2)}倍`);
}
{
  // まわりにも乗車がある所（面の需要）を高く見る（場所のカーネル密度）
  const dm = new DemandEngine();
  const t = T('2026-11-17T10:00:00+09:00');
  const cl = [135.1825, 34.6890];
  dm.csvRides.push({ lng: 135.30, lat: 34.73, t, name: '単独' });
  dm.csvRides.push({ lng: cl[0], lat: cl[1], t, name: '集まり' }, { lng: cl[0] + 0.0035, lat: cl[1], t, name: '隣' });
  dm.update(now, 1);
  const s = (n) => [...dm.areas.values()].find((a) => a.name === n).score;
  ok(s('集まり') > s('単独'), `まわりにも乗車があるエリアは高く（${s('集まり').toFixed(2)} > ${s('単独').toFixed(2)}）`);
}

// ===== 設定を営業ログの交差検証で選ぶ =====
{
  // 時刻の傾向がはっきりしたデータ：A は毎朝、B は毎晩（20日分）
  const rnd = ((x) => () => (x = (x * 16807) % 2147483647) / 2147483647)(7);
  const A = [135.19, 34.69], B = [135.21, 34.70];
  const jit = (p) => ({ lng: p[0] + (rnd() - 0.5) * 0.002, lat: p[1] + (rnd() - 0.5) * 0.002 });
  const rides = [];
  for (let d = 1; d <= 20; d++) {
    const day = `2026-10-${String(d).padStart(2, '0')}`;
    for (let k = 0; k < 3; k++) rides.push({ ...jit(A), t: T(`${day}T08:${10 + k * 10}:00+09:00`) });
    for (let k = 0; k < 3; k++) rides.push({ ...jit(B), t: T(`${day}T21:${10 + k * 10}:00+09:00`) });
  }
  const m = fitModel(rides);
  ok(m.fitted && m.gainTime > 1.5, `時刻の傾向があるデータ：時刻を使うと当たる確率 ${m.gainTime.toFixed(2)}倍（幅 ${m.params.hs}m・${m.params.st}分・K=${m.params.K}）`);
  // 同じ場所で時刻がばらばらのデータ：時刻を使っても当たりやすくならない
  const flat = rides.map((r, i) => ({ ...r, t: r.t - (r.t % 864e5) + Math.floor(rnd() * 864e5) }));
  const m2 = fitModel(flat);
  ok(m2.fitted && m2.gainTime < 1.15, `時刻の傾向がないデータ：${m2.gainTime.toFixed(2)}倍（時刻をあまり使わない設定を選ぶ）`);
  ok(!fitModel(rides.slice(0, 6)).fitted, 'データが少ない時は初期値');
  ok(Math.abs(pickupRate([{ kind: '流し' }, { kind: '流し' }, { kind: '乗り場' }], 120) - 1) < 1e-9, '空車の時間あたりの乗車：2件 ÷ 2時間 = 1件/時（乗り場は除く）');
}

// ===== 行き先の選び方（期待収入 ÷ 時間） =====
{
  const mid = { dens: 1, fare: 1 }, dense = { dens: 4, fare: 1 }, rich = { dens: 1, fare: 1.6 };
  ok(expectedRevenueRate(mid, 500, 30, 1) > expectedRevenueRate(mid, 3000, 30, 1), '同じ需要なら近い方');
  ok(expectedRevenueRate(dense, 3000, 120, 1) > expectedRevenueRate(mid, 500, 120, 1), '乗車がまれな時（探す時間が長い）は、少し遠くても需要が4倍の方');
  ok(expectedRevenueRate(mid, 500, 2, 1) > expectedRevenueRate(dense, 6000, 2, 1), '乗車がすぐ見つかる時は、遠い高需要より近い方');
  ok(expectedRevenueRate(rich, 1000, 30, 1) > expectedRevenueRate(mid, 1000, 30, 1), '運賃の高いエリアを高く');
}

// ===== イベント：会場まで乗せた乗車の乗車地を、開演前に需要に =====
{
  ok(venueKey('GLION ARENA KOBE', '兵庫県神戸市中央区新港町130-2') === 'glion' && venueKey('ジーライオンアリーナ神戸', '') === 'glion', '会場名の表記ゆれ（GLION ARENA KOBE／ジーライオンアリーナ神戸）');
  ok(venueKey('国際会館', '京都府京都市左京区岩倉大鷺町') == null && venueKey('コストコ ホールセール 神戸倉庫店', '兵庫県神戸市垂水区') == null, '会場ではない所（京都の国際会館・コストコ）は除く');
  ok(venueKey('神戸国際会館こくさいホール') === 'kih' && venueKey('神戸文化ホール 中ホール') === 'bunka', 'イベント情報の会場名');
  const ev = { date: '2026-11-25', start: '17:00', venue: 'GLION ARENA KOBE', cap: 10000, title: 'ライブ' };
  const at = (hm, d = '2026-11-25') => new Date(`${d}T${hm}:00+09:00`);
  ok(eventWindow(ev, at('15:30')) === 1 && eventWindow(ev, at('12:00')) === 0 && eventWindow(ev, at('15:30', '2026-11-26')) === 0, '開演の2時間半前〜10分前だけ（別の日・早すぎる時間は0）');
  ok(eventWindow(ev, at('14:20')) > 0 && eventWindow(ev, at('14:20')) < 1 && eventWindow(ev, at('17:20')) === 0, '前後はなめらかに・開演後は0');
  ok(Math.abs(activeVenues([ev], at('15:30')).glion.w - Math.sqrt(2)) < 1e-9, '会場の大きさ（1万人は√2倍）');

  // 乗り場からの乗車は使わない（アプリ配車・無線・流しは使う）
  const kinds = [{ kind: '乗り場', app: '' }, { kind: '流し', app: '' }, { kind: '無線', app: '' }, { kind: 'Uber', app: 'Uber' }].map(rideType);
  ok(kinds.join() === 'stand,street,app,app', `乗車の種類：${kinds.join()}`);

  const dm = new DemandEngine();
  const hotel = [135.1935, 34.6935], other = [135.20, 34.70];
  const t0 = T('2026-11-10T15:00:00+09:00');
  dm.csvRides = [{ lng: other[0], lat: other[1], t: t0, name: 'いつもの所' }, { lng: other[0], lat: other[1], t: t0 + 864e5, name: 'いつもの所' }];
  dm.eventRides = [{ lng: hotel[0], lat: hotel[1], name: 'ホテルA', venue: 'glion' }, { lng: hotel[0], lat: hotel[1], name: 'ホテルA', venue: 'glion' }];
  dm.eventFeed = [ev];
  const sc = (when) => { dm.areas = new Map(); dm.update(when, 1); return [...dm.areas.values()].find((a) => a.name === 'ホテルA'); };
  const during = sc(at('15:30')), before = sc(at('11:00'));
  ok(during && during.score > 0 && !before, `開演前はホテルAが需要エリアに（${during && during.score.toFixed(2)}）、イベントの時間でなければ出ない`);
  ok(during && /GLION ARENA KOBEのイベント前/.test(dm.areaName(during)), `案内の名前：${during && dm.areaName(during)}`);
  dm.eventFeed = [{ ...ev, venue: '神戸文化ホール 大ホール' }];
  const otherVenue = sc(at('15:30'));
  ok(otherVenue && otherVenue.score < during.score, '別の会場のイベントでは弱く（3割）');
}

// ===== 乗せる時間帯を営業ログから求める =====
{
  const hist = [{ date: '2026-12-01', start: '17:00', venue: 'GLION ARENA KOBE' }, { date: '2026-12-02', venue: '神戸国際展示場' }];
  const at = (s) => T(`${s}+09:00`);
  ok(JSON.stringify(learnWindow([], hist).win) === JSON.stringify(DEFAULT_WIN), '会場まで乗せた乗車がなければ初期値');
  // 開演17:00の 110〜60分前に乗せた6件
  const rides = [60, 70, 80, 90, 100, 110].map((m) => ({ venue: 'glion', t: at('2026-12-01T17:00:00') - m * 60e3 }));
  const L = learnWindow(rides, hist);
  ok(L.n === 6 && L.median === 85, `開演の何分前に乗せたか：${L.n} 件・真ん中 ${L.median}分前`);
  ok(L.win.lead === 130 && L.win.last === 37, `時間帯は営業ログと初期値を件数で混ぜる：開演の${L.win.lead}分前〜${L.win.last}分前（初期値 150〜10分前）`);
  const ev = { date: '2026-12-08', start: '17:00', venue: 'GLION ARENA KOBE' };
  const t = (hm) => new Date(`2026-12-08T${hm}:00+09:00`);
  ok(eventWindow(ev, t('14:30')) === 1 && eventWindow(ev, t('14:30'), L.win) === 0, '求めた時間帯で需要を出す（14:30は初期値なら対象、営業ログでは早すぎる）');
  ok(eventWindow(ev, t('16:00'), L.win) === 1 && eventWindow(ev, t('16:40'), L.win) < 1, '開演の1時間前は対象・直前は弱く');
  // 別の会場・別の日の乗車は数えない
  ok(learnWindow([{ venue: 'kih', t: at('2026-12-01T16:00:00') }, { venue: 'glion', t: at('2026-12-03T16:00:00') }], hist).n === 0, '同じ日・同じ会場のイベントだけ照らし合わせる');
  // 開演時刻のないイベント（展示会）の日：乗せた時刻から時間帯を
  const L2 = learnWindow([{ venue: 'kccEx', t: at('2026-12-02T08:30:00') }], hist);
  ok(L2.m === 1 && L2.win.dayFrom < DEFAULT_WIN.dayFrom && L2.win.dayTo < DEFAULT_WIN.dayTo, `開演時刻のないイベント：${Math.floor(L2.win.dayFrom / 60)}:${String(L2.win.dayFrom % 60).padStart(2, '0')}〜${Math.floor(L2.win.dayTo / 60)}:${String(L2.win.dayTo % 60).padStart(2, '0')}（初期値 9:00〜12:00）`);
  // 実際の営業ログ × 過去のイベント（あれば）
  const csv = process.env.REAL_CSV, hp = new URL('../../taxi-analyzer/events-history.json', import.meta.url);
  if (csv && existsSync(csv) && existsSync(hp)) {
    const { rides: rr } = importAnalyzerCsv(decodeCsv(readFileSync(csv)));
    const vr = rr.map((r) => ({ ...r, venue: venueKey(r.dropFac, r.dropAddr) })).filter((r) => r.venue && rideType(r) !== 'stand');
    const LR = learnWindow(vr, JSON.parse(readFileSync(hp, 'utf8')).events);
    console.log(`実データ：会場まで乗せた乗車 ${vr.length} 件、開演時刻がわかる ${LR.n} 件、開演時刻のないイベントの日 ${LR.m} 件 → ${JSON.stringify(LR.win)}`);
  }
}

// ===== 候補のエリアの画面（explain）は、行き先の選び方（rank）と同じ判定 =====
{
  const dm = new DemandEngine();
  const o = [135.19, 34.69];
  const P = (b, m, name, n = 3) => { const p = destination(o, b, m); for (let k = 0; k < n; k++) dm.spots.push({ id: name + k, name, lng: p[0], lat: p[1], cat: 'custom' }); return p; };
  P(90, 1500, '東'); P(0, 2500, '北', 6); P(180, 300, '近い'); P(270, 9000, '遠い'); const v = P(45, 2000, '回った');
  dm.update(new Date(T('2026-11-24T10:00:00+09:00')), 1);
  const now = T('2026-11-24T10:00:00+09:00');
  dm.markVisited([...dm.areas.values()].find((a) => a.name === '回った').key, now - 10 * 60e3, v);
  const opts = { center: o, radiusM: 6000, now, revisitMin: 60, pick: 'demand' };
  const r = dm.rank(o, 90, opts), ex = dm.explain(o, 90, opts);
  const on = ex.list.filter((e) => !e.skip);
  ok(on.map((e) => e.area.key).join() === r.map((e) => e.area.key).join(), `候補と順番が行き先の選び方と同じ（${on.map((e) => e.area.name).join('→')}）`);
  const why = Object.fromEntries(ex.list.filter((e) => e.skip).map((e) => [e.area.name, e.skip]));
  ok(why['近い'] === 'near' && why['遠い'] === 'outside' && why['回った'] === 'visited', `候補にしない理由：${JSON.stringify(why)}`);
  const vis = ex.list.find((e) => e.area.name === '回った');
  ok(vis.lastMin === 10, `回ってからの時間：${vis.lastMin}分`);
  const east = ex.list.find((e) => e.area.name === '東');
  ok(east.travelMin > 0 && east.searchMin > 0 && east.area.why && east.area.why.cats.custom === 3, '移動・乗車までの時間と、需要の内訳（登録地点3件）');
}

// ===== 暮らしのリズム（行動・社会の周期）=====
{
  const J = (x) => new Date(`${x}+09:00`);
  ok(isPreOffNight(J('2026-11-27T21:00:00')) && isPreOffNight(J('2026-11-28T01:30:00')) && isPreOffNight(J('2026-11-02T21:00:00')), '休みの前の夜：金曜の夜・その深夜・祝日（11/3）の前の夜');
  ok(!isPreOffNight(J('2026-11-27T14:00:00')) && !isPreOffNight(J('2026-11-24T21:00:00')), '金曜の昼・ふつうの平日の夜は違う');
  ok(payday(2026, 9).getDate() === 23 && payday(2026, 10).getDate() === 25, '給料日：25日が日曜なら前の金曜（2026年10月は23日）');
  ok(socialCalendar(J('2026-12-10T22:00:00')).key === 'bonen' && socialCalendar(J('2026-11-25T20:00:00')).key === 'payday' && socialCalendar(J('2026-12-10T12:00:00')) == null && socialCalendar(J('2026-11-12T21:00:00')) == null, '社会の暦：忘年会・給料日のあとの夜だけ（昼・ふつうの夜は無し）');

  // 交差検証：金曜の夜は繁華街N、ほかの平日の夜はオフィス街O で乗せたデータ → 「休みの前の夜を別の日に」は効く
  const rnd = ((x) => () => (x = (x * 16807) % 2147483647) / 2147483647)(11);
  const N = [135.19, 34.695], O = [135.215, 34.68];
  const jit = (p) => ({ lng: p[0] + (rnd() - 0.5) * 0.001, lat: p[1] + (rnd() - 0.5) * 0.001 });
  const rides = [];
  for (let k = 0; k < 9; k++) {
    for (let w = 0; w < 5; w++) {
      const d = new Date(2026, 8, 7 + k * 7 + w, 21, Math.floor(rnd() * 50)); // 月〜金の21時台
      if (isOffDay(d)) continue;
      rides.push({ ...jit(isPreOffNight(d) ? N : O), t: d.getTime() });
    }
  }
  const m = fitModel(rides);
  ok(m.fitted && m.social.pre.verdict === 'better' && m.params.pre === 1, `休みの前の夜の違いがあるデータ：使う（${m.social.pre.verdict}・当たる確率 ${m.social.pre.gain.toFixed(2)}倍、${m.social.pre.n}件）`);
  ok(m.social.cal.verdict === 'few' && m.params.cal === 1, `給料日・忘年会の時期の乗車が少ない：研究からの初期値（${m.social.cal.n}件）`);
  // 需要：給料日のあとの夜は、夜に乗せることが多いエリアを高く
  const dm = new DemandEngine();
  const night = [135.19, 34.695], day = [135.23, 34.70];
  for (let k = 0; k < 6; k++) { dm.csvRides.push({ ...jit(night), t: T(`2026-11-0${k + 2}T21:00:00+09:00`), name: '夜の街' }); dm.csvRides.push({ ...jit(day), t: T(`2026-11-0${k + 2}T21:10:00+09:00`), name: '昼の街' }); }
  for (let k = 0; k < 6; k++) dm.csvRides.push({ ...jit(day), t: T(`2026-11-1${k}T10:00:00+09:00`), name: '昼の街' });
  const sc = (when) => { dm.areas = new Map(); dm.update(new Date(when), 1); const o = {}; for (const a of dm.areas.values()) o[a.name] = a; return o; };
  const plain = sc('2026-11-17T21:00:00+09:00'), pay = sc('2026-11-25T21:00:00+09:00');
  ok(pay['夜の街'].why.rides.cal > 1.1 && pay['昼の街'].why.rides.cal < pay['夜の街'].why.rides.cal, `給料日のあとの夜：夜の街 ×${pay['夜の街'].why.rides.cal.toFixed(2)}・昼の街 ×${pay['昼の街'].why.rides.cal.toFixed(2)}`);
  ok(pay['夜の街'].score / pay['昼の街'].score > plain['夜の街'].score / plain['昼の街'].score, '給料日のあとの夜は、夜の街の需要の割合が上がる');
  ok(dm.social && dm.social.cal === '給料日のあとの夜', `画面に出す今の暦：${dm.social && dm.social.cal}`);
  // 駅・ホテルなど（任意で設定）：繁華街は休みの前の夜に高く
  const ds = new DemandEngine();
  ds.spots = [{ id: 'n', name: '繁華街', lng: 135.19, lat: 34.695, cat: 'nightlife' }];
  const nl = (when) => { ds.areas = new Map(); ds.update(new Date(when), 1); return [...ds.areas.values()][0].score; };
  ok(nl('2026-11-02T22:00:00+09:00') > nl('2026-11-04T22:00:00+09:00'), '繁華街：祝日の前の夜（11/2）は、ふつうの平日の夜より高い');
}

// ===== 数学：再生報酬定理 × ポアソン過程 =====
{
  const close = (a, b) => Math.abs(a - b) < 1e-12;
  ok(close(tourRate([{ legMin: 5, searchMin: 40, fare: 1 }]), 1 / 45) && close(tourRate([{ legMin: 5, searchMin: 40, fare: 1.2 }]), expectedRevenueRate({ dens: 1, fare: 1.2 }, 5 * 1000 * 20 / 60 / 1.3, 40, 1)), '1か所なら 運賃÷（移動＋探す時間）＝これまでの期待収入と同じ');
  ok(close(passProb(40, 1.5), 1 - Math.exp(-1.5 / 40)) && close(pickupWithin(30, 15), 1 - Math.exp(-0.5)), 'ポアソン過程：t分のうちに乗せる確率 1−e^(−t/探す時間)');
  // 途中で通るエリア：乗せられる機会が増える分だけ得（遠回りが無ければ）
  const via = tourRate([{ legMin: 5, searchMin: 30 }, { legMin: 4, searchMin: 30 }]), direct = tourRate([{ legMin: 9, searchMin: 30 }]);
  ok(via > direct, `遠回りなしで途中のエリアを通ると得（${(via * 60).toFixed(3)} > ${(direct * 60).toFixed(3)} 件/時）`);
  // 遠回りが大きいと損
  ok(tourRate([{ legMin: 10, searchMin: 30 }, { legMin: 10, searchMin: 30 }]) < tourRate([{ legMin: 9, searchMin: 30 }]), '大きな遠回りで途中のエリアを通ると損');
  // 期待収入の式を、シミュレーション（モンテカルロ）で確かめる
  const rnd = ((x) => () => (x = (x * 48271) % 2147483647) / 2147483647)(5);
  const stops = [{ legMin: 3, searchMin: 20, fare: 1 }, { legMin: 4, searchMin: 15, fare: 1.5 }, { legMin: 2, searchMin: 25, fare: 0.8 }];
  let R = 0, Tm = 0;
  for (let k = 0; k < 200000; k++) {
    for (let i = 0; i < stops.length; i++) {
      Tm += stops[i].legMin;
      if (i < stops.length - 1) { if (rnd() < passProb(stops[i].searchMin)) { R += stops[i].fare; break; } }
      else { Tm += -Math.log(1 - rnd()) * stops[i].searchMin; R += stops[i].fare; }
    }
  }
  const sim = R / Tm, th = tourRate(stops);
  ok(Math.abs(sim / th - 1) < 0.01, `式とシミュレーションが一致（式 ${(th * 60).toFixed(4)}・シミュレーション ${(sim * 60).toFixed(4)} /時）`);
}

// ===== 手上げのエリア（流しで乗せられる見込み） =====
{
  const dm = new DemandEngine();
  const A = [135.19, 34.69], B = [135.22, 34.70];
  const t0 = T('2026-11-24T10:00:00+09:00');
  for (let k = 0; k < 6; k++) dm.csvRides.push({ lng: A[0], lat: A[1], t: t0 - k * 864e5, name: '流しの街', kind: '流し', app: '' });
  for (let k = 0; k < 6; k++) dm.csvRides.push({ lng: B[0], lat: B[1], t: t0 - k * 864e5, name: 'アプリの街', kind: 'Uber', app: 'Uber' });
  dm.searchMin = 30;
  dm.update(new Date(t0), 1);
  const h = dm.hailAreas();
  const a = h.find((x) => x.area.name === '流しの街'), b = h.find((x) => x.area.name === 'アプリの街');
  ok(a && !b, `アプリ配車だけのエリアは、手上げのエリアにしない（${h.map((x) => x.area.name).join('・')}）`);
  ok(a && Math.abs(a.p - (1 - Math.exp(-15 / a.search))) < 1e-12 && a.p > 0 && a.p < 1, `15分回って乗せられる確率 ${(a.p * 100).toFixed(0)}%（1−e^(−15/探す時間)）`);
}
// ===== ルート上の手上げの需要（色付け・手のマーク） =====
{
  const o = [135.19, 34.69];
  const coords = [o]; for (let i = 1; i <= 50; i++) coords.push(destination(o, 90, i * 40)); // 東へ2km
  const cum = cumulative(coords), route = { coords, cum, length: cum[cum.length - 1] };
  // 500〜800m は中くらい（1.3倍）、1200〜1400m は多い（3倍）、ほかは少ない
  const ratioAt = (p) => { const d = haversine(o, p); return d >= 500 && d <= 800 ? 1.3 : d >= 1200 && d <= 1400 ? 3 : 0.2; };
  const { segs, peaks } = routeHailSegments(route, ratioAt);
  ok(segs.length === 2 && segs[0].level === 1 && segs[1].level === 2, `需要のある所だけ色を付ける（${segs.map((g) => `${Math.round(g.from)}〜${Math.round(g.to)}m:${g.level}`).join('・')}）`);
  ok(Math.abs(segs[0].from - 480) <= 40 && Math.abs(segs[1].to - 1400) <= 40, '色を付ける区間の位置');
  ok(peaks.length === 2 && peaks[1].ratio === 3 && peaks[1].at >= 1200 && peaks[1].at <= 1400, `ひとかたまりごとに一番高い所に手のマーク（${peaks.map((p) => `${Math.round(p.at)}m×${p.ratio}`).join('・')}）`);
  ok(routeHailSegments(route, ratioAt, 900).peaks.length === 1, '通り過ぎた所は数えない（900mから先）');
  // 巡回の行き先とは別：アプリ配車だけのエリアは手上げの需要にならない（上の hailAreas と同じ考え方）
}

// ===== 手上げの色を付ける範囲：多い所だけ（広く塗りすぎない） =====
{
  const rnd = ((x) => () => (x = (x * 16807) % 2147483647) / 2147483647)(3);
  const o = [135.18, 34.685];
  const hot = destination(o, 90, 1500); // ルートの1500m地点に、流しで何度も乗せた所
  const dm = new DemandEngine();
  const t0 = T('2026-11-24T15:00:00+09:00');
  for (let k = 0; k < 10; k++) { const p = destination(hot, rnd() * 360, rnd() * 60); dm.csvRides.push({ lng: p[0], lat: p[1], t: t0 - (k + 1) * 864e5, name: '人気の所', kind: '流し', app: '' }); }
  // 通る道の近く（±300m）に1件ずつ散らばった流しの乗車（実際の営業ログのように、1回だけの所が多い）
  for (let k = 0; k < 25; k++) { const p = destination(destination(o, 0, (rnd() - 0.5) * 600), 90, rnd() * 3000); dm.csvRides.push({ lng: p[0], lat: p[1], t: t0 - (k % 20 + 1) * 864e5 + Math.round((rnd() - 0.5) * 6) * 3600e3, name: '', kind: '流し', app: '' }); }
  dm.searchMin = 60;
  dm.update(new Date(t0), 1);
  const coords = [o]; for (let i = 1; i <= 120; i++) coords.push(destination(o, 90, i * 25)); // 東へ3km
  const cum = cumulative(coords), route = { coords, cum, length: cum[cum.length - 1] };
  const cover = (r) => r.segs.reduce((x, g) => x + (g.to - g.from), 0) / route.length;
  const ref = dm.refDens();
  const before = routeHailSegments(route, (p) => dm.rateAt(p, ref) * dm.searchMin); // 以前：450mのエリアごと、中くらい以上
  const now = routeHailSegments(route, (p) => dm.hotRatioAt(p), 0, 25, dm.hotLevel2());
  ok(cover(now) <= 0.25 && cover(now) < cover(before) * 0.7, `色を付ける長さ：以前 ${(cover(before) * 100).toFixed(0)}% → 今 ${(cover(now) * 100).toFixed(0)}%（ルート3kmのうち）`);
  ok(now.segs.some((g) => g.from <= 1500 && g.to >= 1500) && now.peaks.some((p) => Math.abs(p.at - 1500) <= 75), `流しで何度も乗せた所（1500m）は色と手のマーク（${now.peaks.map((p) => Math.round(p.at) + 'm').join('・')}）`);
  ok(now.segs.some((g) => g.level === 2 && g.from <= 1500 && g.to >= 1500), '一番多い所は濃く');
}

// ===== 地区の時刻の傾向で、1回だけの場所も今の時刻に合う所を高く =====
{
  let x = 9; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const N = [135.19, 34.695], D = [135.215, 34.68];
  const dm = new DemandEngine();
  const t0 = T('2026-11-24T00:00:00+09:00');
  for (let i = 0; i < 80; i++) {
    const night = i % 2 === 0, c = night ? N : D, p = destination(c, rnd() * 360, 100 + rnd() * 450);
    dm.csvRides.push({ lng: p[0], lat: p[1], t: t0 - (1 + (i % 30)) * 864e5 + (night ? 21 : 12) * 3600e3, name: night ? '夜の街' : '昼の街' });
  }
  dm.csvRides.sort((a, b) => a.t - b.t);
  const share = (when) => { dm.areas = new Map(); dm.update(new Date(when), 1); let n = 0, d = 0; for (const a of dm.areas.values()) { if (a.name === '夜の街') n += a.dens; else d += a.dens; } return n / (n + d); };
  const night = share('2026-11-24T21:00:00+09:00'), noon = share('2026-11-24T12:00:00+09:00');
  ok(night > 0.6 && noon < 0.4, `1回だけの場所ばかりでも、夜は夜の街（${(night * 100).toFixed(0)}%）・昼は昼の街（${((1 - noon) * 100).toFixed(0)}%）を高く`);
}

// ===== 街の成り立ちを混ぜる：乗車の無い駅も、朝のラッシュには候補に =====
{
  const dm = new DemandEngine();
  const o = [135.19, 34.69], st = destination(o, 0, 1500), bar = destination(o, 180, 1500);
  for (let k = 0; k < 10; k++) { const p = destination(o, k * 36, 100); dm.csvRides.push({ lng: p[0], lat: p[1], t: T('2026-11-10T13:00:00+09:00') + k * 864e5, name: '昼の街', kind: '流し' }); }
  dm.poiSpots = [{ lng: st[0], lat: st[1], cat: 'station', name: '北の駅' }, ...Array.from({ length: 20 }, (_, i) => { const p = destination(bar, i * 18, 80); return { lng: p[0], lat: p[1], cat: 'nightlife', name: '南の繁華街' }; })];
  const at = (when, lam) => { dm.model = { params: { hs: 200, st: 60, K: 8, dayPen: 0.5, K2: 0, lam } }; dm.areas = new Map(); dm.update(new Date(when), 1); const g = (n) => [...dm.areas.values()].find((x) => x.name === n); return { st: g('北の駅'), bar: g('南の繁華街') }; };
  const rush = at('2026-11-25T08:00:00+09:00', 0.3), none = at('2026-11-25T08:00:00+09:00', 0), late = at('2026-11-26T00:30:00+09:00', 0.3);
  ok(rush.st && rush.st.why.src.spot > 0 && rush.st.why.cats.station === 1, `乗車の無い駅も、朝のラッシュには候補に（${rush.st && rush.st.score.toFixed(2)}）`);
  ok(!none.st && !none.bar, '混ぜる割合が0なら、乗車の無い駅・繁華街は候補にしない');
  ok(rush.st.score > (rush.bar ? rush.bar.score : 0) && late.bar && late.bar.score > (late.st ? late.st.score : 0), `朝は駅、深夜は繁華街を高く（朝 駅${rush.st.score.toFixed(2)}・繁華街${rush.bar ? rush.bar.score.toFixed(2) : 0}／深夜 駅${late.st ? late.st.score.toFixed(2) : 0}・繁華街${late.bar.score.toFixed(2)}）`);
}

// ===== お客様の1日（降ろした場所の次の需要） =====
{
  ok(dropCategory('ホテルオークラ神戸') === 'hotel' && dropCategory('大丸神戸店') === 'shop' && dropCategory('GLION ARENA KOBE') === 'venue' && dropCategory('神戸赤十字病院') === 'hospital' && dropCategory('三ノ宮駅') === 'station' && dropCategory('生田神社') === 'sight', '降ろした施設の種類（ホテル・商業施設・会場・病院・駅・観光地）');
  // 1日で合計1（1人のお客様が1回乗る）
  for (const cat of ['hotel', 'shop', 'venue', 'hospital']) {
    let sum = 0; for (let t = 0; t < 1440; t++) sum += returnWeight(15 * 60, cat, t) / 60;
    ok(Math.abs(sum - 1) < 0.01, `${cat}：1日の合計 ${sum.toFixed(3)}（1人が1回乗る）`);
  }
  // 式と、くじで再現したお客様（モンテカルロ）が合う
  let x = 3; const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const drops = [{ tod: 15 * 60, cat: 'hotel' }, { tod: 13 * 60, cat: 'shop' }, { tod: 12 * 60, cat: 'venue' }];
  const sim = simulateReturns(drops, 4000, rnd);
  let maxDiff = 0;
  for (let b = 0; b < 48; b++) { let th = 0; for (const d of drops) for (let m = 0; m < 30; m++) th += returnWeight(d.tod, d.cat, b * 30 + m) / 60; maxDiff = Math.max(maxDiff, Math.abs(th - sim[b])); }
  ok(maxDiff < 0.03, `式と、くじで再現したお客様の1日の分布が合う（30分ごとの差 最大 ${maxDiff.toFixed(3)}人）`);
  // ホテル：15時に降ろしたお客様は、翌朝9〜10時に乗る見込みが高い（夜中は低い）
  ok(returnWeight(15 * 60, 'hotel', 9 * 60 + 30) > 5 * returnWeight(15 * 60, 'hotel', 2 * 60), 'ホテルで15時に降ろしたお客様は、翌朝9〜10時に乗る見込みが高い');
  ok(returnWeight(13 * 60, 'shop', 15 * 60) > 3 * returnWeight(13 * 60, 'shop', 19 * 60), '商業施設で13時に降ろしたお客様は、2時間後に乗る見込みが高い');

  // 需要エンジン：乗車の無いホテルも、午後に何度も降ろしていれば、朝の候補に
  const dm = new DemandEngine();
  const o = [135.19, 34.69], hotel = destination(o, 0, 1200);
  for (let k = 0; k < 10; k++) { const p = destination(o, k * 36, 100); dm.csvRides.push({ lng: p[0], lat: p[1], t: T('2026-11-10T13:00:00+09:00') + k * 864e5, name: '昼の街', kind: '流し' }); }
  for (let k = 0; k < 8; k++) dm.dropRides.push({ lng: hotel[0], lat: hotel[1], t: T('2026-11-10T15:30:00+09:00') + k * 864e5, cat: 'hotel', name: 'ホテルA' });
  const at = (when, mu, name = 'ホテルA') => { dm.model = { params: { hs: 200, st: 60, K: 8, dayPen: 0.5, K2: 0, lam: 0, mu } }; dm.areas = new Map(); dm.update(new Date(when), 1); return [...dm.areas.values()].find((a) => a.name === name); };
  const morning = at('2026-11-25T09:30:00+09:00', 0.3), off = at('2026-11-25T09:30:00+09:00', 0);
  ok(morning && morning.why.src.life > 0 && morning.why.life.cat === 'hotel', `乗車の無いホテルも、午後に何度も降ろしていれば朝の候補に（${morning && morning.score.toFixed(2)}）`);
  ok(!off, '混ぜる割合が0なら候補にしない');
  // 朝はホテルが昼の街より上、昼（昼の街で乗せた時刻）は昼の街が上
  const r = (t) => at(t, 0.3).score / at(t, 0.3, '昼の街').score;
  ok(r('2026-11-25T09:30:00+09:00') > 1 && r('2026-11-25T13:30:00+09:00') < r('2026-11-25T09:30:00+09:00'), `朝はホテル、昼は昼の街（ホテル÷昼の街：朝 ${r('2026-11-25T09:30:00+09:00').toFixed(2)}・昼 ${r('2026-11-25T13:30:00+09:00').toFixed(2)}）`);
}

// ===== 平日と休日の朝（乗務員の経験：平日の朝は通院・通勤・出張、休日はチェックアウト・観光） =====
{
  const peak = (off) => { let b = 0, bt = 0; for (let t = 5 * 60; t < 13 * 60; t++) { const v = returnWeight(16 * 60, 'hotel', t, off); if (v > b) { b = v; bt = t; } } return bt; };
  ok(Math.abs(peak(false) - 510) <= 15 && Math.abs(peak(true) - 600) <= 15, `ホテルの翌朝のチェックアウト：平日 ${Math.floor(peak(false) / 60)}:${String(peak(false) % 60).padStart(2, '0')}・休日 ${Math.floor(peak(true) / 60)}:${String(peak(true) % 60).padStart(2, '0')}`);
  const wd = new Date('2026-12-02T07:30:00+09:00'), we = new Date('2026-12-05T07:30:00+09:00'), we10 = new Date('2026-12-05T10:00:00+09:00'), wd10 = new Date('2026-12-02T10:00:00+09:00');
  ok(timeFactor('hotel', wd) > timeFactor('hotel', we) && timeFactor('hotel', we10) > timeFactor('hotel', wd10), 'ホテル：平日は7時台（出張）、休日は10時台（観光）が多い');
  ok(timeFactor('hospital', wd10) > 2 * timeFactor('hospital', we10), '病院：平日の朝（通院）が多い');
  const sat14 = new Date('2026-12-05T14:00:00+09:00'), wed14 = new Date('2026-12-02T14:00:00+09:00');
  ok(timeFactor('sight', sat14) >= 1.9 * timeFactor('sight', wed14) && timeFactor('sight', new Date('2026-12-05T03:00:00+09:00')) < 0.05, '観光地：休日の昼が多く、夜中は無い');
}

// ===== よく手上げがある通り（乗務員の経験） =====
{
  const fl = HAIL_STREETS.find((s) => s.id === 'flower'), ik = HAIL_STREETS.find((s) => s.id === 'ikuta');
  ok(distToPath([135.1961, 34.6910], fl.path) < 20 && distToPath([135.2000, 34.6910], fl.path) > 300, 'フラワーロードまでの距離（通りの上は近く、東へ400m先は遠い）');
  const night = new Date('2026-12-04T23:00:00+09:00'), noon = new Date('2026-12-02T13:00:00+09:00');
  const onIk = [135.1925, 34.6954];
  const rel = (d) => (d.getHours() === 13 ? 0 : 1); // 営業ログの手上げの時間の傾向（13時は手上げが無い）
  ok(streetAt(onIk, noon, false, rel).f < 0.5 * streetAt(onIk, night, false, rel).f && streetAt(onIk, noon, false, rel).f > 0, '通りの時間の傾向は、営業ログの手上げの時間の傾向に合わせる（無い時間も0にはしない）');
  ok(streetAt([135.2100, 34.6800], noon) === null, '通りから離れた所は対象外');
  DemandEngine.useStreets = true;
  const dm = new DemandEngine();
  dm.spots.push({ id: 's', name: '遠くの駅', lng: 135.2100, lat: 34.6800, cat: 'station' });
  dm.update(noon, 1);
  const onFl = [135.1961, 34.6910];
  ok(dm.hotRatioAt(onFl) >= 1 && dm.hotRatioAt([135.2050, 34.6950]) < 1, `ルートの手上げの色：フラワーロードの上は「多め」以上（${dm.hotRatioAt(onFl).toFixed(2)}）、関係ない所は塗らない`);
  ok(dm.rateAt(onFl) > 1.5 * dm.rateAt([135.2050, 34.6950]), '通りを走る間は乗車が起きやすい（ルートの選び方に効く）');
  const a = [...dm.areas.values()].find((x) => x.why && x.why.streets && x.why.streets.has(fl.name));
  ok(a && a.why.src.street > 0, `手上げのある時間（営業ログの傾向なし→経験の傾向）は、通りを行き先の候補にする（${a ? a.name : 'なし'}）`);
  // 営業ログで手上げの少ない時間（13時）は、行き先の候補にしない（ルート上の部分だけに効く）
  const dq = new DemandEngine(); dq.hailRel = rel;
  dq.spots.push({ id: 's', name: '遠くの駅', lng: 135.2100, lat: 34.6800, cat: 'station' }); dq.update(noon, 1);
  ok(![...dq.areas.values()].some((x) => x.why && x.why.src && x.why.src.street > 0) && dq.rateAt(onFl) > dq.rateAt([135.2050, 34.6950]), '手上げの少ない時間は通りを行き先にしない（ルートが通れば乗車の起きやすさには効く）');
  const dn = new DemandEngine(); dn.hailRel = rel;
  dn.spots.push({ id: 's', name: '遠くの駅', lng: 135.2100, lat: 34.6800, cat: 'station' }); dn.update(night, 1);
  ok([...dn.areas.values()].some((x) => x.why && x.why.src && x.why.src.street > 0), '手上げの多い時間は通りを行き先の候補にする');
  // 曜日：アトア前（水族館の観光客）・ウインズ神戸（競馬）は休日が強い
  const at = HAIL_STREETS.find((s) => s.id === 'atoa'), sat = new Date('2026-12-05T14:00:00+09:00'), wed = new Date('2026-12-02T14:00:00+09:00');
  ok(streetDemand(at, sat, true) > 1.5 * streetDemand(at, wed, false), `アトア前は休日が強い（休日 ${streetDemand(at, sat, true).toFixed(2)}・平日 ${streetDemand(at, wed, false).toFixed(2)}）`);
  DemandEngine.useStreets = false;
  const d0 = new DemandEngine(); d0.spots.push({ id: 's', name: '遠くの駅', lng: 135.2100, lat: 34.6800, cat: 'station' }); d0.update(noon, 1);
  ok(d0.hotRatioAt(onFl) < 1, '切れば通りの見込みは入らない');
  // ルートがフラワーロードを南へ通る時だけ、その区間に帯と手のマーク。東へ500m離れたルートには出ない
  const mkRoute = (lng) => { const coords = [[lng, 34.6945], [lng, 34.6900], [lng, 34.6865]]; const cum = cumulative(coords); return { coords, cum, length: cum[cum.length - 1] }; };
  DemandEngine.useStreets = true;
  const ds = new DemandEngine(); ds.spots.push({ id: 's', name: '遠くの駅', lng: 135.2100, lat: 34.6800, cat: 'station' }); ds.update(noon, 1);
  const on = routeHailSegments(mkRoute(135.1961), (p) => ds.hotRatioAt(p), 0, 25, ds.hotLevel2());
  const off = routeHailSegments(mkRoute(135.2015), (p) => ds.hotRatioAt(p), 0, 25, ds.hotLevel2());
  ok(on.segs.length >= 1 && on.peaks.length >= 1 && on.segs.reduce((m, g) => m + g.to - g.from, 0) > 400, `通りを走るルート：帯 ${on.segs.reduce((m, g) => m + g.to - g.from, 0).toFixed(0)}m・手のマーク ${on.peaks.length}か所`);
  ok(off.segs.length === 0 && off.peaks.length === 0, 'ルートが通りを通らなければ、何も出さない');
  DemandEngine.useStreets = false;
}

// ===== 時間帯ごとの乗車の起きやすさ（空車で走った時間あたり。ガンマ・ポアソンの経験ベイズ） =====
{
  const { emptyHours } = await import('../js/csv.js');
  const { pickupRateByTime } = await import('../js/model.js');
  const T = (s) => new Date(`2026-12-02T${s}:00+09:00`).getTime(); // 水曜
  const eh = emptyHours([{ t: T('10:30'), status: '空車' }, { t: T('12:30'), status: '実車' }, { t: T('17:00'), status: '空車' }, { t: T('17:30'), status: '待機' }]);
  ok(eh.on[10] === 30 && eh.on[11] === 60 && eh.on[12] === 30 && eh.on[17] === 30 && eh.off.every((v) => !v), `空車の時間を時間帯ごとに分ける（10時 ${eh.on[10]}分・11時 ${eh.on[11]}分・12時 ${eh.on[12]}分・17時 ${eh.on[17]}分。待機は入れない）`);
  // 昼：4時間走って1件、夕方：2時間走って9件
  const hours = { on: new Array(24).fill(0), off: new Array(24).fill(0) };
  for (const h of [11, 12, 13]) hours.on[h] = 80;
  for (const h of [17, 18, 19]) hours.on[h] = 40;
  const rides = [{ t: T('12:10'), kind: '流し' }, ...Array.from({ length: 9 }, (_, i) => ({ t: T(`18:0${i}`), kind: '流し' })), ...Array.from({ length: 5 }, () => ({ t: T('12:20'), kind: '乗り場' }))];
  const f = pickupRateByTime(rides, hours);
  const noon = f(new Date(T('12:30'))), eve = f(new Date(T('18:30')));
  ok(eve > 3 * noon, `夕方（1時間に${eve.toFixed(1)}件）は昼（${noon.toFixed(1)}件）より乗せやすい（乗り場の乗車は数えない）`);
  ok(noon > 1 / 4 && eve < 4.5, '件数が少ない時間帯は、全体の平均に寄せる（決めつけない）');
  const dm = new DemandEngine();
  dm.searchByTime = f;
  dm.spots.push({ id: 's', name: '駅', lng: 135.19, lat: 34.69, cat: 'station' });
  dm.update(new Date(T('12:30')), 1); const sNoon = dm.searchMin;
  dm.update(new Date(T('18:30')), 1);
  ok(sNoon > 2 * dm.searchMin, `乗車までの時間は時間帯で変わる（昼 ${sNoon.toFixed(0)}分・夕方 ${dm.searchMin.toFixed(0)}分）`);
}


// ===== 季節・気温・天気（ネット上の資料・研究から。js/season.js） =====
{
  const J = (s) => new Date(s + '+09:00');
  ok(hatsumode(J('2027-01-01T01:00:00')) === 1 && hatsumode(J('2027-01-02T13:00:00')) > 0.5 && hatsumode(J('2027-01-02T05:00:00')) === 0 && hatsumode(J('2027-01-20T13:00:00')) === 0, '初詣：元日の0〜3時と三が日の昼');
  ok(luminarie(J('2027-02-01T21:00:00')) === 1 && luminarie(J('2027-02-01T18:00:00')) === 0.5 && luminarie(J('2027-02-01T12:00:00')) === 0 && luminarie(J('2027-02-10T21:00:00')) === 0, 'ルミナリエ：期間中の夕方〜、消灯の前後が一番多い');
  ok(seasonSpotsAt(J('2027-01-01T01:00:00')).some((x) => x.s.id === 'ikuta') && seasonSpotsAt(J('2026-12-08T13:00:00')).length === 0, 'ふだんの日は季節の地点は無し');
  ok(tempFactor(36, J('2026-08-03T14:00:00')) > 1.2 && tempFactor(36, J('2026-08-03T22:00:00')) === 1 && tempFactor(-1, J('2027-01-20T21:00:00')) > 1.2 && tempFactor(18, J('2026-10-03T14:00:00')) === 1, '猛暑日の昼・真冬日の夜は乗る人が増える（ふつうの気温は変えない）');
  ok(weatherBoost('heavy', 36, J('2026-08-03T14:00:00')) === 2, '雨・暑さを合わせても上限2倍');
  // 雨の日はショートが多い：乗車が見つかるまでが短いので、遠くの需要の高いエリアより近くのエリアを選ぶ
  {
    const de = new DemandEngine(); de.searchMin = 20;
    const near = { key: 'n', center: [135.1960, 34.6950], score: 1, dens: 1 }, far = { key: 'f', center: [135.1772, 34.6960], score: 1.5, dens: 2.25 }; // 2km先・需要は2.25倍
    const ctx = { center: null, radiusM: 1e9, exclude: new Set(), now: Date.now(), minDistM: 0, revisitMin: 60, nearM: 500, strict: true, pick: 'demand', minShare: 0, maxScore: 1.5, refDens: 1, recent: [] };
    const from = [135.1990, 34.6960];
    const pick = () => { const u = (a) => de.evalArea(a, from, null, ctx).utility; return u(near) > u(far) ? '近く' : '遠く'; };
    de._wx = 1; const clear = pick();
    de.weather = 'heavy'; de._wx = weatherBoost('heavy', null, J('2026-12-08T13:00:00')); const rain = pick();
    ok(clear === '遠く' && rain === '近く', `晴れは遠くの需要の高いエリア（${clear}）、大雨は近くで回す（${rain}）`);
    ok(de.fareAt([135.1960, 34.6950]) < 1, '雨の日は運賃の見込みが短め（ショート）');
  }
  ok(rainPeriphery([135.0700, 34.6400], 'rain', J('2026-12-08T13:00:00')) < 0.9 && rainPeriphery([135.0700, 34.6400], 'rain', J('2026-12-08T08:00:00')) === 1 && rainPeriphery([135.1960, 34.6940], 'rain', J('2026-12-08T13:00:00')) === 1, '雨のラッシュ以外は郊外（垂水のあたり）を下げ、三宮・ラッシュは下げない');
  ok(isOffDay(J('2026-08-14T10:00:00')) && isOffDay(J('2026-12-29T10:00:00')) && socialCalendar(J('2027-03-19T21:00:00')).key === 'kansou', 'お盆・12/29は休日扱い、3月下旬の夜は歓送迎会');
  const w = readWeather({ current: { precipitation: 0, weather_code: 1, temperature_2m: 34, apparent_temperature: 37.2 } });
  ok(w.weather === 'clear' && w.temp === 37.2, '天気の応答から体感温度を読む');
  // 元日の深夜は生田神社が行き先の候補に、雨の日は観光地を下げる
  DemandEngine.useStreets = false;
  const d1 = new DemandEngine();
  d1.spots.push({ id: 'a', name: '三宮駅', lng: 135.1955, lat: 34.6950, cat: 'station' }, { id: 'b', name: 'ホテル', lng: 135.1700, lat: 34.6800, cat: 'hotel' });
  d1.update(J('2027-01-01T01:00:00'), 1);
  const ik = [...d1.areas.values()].find((a) => a.why && a.why.season);
  ok(ik && /生田神社/.test(ik.name), `元日の深夜：${ik ? ik.name : 'なし'}が行き先の候補`);
  const rs = (wx) => { const d = new DemandEngine(); d.weather = wx; d.spots.push({ id: 's', name: '観光地', lng: 135.1886, lat: 34.6830, cat: 'sight' }, { id: 't', name: '駅', lng: 135.1955, lat: 34.6950, cat: 'station' }); d.update(J('2026-12-05T14:00:00'), 1); const a = [...d.areas.values()]; const g = (n) => a.find((x) => x.name === n).score; return g('観光地') / g('駅'); };
  ok(rs('rain') < 0.7 * rs('clear'), `雨の日は観光地を駅より下げる（晴れ ${rs('clear').toFixed(2)} → 雨 ${rs('rain').toFixed(2)}）`);
  const dh = new DemandEngine(); dh.spots.push({ id: 't', name: '駅', lng: 135.1955, lat: 34.6950, cat: 'station' }); dh.update(J('2026-08-03T14:00:00'), 1);
  const r0 = dh.rateAt([135.1955, 34.6950]); dh.temp = 37; dh.update(J('2026-08-03T14:00:00'), 1);
  ok(dh.rateAt([135.1955, 34.6950]) > 1.2 * r0, '猛暑日は乗車が見つかりやすい（ルートの点数に効く）');
}

console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
