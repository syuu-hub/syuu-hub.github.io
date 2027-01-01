import { EndlessNavigator, routeBearing } from './navcore.js?v=98';
import { LocalRouterClient, HybridRouter } from './router.js?v=98';
import { DemandEngine, CAT_JA, pickupWithin, routeHailSegments, cellKey } from './demand.js?v=98';
import { fetchSpots, fetchWeatherInfo, fetchT } from './sources.js?v=98';
import { RAIL, stationFactors, affected } from './rail.js?v=98';
import { venueKey, VENUES, learnWindow, DEFAULT_WIN } from './events.js?v=98';
import { dropCategory, LIFE_JA } from './life.js?v=98';
import { sliceRoute, pointAt, haversine, snapToRoute } from './geo.js?v=98';
import { FixGate } from './fixgate.js?v=98';
import { loadArea, HOME_MODES } from './zone.js?v=98';
import { loadStops, stopsGeoJSON, stopText, standScores, standLevels } from './stops.js?v=98';
import { TodayLearner } from './today.js?v=98';
import { isDispatch } from './dispatch.js?v=98';
import { emptyLog, recordExposure, pruneLog, evaluate as evaluateCalib, calibFactor, CALIB } from './calib.js?v=98';
import { decodeCsv, importAnalyzerCsv, placeKey, rideType, rideFilter, kindsLabel, DEFAULT_KINDS } from './csv.js?v=98';
import { profText, manualProf } from './profile.js?v=98';
import { fitModel, pickupRate, pickupRateByTime, forwardEval, MIN_TAU_DAYS } from './model.js?v=98';
import { rideKey, mergeRides, addHours } from './learn.js?v=98';
import { isOffDay } from './calendar.js?v=98';
import { isDark, sunTimes, mapColors } from './theme.js?v=98';
import { applySkin } from './mapskin.js?v=98';
import { dropValues } from './dropvalue.js?v=98';
import { EXP_FEATURES, armFor, mergeEmptyDays, expResults, expText, expDay } from './experiment.js?v=98';
import { REGION_NAME, REGION_CENTER, VIEW_BOUNDS, MIN_ZOOM, inRegion, regionStyle } from './region.js?v=98';
import { geocode, geocodeAny, queryCandidates, centerOf, placesToCsv, csvToPlaces, mergePlaces, fmtStamp } from './places.js?v=98';

const $ = (id) => document.getElementById(id);
const STORE = 'endless-navi-v1';
const DEFAULT_CENTER = REGION_CENTER; // 三宮（関西圏の外の位置は使わない）

// ===== 設定の保存 =====
const cfg = Object.assign(
  {
    radiusKm: 6,
    voice: true,
    simSpeed: 30,
    simRail: 'real', // シミュレーションの鉄道の乱れ（real：実際の情報、ほかは SIM_RAIL の試験用の乱れ）
    odptKey: '',
    commitSec: 30,
    replanMin: 3,
    switchGain: 1.3,
    tourMax: 2, // 1回のルートで通る需要エリアの数（2か所目以降は、15分以内に着くエリアだけ）
    revisitMin: 60, // 一度通ったエリアに、また向かうまでの時間（分）
    homeArea: '', // 拠点エリア（神戸市・各区・各市。data/kobe-area.json の名前）。空＝使わない
    homeMode: 'off', // 拠点エリアの使い方：off／return＝拠点に向かって帰りながら巡回／stay＝拠点の中で巡回
    waitMode: true, // ふだん配車が多い時間・エリアでは、配車を待つ走り方にする（js/dispatch.js）
    dropValue: true, // 降ろした先まで含めた乗車の価値で、エリアの運賃の見込みを決める（js/dropvalue.js）
    calibOn: true, // 需要の答え合わせ（空車で走った時間あたり。js/calib.js）を使う
    experiment: null, // 効き目を確かめる実験 { feature, seed, start }（js/experiment.js）
    expRun: {}, // 日ごとに巡回ナビを使った時間（分）。実験で数える日を決める
    csvEmptyDays: {}, // 営業ログの、日ごとの空車の時間（分）
    pickMode: 'demand', // 行き先の選び方：demand＝需要の高さ優先（初期設定）、nearest＝今いる所から近い需要エリア
    sheetCollapsed: false, // 巡回中の表示エリアをたたんでいるか
    stopsOn: true, // タクシー乗り場を地図に出すか（出すだけ。巡回の行き先には入れない）
    hailOn: true, // ルート上の手上げの需要（橙の帯・手のマーク）を地図に出すか
    eco: false, // 省電力モード（平面の地図・解像度を下げる・短いアニメーション）
    theme: 'auto', // 画面の昼・夜：auto＝今いる所の日の入り〜日の出は夜、light＝昼、dark＝夜
    spots: [],
    spotsCenter: null,
    events: [],
    lastCenter: null,
    demandSource: 'manual', // manual: 任意で設定 / csv: タクシーアナライザのCSV
    csvRides: [],
    csvKinds: { ...DEFAULT_KINDS }, // 使う乗車の種類（初期は流しとアプリ配車・無線・予約。乗り場は除く）
    csvInfo: null,
    csvEmptyMin: 0, // 営業ログの、空車で走っていた時間の合計（分）
    csvEmptyHours: null, // 時間帯ごと（平日・休日の0〜23時）の、空車で走っていた時間（分）
    csvModel: null,
    eventsOn: true, // イベントの前の需要を使うか（設定でオン・オフ）
    eventFeed: null, // イベント情報（taxi-analyzer/events.json。今日から3日分だけ保存）
    eventLearn: null, // 営業ログから求めた、会場へ向かうお客様を乗せる時間帯（events-history.json と照らし合わせて） // 営業ログの交差検証で選んだ需要モデル（使う乗車の種類が変わったら選び直す）
    today: null, // 今日の営業の空振り・乗車（js/today.js。日が変わったら消える）
    calib: null, // 需要の見込みの答え合わせ：巡回中に通ったエリアと見込み、日報と比べた結果（js/calib.js）
    geoCache: {}, // 住所・施設名 → 位置（調べた結果を端末に残し、同じ場所を何度も調べない）
  },
  load()
);
// 旧設定は使わない（新しい初期値：乗り場を除く）。イベントは使わないので、以前登録したイベントは一覧から外して別に残す（消さない）
function load() {
  try {
    const c = JSON.parse(localStorage.getItem(STORE)) || {};
    delete c.csvStreetOnly; delete c.autoEvents;
    // 行き先の選び方の初期設定を「需要の高さ優先」に変えた（一度だけ切り替える。その後に選んだ設定はそのまま）
    if (!c.pickDefault2) { c.pickMode = 'demand'; c.pickDefault2 = true; }
    // 使う乗車の種類の初期設定にアプリ配車・無線・予約を加えた（一度だけ切り替える。その後に選んだ設定はそのまま）
    // 一度に決める需要エリアを少なく（3〜4 → 2。需要は時間とともに変わるので、先は近づいてから選ぶ。一度だけ切り替える）
    if (!c.tourDefault2) { if (c.tourMax > 2) c.tourMax = 2; c.tourDefault2 = true; }
    if (!c.kindsDefault2) { if (c.csvKinds) c.csvKinds = { ...c.csvKinds, app: true }; c.kindsDefault2 = true; }
    if (Array.isArray(c.events) && c.events.some((e) => e.kind === 'event')) {
      c.oldEvents = (c.oldEvents || []).concat(c.events.filter((e) => e.kind === 'event'));
      c.events = c.events.filter((e) => e.kind !== 'event');
    }
    return c;
  } catch { return {}; }
}
var saveDisabled = false;
function save() { if (saveDisabled) return false; try { localStorage.setItem(STORE, JSON.stringify(cfg)); return true; } catch { return false; /* 容量超過など */ } }

// ===== 需要エンジン =====
const demand = new DemandEngine();
demand.today = new TodayLearner(cfg.today); // 今日の営業の空振り・乗車（再読み込みしても、同じ日なら続きから）
cfg.today = demand.today;
// 需要は「着くころ」の時刻で見る（エリアまで数分かかるので、少し先の需要で選ぶ）
const DEMAND_LEAD_MIN = 5;
const demandTime = () => new Date(Date.now() + DEMAND_LEAD_MIN * 60e3);

function syncDemand() {
  const manual = cfg.demandSource !== 'csv';
  demand.spots = manual ? cfg.spots.concat(cfg.events.filter((e) => e.kind === 'custom').map((e) => ({ ...e, cat: 'custom' }))) : [];
  demand.csvRides = manual ? [] : cfg.csvRides.filter(rideFilter(cfg.csvKinds));
  // 配車を待つ走り方：営業ログの配車の乗車（使う乗車の種類の設定によらない。js/dispatch.js）
  demand.dispatchRides = manual ? [] : cfg.csvRides.filter(isDispatch);
  demand.dispatchRate = demand.dispatchRides.length ? pickupRateByTime(demand.dispatchRides, cfg.csvEmptyHours) : null;
  // 営業ログの需要に混ぜる街の地点（駅・ホテル・病院・繁華街・商業施設と登録地点）
  demand.poiSpots = manual ? [] : poiList();
  // お客様の1日：降ろした場所（乗り場から乗せたお客様も含む。どこへ行ったかは、どの乗り方でも同じ）
  demand.dropRides = manual ? [] : dropList();
  // 降ろした先まで含めた乗車の価値（js/dropvalue.js）：設定（または今日の実験）で使う時だけ
  const dvOn = featureOn('dropValue');
  demand.rideDV = manual || !dvOn ? null : dropValueCache(demand.csvRides);
  demand.model = manual ? null : rideModel(demand.csvRides);
  // 需要が中くらいのエリアで乗車が見つかるまでの時間：空車の時間 ÷ 乗車数（営業ログから。無ければ30分）
  const rate = manual ? null : pickupRate(demand.csvRides, cfg.csvEmptyMin);
  demand.searchMin = rate ? Math.min(300, Math.max(3, 60 / rate)) : 30;
  // 時間帯ごと（空車で走った時間あたりの乗車。平日の昼は夕方の4分の1ほど）。取り込み直す前のデータ（時間帯の記録なし）は全体の平均のまま
  demand.searchByTime = manual ? null : pickupRateByTime(demand.csvRides, cfg.csvEmptyHours);
  // イベントの前の需要：営業ログで降車地がイベント会場だった乗車（乗り場からの乗車は除く。使う乗車の種類の設定とは別）
  demand.eventRides = cfg.eventsOn ? venueRides() : [];
  demand.eventFeed = cfg.eventsOn ? (cfg.eventFeed && cfg.eventFeed.events) || [] : [];
  demand.eventWin = (cfg.eventLearn && cfg.eventLearn.win) || null;
  // 鉄道の乱れは、地図の駅の色付けでいつも見せる。需要エリアに入れるのは「使う乗車の種類」に乗り場を含めた時だけ
  // （駅で乗せるのは乗り場の乗車なので）。重みは遅延 ×1.5・運転見合わせ・運休 ×2.2（js/rail.js）
  const railUse = !!(cfg.csvKinds && cfg.csvKinds.stand);
  demand.railDisruption = false;
  demand.railStations = railUse ? stationFactors(railNow()) : null;
  demand.calibStats = featureOn('calib') ? calibLog().stats : {};
  syncHail();
}
let railFetched = null; // data/rail.json（GitHub Actions が10分ごとに各社の公式サイトから集めた運行情報）
// シミュレーションでは、設定の「シミュレーションの鉄道の乱れ」で、乱れを作って試せる（実際の情報の代わりに使う）
const SIM_RAIL = {
  jr_kobe_delay: [{ id: 'jr_kobe', name: 'JR神戸線', status: '遅延', cause: '試験（シミュレーション）', section: '三ノ宮〜須磨', level: 1 }],
  jr_kobe_stop: [{ id: 'jr_kobe', name: 'JR神戸線', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '三ノ宮〜須磨', level: 2 }],
  hankyu_stop: [{ id: 'hankyu_kobe', name: '阪急神戸線', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '', level: 2 }],
  hanshin_delay: [{ id: 'hanshin', name: '阪神本線', status: '遅延', cause: '試験（シミュレーション）', section: '', level: 1 }],
  shintetsu_stop: [{ id: 'shintetsu', name: '神戸電鉄', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '', level: 2 }],
  portliner_stop: [{ id: 'portliner', name: 'ポートライナー', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '', level: 2 }],
  sanyo_stop: [{ id: 'sanyo', name: '山陽電車', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '', level: 2 }],
  both: [{ id: 'jr_kobe', name: 'JR神戸線', status: '遅延', cause: '試験（シミュレーション）', section: '神戸〜西明石', level: 1 }, { id: 'sanyo', name: '山陽電車', status: '運転見合わせ', cause: '試験（シミュレーション）', section: '', level: 2 }],
};
// data/rail.json を読み直す（巡回中は5分ごと。起動時にも読んで、設定画面・地図に出す）
async function loadRail() {
  try { const r = await fetchT(`data/rail.json?t=${Date.now()}`, { cache: 'no-store' }, 10000); if (r.ok) railFetched = await r.json(); } catch { /* 前回値を維持 */ }
  if ($('set-rail-info')) $('set-rail-info').textContent = railInfoText();
  drawRail();
}
function railNow() {
  const k = running && simulate ? cfg.simRail : 'real';
  if (!k || k === 'real') return railFetched;
  return { checked: new Date().toISOString(), src: { sim: 'ok' }, lines: SIM_RAIL[k] || [] };
}
// 駅・空港で降ろしたお客様は電車・飛行機に乗るので、お客様の1日には入れない（駅で次のお客様が待つのは乗り場の需要）
// 降ろした所の価値の計算は重いので、乗車の記録が変わった時だけ
function dropValueCache(use) {
  const k = `${cfg.csvRides.length}|${use.length}|${cfg.csvEmptyMin}|${cfg.csvRides.length ? cfg.csvRides[cfg.csvRides.length - 1].t : 0}`;
  if (dropValueCache.k !== k) { dropValueCache.k = k; dropValueCache.v = dropValues(use, cfg.csvRides, cfg.csvEmptyMin); }
  return dropValueCache.v.n ? dropValueCache.v.dv : null;
}
// 機能を使うか：効き目を確かめる実験の対象なら、今日の割り当て（使う日・使わない日）に従う。そうでなければ設定
function featureOn(f) {
  const arm = armFor(cfg.experiment, new Date());
  if (arm && cfg.experiment.feature === f) return arm === 'on';
  if (f === 'dropValue') return cfg.dropValue !== false;
  if (f === 'waitMode') return cfg.waitMode !== false;
  if (f === 'calib') return cfg.calibOn !== false;
  return true;
}
const dropList = () => cfg.csvRides.filter((r) => r.dlat != null && r.dname && r.dcat !== 'station').map((r) => ({ lng: r.dlng, lat: r.dlat, t: r.te || r.t, cat: r.dcat || 'other', name: r.dname }));
const inJapanPos = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && lat > 20 && lat < 46 && lng > 122 && lng < 154;
const poiList = () => cfg.spots.concat(cfg.events.filter((e) => e.kind === 'custom' && e.lat != null).map((e) => ({ ...e, cat: 'custom' })));
// 手上げの需要（ルート上の色付け用）：巡回の行き先は「使う乗車の種類」の設定どおり（アプリ配車なども含められる）のまま、
// 手上げの需要は、その設定に関わらず営業ログの流しの乗車すべて（任意で設定の時は駅・ホテル・登録地点など）から見る
const hailDemand = new DemandEngine();
let hailGen = 0;
function syncHail() {
  const manual = cfg.demandSource !== 'csv';
  hailDemand.spots = manual ? demand.spots : [];
  hailDemand.csvRides = manual ? [] : cfg.csvRides.filter((r) => rideType(r) === 'street');
  hailDemand.model = demand.model;
  hailDemand.weather = demand.weather; hailDemand.railDisruption = demand.railDisruption;
  const rate = manual ? null : pickupRate(hailDemand.csvRides, cfg.csvEmptyMin);
  hailDemand.searchMin = rate ? Math.min(300, Math.max(3, 60 / rate)) : demand.searchMin;
  hailDemand.searchByTime = manual ? null : pickupRateByTime(hailDemand.csvRides, cfg.csvEmptyHours);
  // よく手上げがある通りの時間の傾向：流しの乗車 ÷ 空車で走った時間（平日・休日それぞれ、一番高い時を1）
  const hr = hailDemand.searchByTime;
  const rel = hr ? (d) => { const t = hr.tab[isOffDay(d) ? 'off' : 'on']; return hr(d) / Math.max(...t); } : null;
  demand.hailRel = hailDemand.hailRel = rel;
}
// 営業ログで降車地がイベント会場だった乗車（乗り場からの乗車は除く）
const venueRides = () => cfg.csvRides.filter((r) => r.venue && r.lat != null && rideType(r) !== 'stand');
// イベント情報を取り込む（同じサイトの taxi-analyzer/events.json。6時間ごと）
async function loadEventFeed(force = false) {
  if (!cfg.eventsOn) return false;
  // つながらない時に何度も試さない（10分あける）
  if (!force && loadEventFeed.tryAt && Date.now() - loadEventFeed.tryAt < 10 * 60e3) return false;
  loadEventFeed.tryAt = Date.now();
  const learned = await learnEventWindow().catch(() => false);
  if (!force && cfg.eventFeed && Date.now() - (cfg.eventFeed.at || 0) < 6 * 3600e3) return learned;
  for (const url of ['../taxi-analyzer/events.json', 'https://syuu-hub.github.io/taxi-analyzer/events.json']) {
    try {
      const res = await fetchT(url, { cache: 'no-cache' }, 10000);
      if (!res.ok) continue;
      const j = await res.json();
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const until = new Date(today.getTime() + 3 * 864e5);
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const events = (j.events || []).filter((e) => e.date >= iso(today) && e.date < iso(until) && venueKey(e.venue))
        .map((e) => ({ date: e.date, start: e.start || null, open: e.open || null, venue: e.venue, cap: e.cap || null, title: e.title || '' }));
      cfg.eventFeed = { at: Date.now(), updated: j.updated || null, events };
      save();
      return true;
    } catch { /* 次のURLへ */ }
  }
  return false;
}
// 過去のイベント（events-history.json）と営業ログの「会場まで乗せた乗車」を照らし合わせ、乗せた時間帯を求める（1日1回・乗車が変わった時）
async function learnEventWindow() {
  const rides = venueRides();
  const key = `${rides.length}|${rides.length ? rides[rides.length - 1].t : 0}`;
  if (cfg.eventLearn && cfg.eventLearn.key === key && Date.now() - (cfg.eventLearn.at || 0) < 24 * 3600e3) return false;
  if (!rides.length) { cfg.eventLearn = null; return false; }
  for (const url of ['../taxi-analyzer/events-history.json', 'https://syuu-hub.github.io/taxi-analyzer/events-history.json']) {
    try {
      const res = await fetchT(url, { cache: 'no-cache' }, 10000);
      if (!res.ok) continue;
      const j = await res.json();
      cfg.eventLearn = { ...learnWindow(rides, j.events || []), key, at: Date.now() };
      save();
      return true;
    } catch { /* 次のURLへ */ }
  }
  return false;
}
const hm = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;
// 設定画面：イベントの前の需要の説明（営業ログから求めた時間帯）
function eventSettingText() {
  if (!cfg.eventsOn) return '使っていません';
  const n = venueRides().length;
  if (!n) return '営業ログに、降車地がイベント会場の乗車（乗り場を除く）がまだありません。営業ログCSVを読み込むと使います';
  const L = cfg.eventLearn, w = (L && L.win) || DEFAULT_WIN;
  const src = L && L.n ? `開演時刻がわかる ${L.n} 件から（開演の${L.median}分前に乗せたのが真ん中）` : '開演時刻がわかる乗車がまだないので初期値';
  const src2 = L && L.m ? `開演時刻のないイベント（展示会など）の日の ${L.m} 件から` : '初期値';
  return `会場まで乗せた乗車 ${n} 件（乗り場を除く）。乗せる時間帯：開演の${w.lead}分前〜${w.last}分前（${src}）。開演時刻のないイベントは ${hm(w.dayFrom)}〜${hm(w.dayTo)}（${src2}）。乗車が増えるほど営業ログに合わせます`;
}
// 今日のイベントのうち、営業ログに会場まで乗せた乗車がある会場のもの
function todaysVenueEvents() {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const have = new Set(venueRides().map((r) => r.venue));
  return ((cfg.eventFeed && cfg.eventFeed.events) || []).filter((e) => e.date === iso && have.has(venueKey(e.venue)));
}
// 使う乗車の需要モデル：営業ログの交差検証で設定を選ぶ（乗車・種類が同じなら保存した結果を使う）
function rideModel(rides) {
  if (!rides.length) return null;
  // m2：地区の時刻の傾向を入れた版（以前に選んだ設定は選び直す）
  // m3：街の成り立ちを混ぜる版（街の地点が変わった時も選び直す）
  // m4：お客様の1日（降ろした場所）も混ぜる版
  // m5：適応的な幅（乗車の多い所は狭く）も選ぶ版
  const key = `m5|${JSON.stringify(cfg.csvKinds)}|${rides.length}|${rides[0].t}|${rides[rides.length - 1].t}|${poiList().length}|${dropList().length}`;
  if (cfg.csvModel && cfg.csvModel.key === key) return cfg.csvModel;
  // 選び直しは裏で（画面を止めない）。終わるまでは前の設定（無ければ初期の設定）で案内を続ける
  if (fitState.key !== key) startFit(rides, key);
  return cfg.csvModel && cfg.csvModel.fitted ? cfg.csvModel : null;
}
// 交差検証を Web Worker で。使えない端末では、画面が描き終わってから同じ処理で行う
const fitState = { key: null, id: 0, worker: null };
function startFit(rides, key) {
  fitState.key = key;
  const id = ++fitState.id;
  const plain = rides.map((r) => ({ lng: r.lng, lat: r.lat, t: r.t, fare: r.fare }));
  const spots = poiList().map((p) => ({ lng: p.lng, lat: p.lat, cat: p.cat, name: p.name, rides: p.rides, prof: p.prof }));
  const drops = dropList();
  const done = (model) => {
    if (id !== fitState.id) return; // もっと新しい選び直しが始まっている
    fitState.key = null;
    cfg.csvModel = model ? { ...model, key } : null;
    // 需要の見方が変わったので、前の見方のエリアを少しずつ下げずに、すぐ置き換える
    save(); syncDemand(); demand.areas = new Map(); demand.update(demandTime(), 1); refreshHeat();
    if (!$('settings').classList.contains('hidden')) showSourcePanels();
  };
  try {
    if (!fitState.worker) fitState.worker = new Worker(new URL('./fit-worker.js?v=98', import.meta.url), { type: 'module' });
    fitState.worker.onmessage = (e) => { if (e.data && e.data.id === id) done(e.data.error ? null : e.data.model); };
    fitState.worker.onerror = () => { fitState.worker = null; setTimeout(() => done(safeFit(plain, spots, drops)), 50); };
    fitState.worker.postMessage({ id, rides: plain, spots, drops });
  } catch {
    setTimeout(() => done(safeFit(plain, spots, drops)), 50);
  }
}
const safeFit = (rides, spots, drops) => { try { return fitModel(rides, undefined, { spots, drops }); } catch { return null; } };

// ===== Android アプリ（Capacitor）の中か =====
// WebView では読み上げ・画面点灯維持・リンクでの保存が使えないので、本体側のプラグイン（NaviDevice 等）で行う
const isNative = () => { const c = window.Capacitor; return !!(c && c.isNativePlatform && c.isNativePlatform() && c.nativePromise); };
const nativeCall = (plugin, method, args = {}) => window.Capacitor.nativePromise(plugin, method, args);

// ===== 音声 =====
let jaVoice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  jaVoice = vs.find((v) => v.lang === 'ja-JP' && /Kyoko|O-Ren|Google/.test(v.name)) || vs.find((v) => v.lang && v.lang.startsWith('ja')) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, force = false) {
  if (!cfg.voice && !force) return;
  if (isNative()) { nativeCall('NaviDevice', 'speak', { text }).catch(() => {}); return; }
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  if (jaVoice) u.voice = jaVoice;
  u.rate = 1.05;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

// ===== トースト =====
let toastTimer = null;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ===== 地図 =====
// WebGL非対応などで地図を作れない場合も、案内（バナー・音声）は動くようにする
function createNullMap(center) {
  const el = document.getElementById('map');
  const layers = {}, vis = {}, srcs = {};
  return {
    on(ev, fn) { if (ev === 'load') setTimeout(fn, 0); },
    addControl() {},
    getStyle: () => ({ layers: [] }),
    getLayoutProperty: (id, p) => (p === 'visibility' ? vis[id] : null),
    setLayoutProperty: (id, p, v) => { if (p === 'visibility') vis[id] = v; },
    addSource: (id) => { srcs[id] = { setData() {} }; },
    getSource: (id) => srcs[id],
    addLayer: (l) => { layers[l.id] = l; },
    addImage() {},
    hasImage: () => true,
    getLayer: (id) => layers[id],
    getCanvasContainer: () => el,
    easeTo() {},
    getCenter: () => ({ toArray: () => center }),
    unproject: () => ({ lng: center[0], lat: center[1] }),
  };
}
const NullMarker = class { constructor() {} setLngLat() { return this; } addTo() { return this; } setRotation() { return this; } remove() {} };
let map, ML = window.maplibregl, mapError = null;
// 地図データは関西圏のタイルだけを読み込む（スタイルの読み込みに失敗した時は普通のスタイルで、地図を動かせる範囲だけ関西圏に）
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
let mapStyle = STYLE_URL;
if (ML) { try { mapStyle = await regionStyle(STYLE_URL); } catch { /* 普通のスタイル */ } }
const startCenter = cfg.lastCenter && inRegion(cfg.lastCenter[0], cfg.lastCenter[1]) ? cfg.lastCenter : DEFAULT_CENTER;
function mapPixelRatio() { return Math.min(window.devicePixelRatio || 1, cfg.eco ? 1.5 : 2); }
try {
  if (!ML) throw new Error('地図ライブラリを読み込めませんでした');
  map = new ML.Map({
    container: 'map',
    style: mapStyle,
    center: startCenter,
    maxBounds: VIEW_BOUNDS,
    minZoom: MIN_ZOOM,
    zoom: 14,
    attributionControl: false,
    pitchWithRotate: true,
    // 電池の節約：高解像度の画面でも描く細かさは2倍（省電力モードは1.5倍）まで。ラベルのフェード（描き直し）なし
    pixelRatio: mapPixelRatio(),
    fadeDuration: 0,
    refreshExpiredTiles: false,
  });
  // 地図の出典は小さな「i」だけ（押すと開く）。地図ライブラリは最初に開いた形で出すので、出したらすぐ閉じる
  const attrib = new ML.AttributionControl({ compact: true });
  map.addControl(attrib, 'bottom-right');
  const closeAttrib = () => { const el = document.querySelector('.maplibregl-ctrl-attrib'); if (el) { el.classList.remove('maplibregl-compact-show'); el.removeAttribute('open'); } };
  map.once('load', closeAttrib); map.once('idle', closeAttrib); setTimeout(closeAttrib, 0);
} catch (e) {
  mapError = /WebGL/i.test(String(e && (e.message || e))) ? 'この端末・ブラウザはWebGLに非対応' : (e.message || String(e));
  map = createNullMap(cfg.lastCenter || DEFAULT_CENTER);
  ML = { Marker: NullMarker };
}
const empty = { type: 'FeatureCollection', features: [] };
map.on('load', () => {
  mapThemed = null; applyTheme(); // 夜なら地図も暗く
  // 元の地図のバス停の印・名前も出さない（駅・空港は残す。数が多く運転中に地図が見づらくなるため）
  if (map.getLayer('poi_transit')) map.setFilter('poi_transit', ['match', ['get', 'class'], ['airport', 'rail'], true, false]);
  addRouteShields();
  for (const id of ['poi_r1', 'poi_r7', 'poi_r20']) if (map.getLayer(id)) { const f = map.getFilter(id); map.setFilter(id, ['all', ...(f ? [f] : []), ['!=', ['get', 'class'], 'bus']]); }
  // 地名を日本語優先に
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'symbol') continue;
    const tf = map.getLayoutProperty(layer.id, 'text-field');
    if (tf && JSON.stringify(tf).includes('name')) {
      map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:ja'], ['get', 'name']]);
    }
  }
  const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addSource('heat', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'heat', type: 'heatmap', source: 'heat', layout: { visibility: 'none' },
    paint: {
      'heatmap-weight': ['interpolate', ['linear'], ['get', 'score'], 0, 0, 1.5, 1],
      // 案内中は拡大して見るので、拡大するほど強めに（需要の濃淡が見えるように）
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 11, 1, 14, 1.8, 17, 3],
      'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 11, 25, 16, 160],
      'heatmap-opacity': 0.85,
      // オレンジ一色。需要が多いほど濃く（透明 → 薄いオレンジ → 濃いオレンジ）
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(255,152,0,0)', 0.1, 'rgba(255,183,77,0.3)', 0.35, 'rgba(255,152,0,0.5)', 0.65, 'rgba(245,124,0,0.68)', 1, 'rgba(230,81,0,0.85)'],
    },
  }, firstSymbol);
  // ルートは区間ごとに分けて描く：次のポイントまで（leg=0）は濃い青で太く上に、その先（leg>=1）は細く淡く下に。
  // 同じ交差点を2回通る時も、今進む線が上に見える。線の上には矢印を付けない。次の右左折は白い矢印で示す
  addArrowImages();
  map.addSource('route', { type: 'geojson', data: empty });
  map.addSource('turn', { type: 'geojson', data: empty });
  const lw = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, a, 18, b];
  const lineLayout = { 'line-join': 'round', 'line-cap': 'round' };
  map.addLayer({ id: 'route-later-casing', type: 'line', source: 'route', filter: ['>=', ['get', 'leg'], 1], layout: lineLayout, paint: { 'line-color': '#5b6f99', 'line-width': lw(5, 14), 'line-opacity': 0.55 } }, firstSymbol);
  map.addLayer({ id: 'route-later-line', type: 'line', source: 'route', filter: ['>=', ['get', 'leg'], 1], layout: lineLayout, paint: { 'line-color': '#a8c3f5', 'line-width': lw(3, 9), 'line-opacity': 0.85 } }, firstSymbol);
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ['==', ['get', 'leg'], 0], layout: lineLayout, paint: { 'line-color': '#0b57d0', 'line-width': lw(7, 22) } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['==', ['get', 'leg'], 0], layout: lineLayout, paint: { 'line-color': '#4c8df6', 'line-width': lw(4.5, 16) } });
  // ルート上の手上げの需要：ルートの線そのものを橙に塗る（渋滞の色分けと同じ見せ方。青い縁取りは残るので、ルートだとわかる）
  // 手上げが多め（流しの乗車が近くに1.5件分以上）は橙、とても多い（3件分以上）は朱色。色はどの色覚でも見分けやすい色（カラーユニバーサルデザイン）
  const hailVis = cfg.hailOn === false ? 'none' : 'visible';
  map.addSource('hailroute', { type: 'geojson', data: empty });
  map.addLayer({ id: 'hail-band', type: 'line', source: 'hailroute', filter: ['==', ['geometry-type'], 'LineString'], layout: { ...lineLayout, visibility: hailVis },
    paint: { 'line-color': ['match', ['get', 'level'], 2, '#d55e00', '#e69f00'], 'line-width': lw(4.5, 16) } });
  // 次の右左折：交差点の手前から曲がった先までの白い矢印
  map.addLayer({ id: 'turn-casing', type: 'line', source: 'turn', filter: ['==', ['geometry-type'], 'LineString'], layout: lineLayout, paint: { 'line-color': '#0b3d91', 'line-width': lw(6, 18) } });
  map.addLayer({ id: 'turn-line', type: 'line', source: 'turn', filter: ['==', ['geometry-type'], 'LineString'], layout: lineLayout, paint: { 'line-color': '#ffffff', 'line-width': lw(3, 10) } });
  map.addLayer({ id: 'turn-head', type: 'symbol', source: 'turn', filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': 'turn-head', 'icon-size': lw(0.45, 1.2), 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true } });
  // 手上げの需要が多い所（ルートの先の、ひとかたまりごとの一番高い所。近い3か所）に手のマーク
  map.addLayer({ id: 'hail-hand', type: 'symbol', source: 'hailroute', filter: ['==', ['geometry-type'], 'Point'],
    layout: { visibility: hailVis, 'icon-image': 'hail-hand', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 17, ['match', ['get', 'level'], 2, 1.4, 1.15]], 'icon-allow-overlap': true } });
  // タクシー乗り場（地図に出すだけ。巡回の行き先・需要には入れない）。バス停は使わない（数が多く地図が見づらいため）。地図の地名・お店のマークより上、右左折の矢印の下に描く
  // （地名より下に置くと、地名・お店のマークが先に場所を取って乗り場が隠れる）
  // タクシー乗り場は広く見た時から（ズーム12〜）。乗り場の名前はズーム15〜
  // 乗り場は青い「TAXI」の看板。今の需要度は外側の枠の色（低い：白・ふつう：黄・高い：橙）。夜間の乗り場は右上に月
  // 重なり：巡回の番号・手上げの手・右左折の矢じりの所には乗り場を出さない（そちらを優先）。乗り場どうしが重なる時は需要の高い乗り場を残す
  const stopsVis = cfg.stopsOn === false ? 'none' : 'visible';
  // 文字の書体は地図（ベースの地図）の地名と同じものを使う（日本語が出るように）
  const stopFont = ((map.getStyle().layers.find((l) => l.layout && Array.isArray(l.layout['text-font'])) || {}).layout || {})['text-font'] || ['Noto Sans Regular'];
  // 需要の高い乗り場は枠の色と太さで分かる
  const STOP_SIZE = ['interpolate', ['linear'], ['zoom'], 12, 0.7, 17, 1.1];
  // 鉄道が乱れている駅（乗り場の下に置く）：駅の建物を塗り、駅の位置に丸と「遅延」「運休」の文字
  map.addSource('railbld', { type: 'geojson', data: empty });
  map.addLayer({ id: 'rail-building', type: 'fill', source: 'railbld', minzoom: 12,
    paint: { 'fill-color': ['match', ['get', 'lv'], 2, '#d93025', '#f29900'], 'fill-opacity': 0.75, 'fill-outline-color': '#ffffff' } }, 'turn-casing');
  map.on('idle', () => { if (drawRail.pts && drawRail.pts.length && (Date.now() - (railBuildings.at || 0) > 3000)) { railBuildings.at = Date.now(); railBuildings(); } });
  map.addSource('railst', { type: 'geojson', data: empty });
  // 駅の印：白い縁の黄色い丸に「！」（遅延・運休は建物の色と文字で分ける）。押すと路線・状況・原因・区間を出す
  if (!map.hasImage('rail-warn')) map.addImage('rail-warn', railWarnIcon(), { pixelRatio: 2 });
  map.addLayer({ id: 'rail-station', type: 'symbol', source: 'railst', minzoom: 10,
    layout: { 'icon-image': 'rail-warn', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 15, 1], 'icon-allow-overlap': true, 
      'text-field': ['step', ['zoom'], '', 13, ['get', 'label']], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true, 'text-font': stopFont },
    paint: { 'text-color': ['match', ['get', 'lv'], 2, '#a50e0e', '#8a4b00'], 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 } }, 'turn-casing');
  map.on('click', 'rail-station', (e) => { const f = e.features && e.features[0]; if (f) toast(railStationText(f.properties.name), 8000); });
  drawRail();
  map.addSource('stops', { type: 'geojson', data: empty });
  map.addLayer({ id: 'stops-taxi', type: 'symbol', source: 'stops', minzoom: 12,
    layout: { visibility: stopsVis, 'symbol-sort-key': ['get', 'sort'], 'icon-padding': 1,
      'icon-image': ['concat', ['match', ['get', 'kind'], 'taxi-night', 'stop-taxi-night-', 'stop-taxi-'], ['to-string', ['get', 'lv']]],
      'icon-size': STOP_SIZE,
      'text-field': ['step', ['zoom'], '', 15, ['get', 'name']], 'text-size': 12, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true, 'text-font': stopFont },
    paint: { 'text-color': '#3a2c00', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 } }, 'turn-casing');
  for (const id of ['stops-taxi']) {
    map.on('click', id, (e) => { const f = e.features && e.features[0]; if (f) toast(stopText(f.properties), 5000); });
  }
  // 巡回の番号（HTMLのマーカー）の場所を、見えない記号で押さえる（その下の乗り場を隠す）
  map.addSource('tourblock', { type: 'geojson', data: empty });
  map.addLayer({ id: 'tour-block', type: 'symbol', source: 'tourblock',
    layout: { 'icon-image': 'tour-block', 'icon-allow-overlap': true }, paint: { 'icon-opacity': 0 } });
  drawTourBlock();
  loadStops().then((j) => { stopsData = j; drawStops(); });
  refreshHeat();
});
map.on('dragstart', () => { if (running) setFollow(false); });

// 右左折の矢じりの画像
function addArrowImages() {
  const make = (draw, size = 48) => {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const x = c.getContext('2d'); draw(x, size);
    return x.getImageData(0, 0, size, size);
  };
  // 上向き（進む向き）の矢じり
  const head = make((x, s) => {
    x.beginPath(); x.moveTo(s * 0.5, s * 0.08); x.lineTo(s * 0.92, s * 0.72); x.lineTo(s * 0.08, s * 0.72); x.closePath();
    x.lineJoin = 'round'; x.strokeStyle = '#0b3d91'; x.lineWidth = s * 0.1; x.stroke(); x.fillStyle = '#fff'; x.fill();
  }, 64);
  // 手上げのマーク：濃い橙の丸に、白い手（手のひら・4本の指・親指）
  const hand = make((x, s) => {
    x.fillStyle = '#b35900'; x.beginPath(); x.arc(s / 2, s / 2, s * 0.47, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#ffffff'; x.lineWidth = s * 0.05; x.stroke();
    x.fillStyle = '#ffffff';
    const r = (px, py, w, h) => { x.beginPath(); const rr = w / 2; x.moveTo(px + rr, py); x.arcTo(px + w, py, px + w, py + h, rr); x.arcTo(px + w, py + h, px, py + h, rr); x.arcTo(px, py + h, px, py, rr); x.arcTo(px, py, px + w, py, rr); x.fill(); };
    const u = s / 64;
    r(20 * u, 30 * u, 26 * u, 22 * u); // 手のひら
    [[20, 13, 25], [27, 9, 28], [34, 10, 27], [41, 14, 24]].forEach(([px, py, h]) => r(px * u, py * u, 6 * u, h * u)); // 指
    x.save(); x.translate(18 * u, 38 * u); x.rotate(-0.7); r(-3 * u, -12 * u, 6 * u, 16 * u); x.restore(); // 親指
  }, 64);
  // タクシー乗り場：本物の「タクシーのりば」の看板のように、青い板に白い「TAXI」と正面から見た白い車
  // 需要度は外側の枠の色：低い＝白、ふつう＝黄、高い＝橙（太く）。夜間の乗り場は右上に紺の丸と月
  const SIGN = '#1a56c4';
  const LV = [['#ffffff', 4], ['#f5c400', 6], ['#d55e00', 7]];
  const front = (x, s) => { // 正面から見た車
    const u = s / 64; x.fillStyle = '#ffffff';
    const rr = (px, py, w, h, r) => { x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r); x.arcTo(px + w, py + h, px, py + h, r); x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath(); x.fill(); };
    rr(28 * u, 28 * u, 8 * u, 4 * u, 1 * u); // 屋根の行灯
    x.beginPath(); x.moveTo(21 * u, 41 * u); x.lineTo(24 * u, 32 * u); x.lineTo(40 * u, 32 * u); x.lineTo(43 * u, 41 * u); x.closePath(); x.fill(); // 屋根
    rr(15 * u, 40 * u, 34 * u, 11 * u, 3 * u); // 車体
    rr(17 * u, 49 * u, 6 * u, 6 * u, 1.5 * u); rr(41 * u, 49 * u, 6 * u, 6 * u, 1.5 * u); // 車輪
    x.fillStyle = SIGN;
    x.beginPath(); x.moveTo(24 * u, 40 * u); x.lineTo(26 * u, 34.5 * u); x.lineTo(38 * u, 34.5 * u); x.lineTo(40 * u, 40 * u); x.closePath(); x.fill(); // 窓
    x.beginPath(); x.arc(20.5 * u, 45 * u, 2.6 * u, 0, Math.PI * 2); x.arc(43.5 * u, 45 * u, 2.6 * u, 0, Math.PI * 2); x.fill(); // ライト
  };
  const sign = (x, s, ring, w) => {
    const u = s / 64, r = 10 * u, a = 2 * u, b = s - 2 * u;
    x.beginPath(); x.moveTo(a + r, a); x.arcTo(b, a, b, b, r); x.arcTo(b, b, a, b, r); x.arcTo(a, b, a, a, r); x.arcTo(a, a, b, a, r); x.closePath();
    x.fillStyle = ring; x.fill(); x.lineWidth = 1.5 * u; x.strokeStyle = 'rgba(0,0,0,.45)'; x.stroke(); // 外枠（需要度の色）
    const c = a + w * u, d = b - w * u, r2 = 7 * u;
    x.beginPath(); x.moveTo(c + r2, c); x.arcTo(d, c, d, d, r2); x.arcTo(d, d, c, d, r2); x.arcTo(c, d, c, c, r2); x.arcTo(c, c, d, c, r2); x.closePath();
    x.fillStyle = SIGN; x.fill();
    x.fillStyle = '#ffffff'; x.font = `900 ${14 * u}px Arial, Helvetica, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    x.fillText('TAXI', s / 2, 26 * u, d - c - 4 * u);
    front(x, s);
  };
  const moon = (x, s) => {
    const u = s / 64;
    x.fillStyle = '#1d2b64'; x.beginPath(); x.arc(53 * u, 11 * u, 10 * u, 0, Math.PI * 2); x.fill();
    x.lineWidth = 1.5 * u; x.strokeStyle = '#ffffff'; x.stroke();
    x.fillStyle = '#f5c400'; x.beginPath(); x.arc(53 * u, 11 * u, 6 * u, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#1d2b64'; x.beginPath(); x.arc(56 * u, 8.5 * u, 5 * u, 0, Math.PI * 2); x.fill(); // 月
  };
  const taxiImgs = LV.map(([ring, w]) => make((x, s) => sign(x, s, ring, w), 64));
  const taxiNightImgs = LV.map(([ring, w]) => make((x, s) => { sign(x, s, ring, w); moon(x, s); }, 64));
  // 巡回の番号の場所を押さえる見えない四角（番号の丸 約28px）
  const block = make(() => {}, 60);
  try {
    taxiImgs.forEach((im, i) => map.addImage(`stop-taxi-${i}`, im, { pixelRatio: 2 }));
    taxiNightImgs.forEach((im, i) => map.addImage(`stop-taxi-night-${i}`, im, { pixelRatio: 2 }));
    map.addImage('tour-block', block, { pixelRatio: 2 });
    map.addImage('turn-head', head, { pixelRatio: 2 });
    map.addImage('hail-hand', hand, { pixelRatio: 2 });
  } catch { /* 地図が使えない端末 */ }
}

const puckEl = document.createElement('div');
puckEl.className = 'puck';
puckEl.innerHTML = '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="#fff"/><path d="M24 7 37 38 24 31 11 38z" fill="#1a73e8"/></svg>';
const puck = new ML.Marker({ element: puckEl, rotationAlignment: 'map', pitchAlignment: 'map' });
// 現在地の印：ルートの上を走っている間はルートの線の上に置き、次の位置まで線に沿って動かす
// （地図の移動と同じ長さ・同じ速さで動かすので、印は画面の同じ所にいて、ルートの線からずれない）
const puckAnim = { added: false, route: null, along: null, point: null, raf: 0 };
function placePuck(point, brg) {
  if (!puckAnim.added) { puck.setLngLat(point).addTo(map); puckAnim.added = true; } else puck.setLngLat(point);
  puck.setRotation(brg);
  puckAnim.point = point;
}
function puckAt(route, along) {
  puckAnim.route = route; puckAnim.along = along;
  placePuck(pointAt(route, along).point, routeBearing(route, along));
}
function movePuck(dp, dur) {
  if (puckAnim.raf) { cancelAnimationFrame(puckAnim.raf); puckAnim.raf = 0; }
  if (!dp.route) { puckAnim.route = null; puckAnim.along = null; placePuck(dp.point, dp.bearing); return; }
  // 動き始める位置：同じルートなら今の along、ルートがつなぎ替わったら今の印の位置を新しいルートに合わせ直す
  let from = null;
  if (puckAnim.route === dp.route && puckAnim.along != null) from = puckAnim.along;
  else if (puckAnim.point) { const sn = snapToRoute(dp.route, puckAnim.point, dp.along); if (sn.dist < 25) from = sn.along; }
  const to = dp.along;
  if (from == null || dur <= 0 || Math.abs(to - from) < 0.5 || to - from > 250 || from - to > 30 || typeof requestAnimationFrame !== 'function') { puckAt(dp.route, to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    puckAt(dp.route, from + (to - from) * k);
    drawRoute(); // 線の始まりを印に合わせて進める（通り過ぎた線を残さない）
    puckAnim.raf = k < 1 ? requestAnimationFrame(step) : 0;
  };
  puckAnim.raf = requestAnimationFrame(step);
}
function removePuck() {
  if (puckAnim.raf) cancelAnimationFrame(puckAnim.raf);
  Object.assign(puckAnim, { added: false, route: null, along: null, point: null, raf: 0 });
  puck.remove();
}
// これから通るポイントの印（1＝次に通るポイント）。ゴールの印は出さない
let tourMarkers = [];
function drawTourMarkers(areas) {
  tourMarkers.forEach((m) => m.remove());
  tourMarkers = areas.map((a, i) => {
    const el = document.createElement('div');
    el.className = 'tour-dot' + (i === 0 ? ' next' : '');
    el.textContent = String(i + 1);
    return new ML.Marker({ element: el }).setLngLat(a.center).addTo(map);
  });
  tourCenters = areas.map((a) => a.center);
  drawTourBlock();
}
let tourCenters = [];
function drawTourBlock() {
  const src = map.getSource && map.getSource('tourblock');
  if (src) src.setData({ type: 'FeatureCollection', features: tourCenters.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) });
}

// ===== 道路番号の看板（国道・県道） =====
// 元の地図の看板は番号をまとめて「2;171」のように1枚に書くので、路線ごとに独立した看板を、
// 国道は青い逆五角形（おにぎり形の国道の標識）、県道は青い六角形（都道府県道の標識）で横に並べる。
// 地図のデータ（transportation_name）の route_1〜3 に路線の種類（JP:national / JP:prefectural）と番号が入っている
const SHIELD_NET = { 'JP:national': 'n', 'JP:prefectural': 'p' };
function addRouteShields() {
  const base = map.getLayer('highway-shield-non-us');
  if (!base) return;
  const sec = (k) => {
    const net = ['get', `route_${k}_network`], ref = ['to-string', ['get', `route_${k}_ref`]];
    const ok = ['all', ['has', `route_${k}_ref`], ['match', net, Object.keys(SHIELD_NET), true, false], ['<=', ['length', ref], 3]];
    return { ok, img: ['image', ['case', ok, ['concat', 'jp-shield:', ['match', net, 'JP:national', 'n', 'p'], ':', ref], 'jp-shield-blank']] };
  };
  const S = [1, 2, 3].map(sec);
  const font = (map.getLayoutProperty('highway-shield-non-us', 'text-font')) || ['Noto Sans Regular'];
  map.addLayer({
    id: 'jp-shield', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', minzoom: 9,
    filter: ['all', ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false], ['any', ...S.map((x) => x.ok)]],
    layout: {
      'symbol-placement': ['step', ['zoom'], 'point', 11, 'line'], 'symbol-spacing': 220,
      'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport', 'text-font': font, 'text-size': 10,
      'text-field': ['format', S[0].img, {}, ' ', {}, S[1].img, {}, ' ', {}, S[2].img, {}],
    },
  }, 'highway-shield-non-us');
  for (const id of ['highway-shield-non-us', 'road_shield_us']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
}
// 看板の絵は、使う番号の分だけその場で描く（styleimagemissing）
function shieldImage(kind, num) {
  const r = 2, digits = String(num).length, h = 20 * r, w = (kind === 'n' ? 16 + digits * 7 : 20 + digits * 7) * r;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const path = () => {
    x.beginPath();
    if (kind === 'n') { // 逆五角形（上が平ら、下がとがる）
      const m = 1.5 * r;
      x.moveTo(m, m); x.lineTo(w - m, m); x.lineTo(w - m, h * 0.58); x.lineTo(w / 2, h - m); x.lineTo(m, h * 0.58);
    } else { // 六角形（左右がとがる）
      const m = 1.5 * r, e = 5 * r;
      x.moveTo(e, m); x.lineTo(w - e, m); x.lineTo(w - m, h / 2); x.lineTo(w - e, h - m); x.lineTo(e, h - m); x.lineTo(m, h / 2);
    }
    x.closePath();
  };
  path(); x.fillStyle = '#ffffff'; x.fill(); x.lineWidth = 3 * r; x.strokeStyle = '#ffffff'; x.lineJoin = 'round'; x.stroke();
  path(); x.fillStyle = '#1d50a2'; x.fill();
  x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `700 ${12 * r}px "Roboto", "Hiragino Sans", "Noto Sans JP", sans-serif`;
  x.fillText(String(num), w / 2, kind === 'n' ? h * 0.42 : h / 2 + r * 0.5);
  return { width: w, height: h, data: new Uint8Array(x.getImageData(0, 0, w, h).data.buffer) };
}
if (map.on) map.on('styleimagemissing', (e) => {
  const id = e.id || '';
  try {
    if (id === 'jp-shield-blank') map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    else if (id.startsWith('jp-shield:')) { const [, kind, num] = id.split(':'); map.addImage(id, shieldImage(kind, num), { pixelRatio: 2 }); }
  } catch { /* もう追加済み */ }
});

// ===== タクシー乗り場 =====
// 乗り場の色（需要度）は、日報の「乗り場」の乗車（今の時刻・曜日に近いほど重い）から。無ければその場所の需要エリアの強さから
let stopsData = null;
function drawStops() {
  const src = map.getSource && map.getSource('stops');
  if (!src || !stopsData) return;
  const now = demandTime();
  const stand = (cfg.csvRides || []).filter((r) => rideType(r) === 'stand');
  let max = 0;
  for (const a of demand.areas.values()) max = Math.max(max, a.score);
  const areaLv = (p) => { const a = demand.areas.get(cellKey(p)); return a && max > 0 ? Math.max(1, Math.round((a.score / max) * 5)) : 0; };
  const lv = standLevels(stopsData.taxi, standScores(stopsData.taxi, stand, now), areaLv);
  src.setData(stopsGeoJSON(stopsData, lv));
}

// ===== 案内アイコン =====
function arrowSVG(kind) {
  const left = kind.endsWith('left');
  const k = kind.replace('-left', '-right').replace(/^left$/, 'right');
  const paths = {
    straight: '<path d="M24 42V12" /><polygon points="13,20 24,6 35,20"/>',
    'slight-right': '<path d="M18 42V28L31 15" /><polygon points="24,10 38,8 36,22"/>',
    right: '<path d="M16 42V26q0-8 8-8h10" /><polygon points="32,8 44,18 32,28"/>',
    'sharp-right': '<path d="M16 42V12l14 18" /><polygon points="24,34 37,39 35,25"/>',
    uturn: '<path d="M16 42V20q0-10 10-10t10 10v10" /><polygon points="28,28 36,40 44,28"/>',
    roundabout: '<circle cx="24" cy="26" r="8" /><path d="M24 42V34M30 20l6-6" /><polygon points="30,8 42,8 42,20"/>',
  };
  const body = paths[k] || paths.straight;
  const flip = left ? ' transform="translate(48 0) scale(-1 1)"' : '';
  return `<svg viewBox="0 0 48 48"><g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"${flip}>${body.replace(/<polygon/g, '<polygon fill="#fff" stroke="none"')}</g></svg>`;
}
// 距離：数字と単位の間はあけない（300m・1.2km）
function distParts(m) {
  if (m >= 1000) return [(m / 1000).toFixed(1), 'km'];
  if (m >= 100) return [String(Math.round(m / 50) * 50), 'm'];
  return [String(Math.max(10, Math.round(m / 10) * 10)), 'm'];
}
function fmtDist(m) { return distParts(m).join(''); }
// 上のバナーの大きな距離：単位は少し小さく、数字にくっつけて出す
function setBannerDist(m) {
  const [n, u] = distParts(m);
  const el = $('b-dist');
  el.textContent = n;
  const s = document.createElement('span');
  s.className = 'b-unit';
  s.textContent = u;
  el.appendChild(s);
}

// ===== ナビ =====
// ルートの計算：スマホの中だけ（道路網 data/roads/ のタイル。GitHub Actions で週1回 OpenStreetMap から作る）。ルートサーバーには接続しない
// GPSのまわりと、ルートが通る範囲のタイルだけを読む（js/router-worker.js）
const localRouter = new LocalRouterClient();
const makeRouter = () => new HybridRouter(localRouter, null, { mode: 'local' });
let router = makeRouter();
// 道路網は先に読み込んでおく（初回は数MB。2回目からはスマホに保存した物を使う）
localRouter.load().catch(() => {});
const nav = new EndlessNavigator({
  router: { route: (...a) => router.route(...a), matrix: (...a) => router.matrix(...a) },
  demand,
  settings: settingsForNav(),
  emit: (type, data) => {
    if (type === 'voice') { speak(data); }
    else if (type === 'status') { toast(data); }
    else if (type === 'pass') {
      if (data.wait) { drawRoute(); return; } // 配車を待つジグザグの点は読み上げない
      const next = nav.tourRemaining()[0];
      speak(`${demand.areaName(data)}です${next ? `。次は${demand.areaName(next)}を通ります` : ''}`);
      drawRoute();
    }
    else if (type === 'route') {
      const w = data.tour && data.tour[0] && data.tour[0].wait ? data.tour[0] : null;
      if (w && !emitWait.on) { emitWait.on = true; speak(`ふだん配車が多い時間です。${w.name.replace(/^配車待ち（|）$/g, '')}を、南北に走って配車を待ちます`); }
      else if (!w && emitWait.on) { emitWait.on = false; if (data.mode !== 'initial') speak('配車を待つ走り方を終えて、巡回に戻ります'); }
      if (data.mode === 'switch' && !w) toast(`需要の変化に合わせて、${tourText(data.tour)}を通るルートに変えます`);
      if (data.mode === 'initial') speak(`巡回を開始します。${w ? '' : tourSpeech(data.tour)}`);
      drawRoute();
    }
  },
});
// 「三宮駅周辺 → 新神戸駅 → 北野」のような表示と、読み上げ用の文
const emitWait = { on: false }; // 配車を待つ走り方の最中か（入った時・終えた時に一度だけ読み上げる）
const shortArea = (a) => (a && a.name) || '需要エリア';
function tourText(tour) {
  if (!tour || !tour.length) return '需要エリア';
  return [demand.areaName(tour[0]), ...tour.slice(1).map(shortArea)].join(' → ');
}
function tourSpeech(tour) {
  return `${(tour && tour.length ? tour : [null]).map((a) => demand.areaName(a)).join('、')}を通ります`;
}
function settingsForNav() {
  return { commitSec: +cfg.commitSec, replanMs: cfg.replanMin * 60e3, switchGain: +cfg.switchGain, radiusM: cfg.radiusKm * 1000, tourMax: Math.min(3, Math.max(1, +cfg.tourMax || 2)), revisitMin: Math.min(180, Math.max(15, +cfg.revisitMin || 60)), pickMode: cfg.pickMode === 'nearest' ? 'nearest' : 'demand', waitMode: featureOn('waitMode') };
}

let running = false, riding = false, simulate = false, follow = true;
let watchId = null, simTimer = null, loopTimer = null, demandTimer = null, wakeLock = null;
let lastFix = null, simPos = null;

// 需要の見込みの答え合わせの記録（js/calib.js）
function calibLog() {
  const c = cfg.calib;
  if (!c || !c.days || !c.stats || !Array.isArray(c.done)) cfg.calib = emptyLog();
  return cfg.calib;
}
// 巡回中（空車）に、いたエリアと見込み（調整前）を記録する。試走（シミュレーション）・休止中（乗車中）は記録しない
function recordCalib(prev, fix) {
  if (!running || riding || simulate || !prev || !nav.route) return;
  const dt = Math.min(fix.t - prev.t, 60e3);
  if (!(dt > 0)) return;
  // 効き目を確かめる実験：巡回ナビを使った日と時間（使った日だけ成績を比べる）
  const dk = expDay(fix.t), run = cfg.expRun || (cfg.expRun = {});
  run[dk] = Math.round(((run[dk] || 0) + dt / 60e3) * 10) / 10;
  if (Object.keys(run).length > 400) for (const k of Object.keys(run).sort().slice(0, 100)) delete run[k];
  const p = fix.point, f = demand.calibAt(p);
  const lam = demand.rateAt(p);
  recordExposure(calibLog(), fix.t, cellKey(p), p, lam / f, dt / 60e3);
  demand.today.expose(fix.t, cellKey(p), lam / demand.todayAt(p, fix.t), dt / 60e3); // 今日の分を学ぶ（今日の倍率を入れない見込みで）
  if (!recordCalib.saved || fix.t - recordCalib.saved > 60e3) { recordCalib.saved = fix.t; save(); }
}

// GPSの位置の選別（バックグラウンドから戻した時の古い位置・精度の悪い位置・跳んだ位置を使わない。js/fixgate.js）
const fixGate = new FixGate();
function onFix(fix) {
  let gap = false;
  if (!simulate) {
    const g = fixGate.accept(fix);
    if (!g.ok) return;
    gap = g.gap;
  }
  if (gap) {
    // 間があいた：現在地の印は前の位置から動かさず、新しい位置へそのまま置き直す。地図も今の位置へ
    if (puckAnim.raf) { cancelAnimationFrame(puckAnim.raf); puckAnim.raf = 0; }
    puckAnim.route = null; puckAnim.along = null; puckAnim.point = null;
    render.cam = null; render.jump = true;
  }
  if (!gap) recordCalib(lastFix, fix);
  if (!onFix.warned && !inRegion(fix.point[0], fix.point[1])) { onFix.warned = true; toast(`現在地が${REGION_NAME}の外です。地図は${REGION_NAME}だけを読み込みます`, 6000); }
  lastFix = fix;
  cfg.lastCenter = fix.point;
  if (!riding) nav.update(fix, gap);
  checkHomeArrival(fix.point);
  aroundGPS(fix);
  render();
}

// fresh：端末にたまった位置を使わず、新しく測った位置だけを受け取る（バックグラウンドから戻した時）
function startGPS(fresh = false) {
  if (!('geolocation' in navigator)) { toast('この端末は位置情報に対応していません'); return; }
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(
    (p) => onFix({
      point: [p.coords.longitude, p.coords.latitude],
      speed: p.coords.speed,
      heading: p.coords.heading,
      accuracy: p.coords.accuracy,
      t: p.timestamp,
    }),
    (e) => toast(e.code === 1 ? '位置情報の利用を許可してください' : '現在地を取得できません'),
    { enableHighAccuracy: true, maximumAge: fresh ? 0 : 1000, timeout: 15000 }
  );
}

function startSim() {
  simPos = cfg.lastCenter || map.getCenter().toArray();
  let simAlong = null;
  simTimer = setInterval(() => {
    const v = cfg.simSpeed / 3.6;
    if (nav.route && !riding) {
      simAlong = Math.max(simAlong ?? 0, nav.along) + v;
      const at = pointAt(nav.route, Math.min(simAlong, nav.route.length));
      simPos = at.point;
      if (simAlong >= nav.route.length) simAlong = nav.route.length;
      onFix({ point: simPos, speed: v, heading: at.bearing, accuracy: 5, t: Date.now() });
    } else {
      onFix({ point: simPos, speed: 0, heading: null, accuracy: 5, t: Date.now() });
    }
  }, 1000);
  // ルートが付け替わったら along が変わるので同期
  nav._origApply = nav._origApply || nav.apply.bind(nav);
  nav.apply = (...a) => { nav._origApply(...a); simAlong = nav.along; };
}

async function requestWakeLock() {
  if (isNative()) { nativeCall('NaviDevice', 'keepAwake', { on: true }).catch(() => {}); return; }
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* noop */ }
}
// バックグラウンドから戻った時：GPSを測り直し（たまった古い位置は使わない）、戻した直後の精度の悪い位置・古い位置を選別する
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { document.hiddenAt = Date.now(); return; }
  fixGate.resume(Date.now());
  if (running && !simulate && watchId != null) startGPS(true);
  if (running) { requestWakeLock(); render.cam = null; render(); }
});
// 画面を閉じずに端末を戻した時（ページの復元）も同じ
window.addEventListener('pageshow', (e) => { if (e.persisted) { fixGate.resume(Date.now()); if (running && !simulate && watchId != null) startGPS(true); } });

// ===== GPSのまわりだけを読む（道路網のタイル・需要スポット） =====
// 道路網：500m 進むか向きが大きく変わるたびに、まわり4km と進む先（4km 先のまわり4km）のタイルを Worker に先読みさせる
//   （時速60kmなら 4km は4分。先読みは Worker の中なので、画面は止まらない）
// 需要スポット：巡回を始めた所からではなく、今いる所のまわり（営業エリア半径＋1.5km）。2km 進んだら取り直す（サイトのファイルから。重い計算は少し後で）
const AROUND = { FOCUS_M: 500, FOCUS_DEG: 60, SPOTS_M: 2000 };
function aroundGPS(fix) {
  const p = fix.point, h = fix.heading != null && Number.isFinite(fix.heading) ? fix.heading : nav.heading;
  const f = aroundGPS.focus;
  if (!f || haversine(f.p, p) > AROUND.FOCUS_M || (h != null && f.h != null && Math.abs(((h - f.h + 540) % 360) - 180) > AROUND.FOCUS_DEG)) {
    aroundGPS.focus = { p, h };
    localRouter.focus(p, h);
  }
  if (running && cfg.spotsCenter && !aroundGPS.busy && haversine(cfg.spotsCenter, p) > AROUND.SPOTS_M) {
    aroundGPS.busy = true;
    ensureSpots(p, { quiet: true }).then(() => new Promise((r) => setTimeout(r, 50))).then(() => {
      // 地点だけを入れ替える（営業ログのモデルなどは作り直さない。1分ごとの需要の更新と同じ重さ）
      const manual = cfg.demandSource !== 'csv';
      demand.spots = manual ? cfg.spots.concat(cfg.events.filter((e) => e.kind === 'custom').map((e) => ({ ...e, cat: 'custom' }))) : [];
      demand.poiSpots = manual ? [] : poiList();
      demand.update(demandTime()); refreshHeat();
    })
      .catch(() => {}).finally(() => { aroundGPS.busy = false; });
  }
}

// ===== 営業区域（神戸市域交通圏・A地域）と拠点エリア =====
// 行き先は営業区域の中だけ。拠点エリアを選ぶと、そこへ向かって帰りながら巡回する／その中だけで巡回する（js/zone.js・demand.js の evalArea）
let areaData = null;
const homeShape = () => (areaData && cfg.homeArea && areaData.areas.find((a) => a.name === cfg.homeArea)) || null;
const homeOn = () => !!homeShape() && (cfg.homeMode === 'return' || cfg.homeMode === 'stay');
function applyArea() {
  const home = homeShape();
  nav.areaOpts = { zone: areaData ? areaData.zone : null, home, homeMode: home ? cfg.homeMode || 'off' : 'off' };
  homeArrived = home ? home.contains((lastFix && lastFix.point) || cfg.lastCenter || [0, 0]) : false;
  const sel = $('set-home');
  if (sel && areaData && sel.options.length <= 1) {
    for (const a of areaData.areas) { const o = document.createElement('option'); o.value = a.name; o.textContent = a.name; sel.appendChild(o); }
    sel.value = cfg.homeArea || '';
  }
  homeInfo();
}
function homeInfo() {
  const el = $('set-home-info');
  if (!el) return;
  const h = homeShape();
  el.textContent = !areaData ? '区域を読み込んでいます…'
    : !h || cfg.homeMode === 'off' ? `行き先は${areaData.zone.name}の中だけ。拠点エリアは使っていません`
    : cfg.homeMode === 'return' ? `${h.name}へ向かって帰りながら、途中の需要エリアを回ります（拠点に近づく所だけ）。着いたら${h.name}の中で巡回します`
    : `${h.name}の中だけで巡回します（外にいる時は、まず${h.name}の中の需要エリアへ）`;
}
let homeArrived = false;
// 帰りながら巡回で拠点エリアに着いた時に知らせる
function checkHomeArrival(p) {
  const h = homeShape();
  if (!h || cfg.homeMode !== 'return') return;
  const inside = h.contains(p);
  if (inside && !homeArrived) { toast(`${h.name}に着きました。この中で巡回します`, 6000); if (cfg.voice) speak(`${h.name}に着きました`); }
  homeArrived = inside;
}
loadArea().then((d) => { areaData = d; applyArea(); });

// 需要スポットを取る範囲：今いる所のまわり（営業エリア半径＋1.5km）。拠点エリアの中の需要は、近づいてから読む
//   （それまでは拠点エリアそのものへ向かう：demand.js の homeAnchor）
function spotsCircle(center) {
  return { c: center, r: cfg.radiusKm * 1000 + 1500, key: '' };
}

const SPOTS_VER = 2;
async function ensureSpots(center, { quiet = false } = {}) {
  const sc = spotsCircle(center);
  const near = cfg.spots.length && cfg.spotsCenter && (cfg.spotsKey || '') === sc.key && haversine(cfg.spotsCenter, sc.c) < (quiet ? AROUND.SPOTS_M : cfg.radiusKm * 500);
  if (near && cfg.spotsVer === SPOTS_VER) return;
  // 取り直し（種類が増えた・観光地が取れなかった）は、前の地点があれば急がない：失敗したら30分は試さない
  if (near && cfg.spotsTried && Date.now() - cfg.spotsTried < 30 * 60e3) return;
  if (!near && !quiet) toast('周辺の需要スポットを取得しています…', 8000);
  try {
    const spots = await fetchSpots(sc.c, sc.r);
    cfg.spots = spots.slice();
    cfg.spotsCenter = sc.c;
    cfg.spotsKey = sc.key;
    // 混雑で観光地を外した軽い問い合わせになった時は、あとで（30分後）取り直す
    cfg.spotsVer = spots.full ? SPOTS_VER : 1;
    cfg.spotsTried = spots.full ? null : Date.now();
    save();
    if (!near && !quiet) toast(`需要スポットを ${cfg.spots.length} 件取得しました${spots.full ? '' : '（地図データのサーバーが混雑しているため、観光地はあとで取得します）'}`);
  } catch (e) {
    cfg.spotsTried = Date.now();
    save();
    // 前に取った地点があれば、それを使い続ける（取り直しの失敗は、運転のじゃまにならないよう知らせない）
    if (!near && !quiet) toast(e.message + (cfg.spots.length ? '。前に取得した地点を使います' : '。地図の長押しで地点を追加できます'), 6000);
  }
}

async function refreshDemand() {
  // 効き目を確かめる実験：営業日が変わったら（朝5時）、その日の割り当て（使う日・使わない日）に切り替える
  const ek = cfg.experiment ? `${cfg.experiment.seed}|${expDay(Date.now())}` : '';
  if (refreshDemand.exp !== undefined && refreshDemand.exp !== ek) { syncDemand(); nav.s = { ...nav.s, ...settingsForNav() }; }
  refreshDemand.exp = ek;
  // イベント情報は裏で取り込む（天気・需要の更新を待たせない）
  loadEventFeed().then((got) => { if (got) { syncDemand(); demand.update(demandTime()); refreshHeat(); } }).catch(() => {});
  const c = lastFix ? lastFix.point : cfg.lastCenter;
  if (c && (!refreshDemand.wAt || Date.now() - refreshDemand.wAt > 10 * 60e3)) {
    refreshDemand.wAt = Date.now();
    try { const w = await fetchWeatherInfo(c); demand.weather = w.weather; demand.temp = w.temp; } catch { /* 前回値を維持 */ }
  }
  if (!refreshDemand.rAt || Date.now() - refreshDemand.rAt > 5 * 60e3) {
    refreshDemand.rAt = Date.now();
    await loadRail();
  }
  syncDemand();
  if ($('set-weather-info')) $('set-weather-info').textContent = weatherInfoText();
  demand.update(demandTime());
  refreshHeat();
}

function refreshHeat() {
  const src = map.getSource && map.getSource('heat');
  if (src) src.setData(demand.heatmapGeoJSON());
  // 手上げの需要も計算し直し、ルート上の色を描き直す
  hailDemand.update(demandTime(), 1);
  hailGen++;
  drawHail();
  drawStops();
}

async function start(sim) {
  simulate = sim;
  // iOS は操作直後でないと読み上げできないため、ここで一度鳴らす
  speak(sim ? 'シミュレーションを開始します' : '現在地を確認しています', true);
  $('start').classList.add('hidden');
  ['banner', 'sheet'].forEach((id) => $(id).classList.remove('hidden'));
  running = true;
  riding = false;
  setFollow(true);
  nav.reset();
  nav.s = { ...nav.s, ...settingsForNav() };
  router = makeRouter();
  requestWakeLock();

  const center = sim ? (cfg.lastCenter || map.getCenter().toArray()) : await firstPosition();
  cfg.lastCenter = center;
  syncDemand(); drawRail();
  demand.update(demandTime(), 1);
  nav.serviceCenter = center;
  aroundGPS.focus = { p: center, h: null };
  localRouter.focus(center, null); // 道路網：今いる所のまわりのタイルを先に読む
  // 位置の追跡はすぐ始め、需要スポット・天気の取得は裏で行う
  if (sim) startSim(); else startGPS();
  render();
  demandTimer = setInterval(refreshDemand, 60e3);
  loopTimer = setInterval(() => { save(); }, 30e3);
  if (cfg.demandSource === 'csv') {
    if (!demand.csvRides.length) toast('タクシーアナライザのCSVが読み込まれていません。設定から読み込んでください', 6000);
    refreshDemand();
  }
  // 街の地点（駅・ホテルなど）：任意で設定では需要そのもの、アナライザのCSVでは乗車の需要に混ぜる
  ensureSpots(center).then(() => { syncDemand(); demand.update(demandTime(), 1); return refreshDemand(); });
}

function firstPosition() {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(cfg.lastCenter || DEFAULT_CENTER);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve([p.coords.longitude, p.coords.latitude]),
      () => { toast('現在地を取得できません。位置情報の許可を確認してください', 6000); resolve(cfg.lastCenter || DEFAULT_CENTER); },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });
}

function stop() {
  running = false;
  if (simulate && cfg.simRail && cfg.simRail !== 'real') { syncDemand(); drawRail(); }
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  clearInterval(simTimer); clearInterval(demandTimer); clearInterval(loopTimer);
  if (nav._origApply) { nav.apply = nav._origApply; delete nav._origApply; }
  watchId = simTimer = demandTimer = loopTimer = null;
  try { wakeLock && wakeLock.release(); } catch { /* noop */ }
  if (isNative()) nativeCall('NaviDevice', 'keepAwake', { on: false }).catch(() => {});
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  nav.reset();
  drawRoute();
  removePuck(); drawTourMarkers([]); drawRoute.sig = null;
  ['banner', 'sheet', 'recenter'].forEach((id) => $(id).classList.add('hidden'));
  $('start').classList.remove('hidden');
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0 } });
  save();
  renderStart();
}

// 休止・再開（お客様を乗せている間は案内を止める。乗車の記録はタクシーアナライザで行い、ここでは何も記録しない）
function toggleRide() {
  if (!running) return;
  if (!riding) {
    riding = true;
    if (nav.target) demand.markVisited(nav.target.key);
    if (lastFix && !simulate) { demand.today.pickup(Date.now(), cellKey(lastFix.point)); save(); } // 休止＝お客様を乗せた（今日の営業から学ぶ）
    nav.pause(); // 計算中のルートが後から届いても使わない
    drawRoute();
    speak('案内を休止します');
  } else {
    riding = false;
    nav.reset();
    nav.s = { ...nav.s, ...settingsForNav() };
    nav.serviceCenter = lastFix ? lastFix.point : null;
    speak('巡回を再開します');
    if (lastFix) nav.update({ ...lastFix, t: Date.now() });
  }
  render();
}

// ===== 描画 =====
function setFollow(on) {
  follow = on;
  // 追いかけを再開する時は、前回のカメラの位置を忘れる（地図を指で動かした後、止まっていても必ず現在地に戻すため。
  // 電池の節約で「4m以上動いた時だけ地図を動かす」ので、忘れないと止まっている間は戻らなかった）
  if (on) render.cam = null;
  $('recenter').classList.toggle('hidden', on || !running);
}

function drawRoute() {
  const src = map.getSource && map.getSource('route');
  if (!src) return;
  if (!nav.route) { if (drawRoute.key !== 'none') { src.setData(empty); drawTourMarkers([]); drawRoute.sig = null; drawRoute.key = 'none'; drawTurnArrow(); } return; }
  // 電池の節約：ルート・通るポイントが同じで、進んだ距離が4m未満なら描き直さない
  if (!drawRoute.ids) drawRoute.ids = new WeakMap();
  if (!drawRoute.ids.has(nav.route)) drawRoute.ids.set(nav.route, (drawRoute.n = (drawRoute.n || 0) + 1));
  // 線は現在地の印の位置から描く（印が線に沿って動いている間は、その位置）。印の後ろに通り過ぎた線を残さない
  const startAt = puckAnim.route === nav.route && puckAnim.along != null ? Math.min(puckAnim.along, nav.along) : nav.along;
  // 電池の節約：描き直しは4m進むごと（印の下に隠れる長さ）
  const key = `${drawRoute.ids.get(nav.route)}|${Math.floor(startAt / 4)}|${nav.tour.filter((x) => !x.passed).map((x) => x.area.key + '@' + Math.round(x.at)).join(',')}`;
  drawTurnArrow();
  if (key === drawRoute.key) return;
  drawRoute.key = key;
  // 区間ごとに分ける：今いる所 → 次のポイント（leg=0）、その先は次のポイントごとに leg=1,2,…
  const cuts = nav.tour.filter((x) => !x.passed && x.at > nav.along + 5).map((x) => x.at).sort((a, b) => a - b);
  const edges = [Math.max(0, startAt), ...cuts.filter((a) => a < nav.route.length - 5), nav.route.length];
  const features = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const c = sliceRoute(nav.route, edges[i], edges[i + 1]);
    if (c.length >= 2) features.push({ type: 'Feature', properties: { leg: i }, geometry: { type: 'LineString', coordinates: c } });
  }
  // 遠い区間を先に（下に）描く
  src.setData({ type: 'FeatureCollection', features: features.reverse() });
  const upcoming = nav.tourRemaining();
  const sig = upcoming.map((a) => a.key).join('|');
  if (sig !== drawRoute.sig) { drawRoute.sig = sig; drawTourMarkers(upcoming); }
  drawHail();
}

// 手上げを出すのは今の区間（今いる所 → 次のポイント）だけ。次のポイントより先のルートには出さない
function hailEnd() {
  const x = nav.tour.filter((y) => !y.passed && y.at != null && y.at > nav.along + 5).sort((p, q) => p.at - q.at)[0];
  return x ? Math.min(x.at, nav.route.length) : nav.route.length;
}
// 下の表示の「手上げ」：この先で一番近い、手上げの多い道（3km以内・今の区間の中）
function hailText() {
  if (cfg.hailOn === false || !nav.route || !drawHail.cache) return '';
  const a = nav.along, end = hailEnd();
  const segs = drawHail.cache.segs;
  const i = segs.findIndex((x) => x.to > a + 10 && x.from - a < 3000 && x.from < end);
  if (i < 0) return '';
  // 続いている区間（多め・とても多い）は1つにまとめる
  const g = { from: segs[i].from, to: segs[i].to };
  for (let k = i + 1; k < segs.length && segs[k].from <= g.to + 1; k++) g.to = segs[k].to;
  g.to = Math.min(g.to, end);
  if (g.from <= a) return `✋ 手上げの多い道 あと${fmtDist(g.to - a)}`;
  return `✋ 手上げの多い道まで ${fmtDist(g.from - a)}`;
}
// ルート上の手上げの需要（橙の帯と手のマーク）。ルートが変わった時・需要を計算し直した時に区間を求め、進むたびに通り過ぎた所を消す
function drawHail() {
  const src = map.getSource && map.getSource('hailroute');
  if (!src) return;
  if (!nav.route || riding || cfg.hailOn === false) { if (drawHail.key !== 'none') { src.setData(empty); drawHail.key = 'none'; } return; }
  const rid = drawRoute.ids && drawRoute.ids.get(nav.route);
  if (!drawHail.cache || drawHail.cache.rid !== rid || drawHail.cache.gen !== hailGen) {
    // その地点のまわりに、今の時刻に近い流しの乗車が2件分以上ある所だけ（4件分以上は濃く）
    drawHail.cache = { rid, gen: hailGen, ...routeHailSegments(nav.route, (p) => hailDemand.hotRatioAt(p), 0, 25, hailDemand.hotLevel2()) };
  }
  const startAt = puckAnim.route === nav.route && puckAnim.along != null ? Math.min(puckAnim.along, nav.along) : nav.along;
  const endAt = hailEnd();
  const key = `${rid}|${hailGen}|${Math.floor(startAt / 20)}|${Math.round(endAt)}`; // 電池の節約：20m進むごと
  if (key === drawHail.key) return;
  drawHail.key = key;
  const { segs, peaks } = drawHail.cache;
  const features = [];
  for (const g of segs) {
    if (g.to <= startAt || g.from >= endAt) continue;
    const c = sliceRoute(nav.route, Math.max(g.from, startAt), Math.min(g.to, endAt));
    if (c.length >= 2) features.push({ type: 'Feature', properties: { level: g.level }, geometry: { type: 'LineString', coordinates: c } });
  }
  for (const pk of peaks.filter((x) => x.at > startAt + 30 && x.at < endAt).slice(0, 3)) {
    features.push({ type: 'Feature', properties: { level: pk.ratio >= 2 ? 2 : 1 }, geometry: { type: 'Point', coordinates: pk.point } });
  }
  src.setData({ type: 'FeatureCollection', features });
}

// 次の右左折（600m以内）に、手前40mから曲がった先30mまでの白い矢印を出す
function drawTurnArrow() {
  const src = map.getSource && map.getSource('turn');
  if (!src) return;
  const next = nav.route && nav.nextActions()[0];
  // 電池の節約：矢印が変わらない時（遠い・10m未満しか進んでいない）は描き直さない
  const key = !next || next.at - nav.along > 600 ? 'none' : `${next.at}|${Math.floor(nav.along / 10)}`;
  if (key === drawTurnArrow.key) return;
  drawTurnArrow.key = key;
  if (key === 'none') { src.setData(empty); return; }
  const from = Math.max(nav.along, next.at - 40), to = Math.min(nav.route.length, next.at + 30);
  const line = sliceRoute(nav.route, from, to);
  const tip = pointAt(nav.route, to);
  src.setData({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } },
    { type: 'Feature', properties: { rot: tip.bearing }, geometry: { type: 'Point', coordinates: tip.point } },
  ] });
}

// 自車を置く高さ：案内の表示（上）と下の表示エリアの間に見えている地図の、下から約2割の所（前の道を広く見せ、
// 自車が下の表示エリアや地図の出典に隠れないように）。画面の向き・表示エリアをたたんだ時も実際の高さで
function navPadding() {
  const h = window.innerHeight, w = window.innerWidth;
  const b = $('banner'), sh = $('sheet');
  const landscape = w > h && w >= 640 && h <= 520; // css/app.css の横向きの配置と同じ条件
  const top = b && !b.classList.contains('hidden') && !landscape ? b.getBoundingClientRect().bottom : 0;
  const bottom = sh && !sh.classList.contains('hidden') && !landscape ? sh.getBoundingClientRect().top : h;
  const t = Math.max(top + 40, bottom - Math.max(64, (bottom - top) * 0.22));
  const v = t >= h / 2 ? { top: 2 * t - h, bottom: 0 } : { top: 0, bottom: h - 2 * t };
  // 横向き：表示を左に寄せているので、自車は右側の地図の真ん中
  if (landscape) { const lw = Math.min(400, w * 0.42); v.left = lw; v.right = 0; } else { v.left = 0; v.right = 0; }
  return v;
}
// 下の表示エリアの高さ（地図の出典・「現在地に戻る」をその上に置く）
if (typeof ResizeObserver === 'function') new ResizeObserver(() => { const sh = $('sheet'); document.documentElement.style.setProperty('--sheet-h', `${sh.classList.contains('hidden') ? 0 : sh.offsetHeight}px`); }).observe($('sheet'));

function render() {
  if (!running) return;
  if (document.visibilityState === 'hidden') return; // 見えていない間は描かない（案内・音声は続ける）
  const fix = lastFix;
  // 休止中はルートに合わせず GPS の位置
  const dp = fix && (riding ? { point: fix.point, bearing: nav.heading ?? 0, route: null } : nav.displayPos() || { point: fix.point, bearing: nav.heading ?? 0, route: null });
  if (dp) {
    const hd = dp.bearing;
    const dur = cfg.eco ? 300 : 600;
    movePuck(dp, dur);
    if (follow && document.visibilityState !== 'hidden') {
      const kmh = (nav.speed || 0) * 3.6;
      const zoom = kmh > 50 ? 15.6 : kmh > 25 ? 16.3 : 17;
      // 電池の節約：止まっている・ほとんど動いていない時は地図を動かさない（描き直しを止める）。
      // アニメーションは次の位置が来る前に終わる長さにして、その間は地図を休ませる
      const c = render.cam;
      const pitch = cfg.eco ? 0 : 55;
      const pad = navPadding(), ps = `${Math.round(pad.top)},${Math.round(pad.bottom)}`;
      const moved = !c || haversine(c.p, dp.point) > 4 || Math.abs(((hd - c.b + 540) % 360) - 180) > 4 || c.z !== zoom || c.pitch !== pitch || c.ps !== ps;
      if (moved) {
        render.cam = { p: dp.point, b: hd, z: zoom, pitch, ps };
        map.easeTo({
          center: dp.point, bearing: hd, pitch, zoom, padding: pad,
          duration: render.jump ? 0 : dur, easing: (t) => t,
        });
        render.jump = false;
      }
    }
  }
  drawRoute();

  const v = nav.view();
  if (riding) {
    $('b-icon').innerHTML = arrowSVG('straight');
    $('b-dist').textContent = '休止中';
    $('b-street').textContent = '「再開」を押すと、今いる所から巡回を再開します';
    $('b-then').classList.add('hidden');
    $('s-mode').textContent = '休止中'; $('s-mode').classList.add('riding'); $('s-mode').classList.remove('waiting');
    $('banner').querySelector('.banner-main').classList.remove('near');
    $('s-target').textContent = '';
    $('s-meta').textContent = '案内を止めています（乗車の記録はタクシーアナライザで）';
    $('s-level').textContent = '';
    $('btn-ride-label').textContent = '再開';
    $('btn-ride').classList.add('riding');
    return;
  }
  const waiting = !!(nav.target && nav.target.wait);
  $('s-mode').textContent = waiting ? '配車待ち' : '巡回中'; $('s-mode').classList.remove('riding'); $('s-mode').classList.toggle('waiting', waiting);
  $('btn-ride-label').textContent = '休止';
  $('btn-ride').classList.remove('riding');
  if (!v) {
    $('b-icon').innerHTML = arrowSVG('straight');
    $('b-dist').textContent = nav.planning ? 'ルートを計算中' : '現在地を確認中';
    $('b-street').textContent = '';
    $('s-target').textContent = '需要エリアを計算中…';
    $('s-meta').textContent = '';
    $('s-level').textContent = '';
    return;
  }
  // ルートを外れている間は、元のルートの右左折は出さない（今いる所から計算し直す）
  if (!nav.onRoute) {
    $('b-icon').innerHTML = arrowSVG('straight');
    $('b-dist').textContent = 'ルートを外れました';
    $('b-street').textContent = '今いる所から新しいルートを計算します';
    $('b-then').classList.add('hidden');
    return;
  }
  // 曲がる所が近い（150m以内）時は、案内の表示を明るくして目に入りやすく
  $('banner').querySelector('.banner-main').classList.toggle('near', !!(v.next && v.next.action !== false && v.nextDist < 150));
  if (v.next) {
    $('b-icon').innerHTML = arrowSVG(v.next.kind);
    setBannerDist(v.nextDist);
    $('b-street').textContent = v.next.street ? `${v.next.ja}・${v.next.street}` : v.next.ja;
  } else {
    $('b-icon').innerHTML = arrowSVG('straight');
    setBannerDist(v.nextDist);
    $('b-street').textContent = '道なりに進む';
  }
  if (v.then) { $('b-then').classList.remove('hidden'); $('b-then-icon').innerHTML = arrowSVG(v.then.kind); }
  else $('b-then').classList.add('hidden');
  // ゴールは無いので、残り距離・到着時刻は出さず「次に通るポイント」を出す
  $('s-target').textContent = v.tour && v.tour.length ? `次：${tourText(v.tour.slice(0, 2))}${v.tour.length > 2 ? ` ほか${v.tour.length - 2}` : ''}` : '次のポイントを計算中…';
  const ht = hailText();
  // 1行に1つのこと（運転中にひと目で）：手上げの多い道が近ければそれだけ、無ければ次のポイントまでと天気
  const wj = weatherJa();
  $('s-meta').textContent = ht || [v.nextPointDist != null ? `次のポイントまで ${fmtDist(v.nextPointDist)}` : '', wj].filter(Boolean).join(' ・ ');
  $('s-meta').classList.toggle('hail', !!ht);
  const lv = demand.level(v.target && demand.areas.get(v.target.key));
  $('s-level').textContent = '需要 ' + '●'.repeat(lv) + '○'.repeat(5 - lv);
}
const weatherJa = () => ({ clear: '晴れ', rain: '雨', heavy: '大雨' }[demand.weather] || '') + (demand.temp != null && (demand.temp >= 31 || demand.temp <= 4) ? `・体感${Math.round(demand.temp)}℃` : '') + (demand.railDisruption ? '・鉄道遅延' : '') + affected(railNow()).map((l) => `・${l.name}${l.level >= 2 ? '見合わせ' : '遅延'}${l.stations.length}駅`).join('');
// 設定画面：今の天気（Open-Meteo から10分ごとに自動で読む）
function weatherInfoText() {
  const w = weatherJa().replace(/・[^・]*(遅延|見合わせ)\d+駅/g, '');
  return w ? `今の天気：${w}（10分ごとに自動で読みます）` : '天気をまだ読み込んでいません（10分ごとに自動で読みます）。';
}
// 設定画面：今の運行情報（乱れている路線・区間・影響の出ている駅の数と駅名）
function railInfoText() {
  if (!railNow() || !railNow().checked) return '運行情報をまだ読み込んでいません。';
  const at = new Date(railNow().checked), hm = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const bad = Object.entries(railNow().src || {}).filter(([, v]) => v !== 'ok').map(([k]) => ({ jr: 'JR西日本', sanyo: '山陽電車', hankyu: '阪急', hanshin: '阪神', shintetsu: '神戸電鉄', knt: '神戸新交通' }[k] || k));
  const err = bad.length ? `（${bad.join('・')}は読み取れませんでした）` : '';
  const a = affected(railNow());
  if (Date.now() - at > RAIL.MAX_AGE_MIN * 60e3) return `${hm}の情報で古いため使っていません（集めるのが遅れています）。${err}`;
  if (!a.length) return bad.length === Object.keys(railNow().src || {}).length ? `${hm}：運行情報を読み取れませんでした。` : `${hm}現在、JR・山陽・阪急・阪神・神戸電鉄・ポートライナー・六甲ライナーに乱れはありません。${err}`;
  const use = cfg.csvKinds && cfg.csvKinds.stand ? 'これらの駅のまわりの需要を上げています（遅延は1.5倍、運転見合わせ・運休は2.2倍）。' : '地図の駅を色付けしています（需要エリアには入れていません。「使う乗車の種類」で乗り場を含めると入れます）。';
  return `${hm}現在：` + a.map((l) => `${l.name} ${l.status}${l.cause ? `（${l.cause}）` : ''}：${l.section ? `${l.section}、` : ''}${l.stations.length}駅（${l.stations.join('・')}）`).join(' ／ ') + `。${use}${err}`;
}
// 駅の警告の印（白い縁の黄色い丸に「！」）の画像
function railWarnIcon() {
  const c = document.createElement('canvas'); c.width = 52; c.height = 52;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(26, 26, 23, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
  g.beginPath(); g.arc(26, 26, 18.5, 0, Math.PI * 2); g.fillStyle = '#fbbc04'; g.fill();
  g.fillStyle = '#202124'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', 26, 27);
  return g.getImageData(0, 0, 52, 52);
}
// 駅の印を押した時の詳細（その駅を通る乱れている路線ごと）
function railStationText(name) {
  const a = affected(railNow()).filter((l) => l.stations.includes(name));
  if (!a.length) return `${name}駅：乱れは解消しました`;
  const at = new Date(railNow().checked), hm = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const use = cfg.csvKinds && cfg.csvKinds.stand ? `需要を${a.some((l) => l.level >= 2) ? '2.2' : '1.5'}倍にしています` : '需要エリアには入れていません';
  return `${name}駅（${hm}現在）\n` + a.map((l) => `${l.name} ${l.status}${l.cause ? `・${l.cause}` : ''}${l.section ? `（${l.section}）` : ''}`).join('\n') + `\n${use}`;
}
// 地図：乱れている駅の建物そのものを塗る（地図データの建物のうち、駅の位置を含む・駅の位置から60m以内の建物）
// 地図データの建物には種類（駅か）が無いので、駅の位置で選ぶ。見ている範囲の地図データが読み込まれるたびに選び直す
function railBuildings() {
  const src = map && map.getSource && map.getSource('railbld');
  if (!src) return;
  const pts = drawRail.pts || [];
  if (!pts.length) { if (railBuildings.n) { src.setData(empty); railBuildings.n = 0; } return; }
  let bl = [];
  try { bl = map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' }); } catch { return; }
  const R = 60, out = [], seen = new Set();
  const near = (ring, c, kx) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (Math.hypot((xi - c[0]) * kx, (yi - c[1]) * 110540) < R) return true;
      if ((yi > c[1]) !== (yj > c[1]) && c[0] < ((xj - xi) * (c[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  for (const p of pts) {
    const c = p.geometry.coordinates, kx = 111320 * Math.cos((c[1] * Math.PI) / 180), dx = (R * 3) / kx, dy = (R * 3) / 110540;
    for (const b of bl) {
      const g = b.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        const ring = poly[0];
        if (!ring || !ring.some(([x, y]) => Math.abs(x - c[0]) < dx && Math.abs(y - c[1]) < dy) || !near(ring, c, kx)) continue;
        const k = `${ring[0][0].toFixed(6)},${ring[0][1].toFixed(6)},${ring.length}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ type: 'Feature', properties: { lv: p.properties.lv }, geometry: { type: 'Polygon', coordinates: poly } });
      }
    }
  }
  src.setData({ type: 'FeatureCollection', features: out });
  railBuildings.n = out.length;
}
// 地図：乱れている区間の駅に色の丸（遅延：橙、運転見合わせ・運休：赤）と「遅延」「運休」の文字
function drawRail() {
  const src = map && map.getSource && map.getSource('railst');
  if (!src) return;
  const lv = new Map();
  for (const l of affected(railNow())) for (const st of l.stations) lv.set(st, Math.max(lv.get(st) || 0, l.level >= 2 ? 2 : 1));
  const seen = new Set(), features = [];
  for (const sp of cfg.spots || []) {
    if (sp.cat !== 'station') continue;
    const nm = String(sp.name || '').replace(/駅$/, ''), v = lv.get(nm);
    if (!v || seen.has(nm)) continue;
    seen.add(nm);
    features.push({ type: 'Feature', properties: { lv: v, name: nm, label: `${nm} ${v >= 2 ? '運休' : '遅延'}` }, geometry: { type: 'Point', coordinates: [sp.lng, sp.lat] } });
  }
  src.setData({ type: 'FeatureCollection', features });
  drawRail.pts = features;
  railBuildings();
  // 地図の駅そのもの（駅の名前）も色を変える：遅延は橙、運転見合わせ・運休は赤
  // 昼・夜の色を塗った後の色を元の色にする（applyTheme の後で呼び直す）
  if (mapThemed !== null && map.getLayer('poi_transit')) {
    if (drawRail.base === undefined) drawRail.base = { c: map.getPaintProperty('poi_transit', 'text-color'), h: map.getPaintProperty('poi_transit', 'text-halo-color') };
    const nm = ['coalesce', ['get', 'name:ja'], ['get', 'name']], d = [...lv].filter(([, v]) => v === 1).map(([k]) => k), x = [...lv].filter(([, v]) => v >= 2).map(([k]) => k);
    const pick = (red, orange, base) => (d.length || x.length ? ['case', ...(x.length ? [['in', nm, ['literal', x]], red] : []), ...(d.length ? [['in', nm, ['literal', d]], orange] : []), base || '#666'] : base);
    map.setPaintProperty('poi_transit', 'text-color', pick('#d93025', '#e37400', drawRail.base.c));
    map.setPaintProperty('poi_transit', 'text-halo-color', pick('#ffffff', '#ffffff', drawRail.base.h));
  }
}

// 開始画面：今日の実験の割り当て
function expStartLine() {
  const e = cfg.experiment, arm = armFor(e, new Date());
  return arm ? `<br>実験中：今日は「${EXP_FEATURES[e.feature]}」を${arm === 'on' ? '使う' : '使わない'}日` : '';
}
function renderStart() {
  if (cfg.demandSource === 'csv') {
    const n = cfg.csvRides.filter(rideFilter(cfg.csvKinds)).length;
    $('spot-info').innerHTML = cfg.csvRides.length
      ? `需要エリア：タクシーアナライザのCSV<br>乗車実績 ${n} 件（${kindsLabel(cfg.csvKinds)}）${eventInfo()}`
      : '需要エリア：タクシーアナライザのCSV<br>設定からCSVを読み込んでください';
    $('spot-info').innerHTML += expStartLine();
    return;
  }
  const n = cfg.spots.length;
  const cats = {};
  for (const s of cfg.spots) cats[s.cat] = (cats[s.cat] || 0) + 1;
  const detail = Object.entries(cats).map(([k, c]) => `${CAT_JA[k]} ${c}`).join('・');
  const custom = cfg.events.filter((e) => e.kind === 'custom').length;
  $('spot-info').innerHTML = (n || custom
    ? `需要エリア：任意で設定<br>需要スポット ${n} 件${detail ? `（${detail}）` : ''}${custom ? `・登録地点 ${custom} 件` : ''}`
    : '需要エリア：任意で設定<br>開始すると現在地の周辺から駅・ホテル・病院・繁華街などを自動で取得します') + eventInfo();
}
// 開始画面：今日のイベントで、イベントの前に会場へ向かうお客様を見込む会場
function eventInfo() {
  if (!cfg.eventsOn) return '';
  const n = venueRides().length;
  if (!n) return '';
  const evs = todaysVenueEvents();
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const list = evs.slice(0, 3).map((e) => `${esc(VENUES[venueKey(e.venue)].name)} ${e.start ? `${e.start}開演` : ''}`).join('・');
  return `<br>イベント会場まで乗せた乗車 ${n} 件（乗り場を除く）${evs.length ? `<br>今日のイベント：${list}${evs.length > 3 ? ` ほか${evs.length - 3}` : ''} → 開演前は、会場まで乗せた乗車が多い場所を需要に` : ''}`;
}

// ===== 地図の長押しで地点追加 =====
let pressTimer = null, pressPoint = null, pendingLngLat = null;
map.getCanvasContainer().addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) return;
  const t = e.touches[0];
  pressPoint = [t.clientX, t.clientY];
  pressTimer = setTimeout(() => openAddPoint(pressPoint), 650);
}, { passive: true });
map.getCanvasContainer().addEventListener('touchmove', (e) => {
  if (!pressPoint) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - pressPoint[0], t.clientY - pressPoint[1]) > 10) clearTimeout(pressTimer);
}, { passive: true });
map.getCanvasContainer().addEventListener('touchend', () => clearTimeout(pressTimer));
map.on('contextmenu', (e) => openAddPoint([e.point.x, e.point.y], e.lngLat));
function openAddPoint(px, lngLat) {
  pendingLngLat = lngLat || map.unproject(px);
  $('ap-name').value = '';
  $('addpoint').classList.remove('hidden');
}
$('ap-save').onclick = () => {
  const name = $('ap-name').value.trim() || '登録地点';
  cfg.events.push({ id: 'u' + Date.now(), name, lng: pendingLngLat.lng, lat: pendingLngLat.lat, kind: 'custom' });
  save();
  $('addpoint').classList.add('hidden');
  toast(`「${name}」を需要地点に追加しました${cfg.demandSource === 'csv' ? '（「任意で設定」のときに使われます）' : ''}`);
  syncDemand(); demand.update(demandTime()); refreshHeat(); renderEvents();
};

// ===== 設定画面 =====
function openSettings() {
  $('set-spots').textContent = `取得済み ${cfg.spots.length} 件`;
  document.querySelectorAll('input[name=set-source]').forEach((r) => (r.checked = r.value === cfg.demandSource));
  document.querySelectorAll('input[name=set-kind]').forEach((c) => (c.checked = !!cfg.csvKinds[c.value]));
  showSourcePanels();
  $('set-radius').value = cfg.radiusKm;
  $('set-home').value = cfg.homeArea || '';
  document.querySelectorAll('input[name=set-home-mode]').forEach((r) => (r.checked = r.value === (cfg.homeMode || 'off')));
  homeInfo();
  $('set-weather-info').textContent = weatherInfoText();
  $('set-rail-info').textContent = railInfoText();
  $('set-voice').checked = cfg.voice;
  $('set-commit').value = cfg.commitSec;
  $('set-replan').value = cfg.replanMin;
  $('set-gain').value = cfg.switchGain;
  $('set-tour').value = cfg.tourMax;
  $('set-revisit').value = cfg.revisitMin;
  $('set-eco').checked = !!cfg.eco;
  document.querySelectorAll('input[name=set-theme]').forEach((r) => (r.checked = r.value === (cfg.theme || 'auto')));
  $('set-theme-info').textContent = themeInfo();
  document.querySelectorAll('input[name=set-pick]').forEach((r) => (r.checked = r.value === (cfg.pickMode === 'nearest' ? 'nearest' : 'demand')));
  $('set-events').checked = !!cfg.eventsOn;
  $('set-wait').checked = cfg.waitMode !== false;
  $('set-wait-info').textContent = waitSettingText();
  $('set-calibon').checked = cfg.calibOn !== false;
  $('set-dropvalue').checked = cfg.dropValue !== false;
  $('set-dropvalue-info').textContent = dropValueText();
  $('set-exp').value = (cfg.experiment && cfg.experiment.feature) || '';
  $('set-exp-info').textContent = expSettingText();
  resetInfo();
  $('set-event-info').textContent = eventSettingText();
  routeEngineInfo();
  $('set-sim').value = cfg.simSpeed;
  $('set-simrail').value = cfg.simRail || 'real';
  renderEvents();
  $('settings').classList.remove('hidden');
}
// 設定画面のボタンに件数を出す（一覧そのものは「登録地点」の画面）
function renderEvents() {
  $('btn-places').textContent = `登録地点の一覧を開く（${cfg.events.length}件）`;
  if (!$('places').classList.contains('hidden')) renderPlaces();
}

// ===== 施設名・住所から位置を調べる（CSVの読み込み用） =====
// list: [{ q: [候補…] }]。住所（市区町村を含む）を先に調べ、その中心の近くに絞って施設名だけのものを調べる
const looksAddr = (q) => /[都道府県市区町村]/.test(q);
async function resolveMany(list, label) {
  const first = list.filter((x) => x.q.some(looksAddr)), rest = list.filter((x) => !x.q.some(looksAddr));
  let done = 0;
  const step = async (x, near) => {
    toast(`${label}… ${++done}/${list.length}`, 60000);
    const hit = await geocodeAny(x.q, cfg.geoCache, { near, maxKm: 60, wait: 250 });
    if (hit) { x.lat = hit.lat; x.lng = hit.lng; }
  };
  for (const x of first) await step(x, null);
  const near = centerOf(first.concat(cfg.events)) || (cfg.lastCenter && cfg.lastCenter !== DEFAULT_CENTER ? cfg.lastCenter : null);
  for (const x of rest) await step(x, near);
  save();
  return list.filter((x) => x.lat == null);
}

// ===== 登録地点の一覧（住所から追加・編集・削除、CSV） =====
let plEditId = null;    // 編集中の地点のID（新規は null）
let plFound = null;     // 住所から見つかった位置 {lat,lng,title,addr}
const toLocalInput = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
function placesChanged() {
  save(); syncDemand(); demand.update(demandTime()); refreshHeat(); renderStart(); renderEvents(); renderPlaces();
}
function openPlaces() {
  closePlaceForm();
  renderPlaces();
  $('places').classList.remove('hidden');
}
function renderPlaces() {
  const box = $('pl-list');
  $('pl-count').textContent = `${cfg.events.length}件`;
  box.innerHTML = '';
  if (!cfg.events.length) {
    box.innerHTML = '<div class="pl-empty">まだ登録がありません。「住所から追加」かCSVの読み込みで登録できます。</div>';
    return;
  }
  // 乗車の多い順
  const list = cfg.events.slice().sort((a, b) => (b.rides || 0) - (a.rides || 0));
  for (const ev of list) {
    const past = false;
    const item = document.createElement('div');
    item.className = 'pl-item' + (past ? ' past' : '');
    const badge = `<span class="pl-badge">${ev.rides ? `乗車 ${ev.rides}回` : '登録地点'}</span>`;
    item.innerHTML = `<div class="pl-top"><span class="pl-name"></span>${badge}</div><div class="pl-addr"></div>${profText(ev.prof) ? '<div class="pl-prof"></div>' : ''}
      <div class="pl-btns">${running ? '<button data-a="map">地図</button>' : ''}<button data-a="edit">編集</button><button data-a="del" class="del">削除</button></div>`;
    item.querySelector('.pl-name').textContent = ev.name;
    item.querySelector('.pl-addr').textContent = ev.addr || '地図の長押しで追加（住所なし）';
    if (item.querySelector('.pl-prof')) item.querySelector('.pl-prof').textContent = '🕒 ' + profText(ev.prof);
    if (running) item.querySelector('[data-a=map]').onclick = () => {
      $('places').classList.add('hidden'); $('settings').classList.add('hidden');
      if (running) setFollow(false);
      map.easeTo({ center: [ev.lng, ev.lat], zoom: 16, duration: 600 });
      toast(`「${ev.name}」の位置です`);
    };
    item.querySelector('[data-a=edit]').onclick = () => openPlaceForm(ev);
    item.querySelector('[data-a=del]').onclick = () => {
      if (!confirm(`「${ev.name}」を削除しますか？`)) return;
      cfg.events = cfg.events.filter((x) => x.id !== ev.id);
      if (plEditId === ev.id) closePlaceForm();
      placesChanged();
      toast(`「${ev.name}」を削除しました`);
    };
    box.appendChild(item);
  }
}
function openPlaceForm(ev) {
  plEditId = ev ? ev.id : null;
  plFound = ev && ev.lat != null ? { lat: ev.lat, lng: ev.lng, title: null, addr: ev.addr || '' } : null;
  $('pl-form-title').textContent = ev ? '登録地点を編集' : '住所から追加';
  $('pl-name').value = ev ? ev.name : '';
  $('pl-addr').value = ev ? ev.addr || '' : '';
  // 自分で指定した時間帯・曜日を表示（ひと続きの時間帯だけ。営業ログ由来は「指定なし」のまま）
  const mp = ev && ev.prof && ev.prof.src === 'manual' ? ev.prof : null;
  let h1 = '', h2 = '24';
  if (mp && !mp.h.every(Boolean)) {
    const start = mp.h.findIndex((v, i) => v && !mp.h[(i + 23) % 24]);
    if (start >= 0) { let e = start; while (mp.h[e % 24] && e < start + 24) e++; h1 = String(start); h2 = String(e % 24 || 24); }
  }
  $('pl-h1').value = h1; $('pl-h2').value = h2;
  document.querySelectorAll('#pl-days input').forEach((c) => (c.checked = mp ? !!mp.d[+c.value] : true));
  $('pl-time-hint').dataset.log = ev && ev.prof && ev.prof.src === 'log' ? '1' : '';
  $('pl-found').classList.add('hidden');
  $('pl-form').classList.remove('hidden');
  $('pl-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  (ev ? $('pl-name') : $('pl-addr')).focus();
}
function closePlaceForm() { plEditId = null; plFound = null; $('pl-form').classList.add('hidden'); }
// フォームの時間帯・曜日 → プロファイル（どちらも指定なしなら null）
function formProf() {
  const h1 = $('pl-h1').value;
  let hours = null;
  if (h1 !== '') {
    hours = Array(24).fill(0);
    const a = +h1, end = +$('pl-h2').value % 24;
    if (a === end) hours.fill(1); else for (let h = a; h !== end; h = (h + 1) % 24) hours[h] = 1;
  }
  const days = Array(7).fill(0);
  document.querySelectorAll('#pl-days input').forEach((c) => { if (c.checked) days[+c.value] = 1; });
  return manualProf(hours, days.every(Boolean) ? null : days);
}
$('pl-addr').addEventListener('input', () => $('pl-found').classList.add('hidden'));
$('pl-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const addr = $('pl-addr').value.trim();
  const old = plEditId ? cfg.events.find((x) => x.id === plEditId) : null;
  // 住所が変わった時（新規を含む）だけ調べ直す。住所なしの地点（地図で追加）は位置をそのまま使う
  let pos = old && (old.addr || '') === addr && old.lat != null ? { lat: old.lat, lng: old.lng } : null;
  if (!pos) {
    if (!addr) { toast('住所を入力してください'); $('pl-addr').focus(); return; }
    const btn = $('pl-save'); btn.disabled = true; btn.textContent = '住所を調べています…';
    let hit = null, offline = false;
    try { hit = await geocode(addr, undefined, { near: centerOf(cfg.events) }); } catch { offline = true; }
    btn.disabled = false; btn.textContent = '住所を調べて保存';
    if (offline) { toast('住所を調べられませんでした。通信できる場所でもう一度お試しください', 6000); return; }
    if (!hit) { toast('住所が見つかりませんでした。番地や市区町村を確かめてください', 6000); return; }
    pos = hit;
    $('pl-found').textContent = `見つかった場所：${hit.title}`;
    $('pl-found').classList.remove('hidden');
  }
  const kind = 'custom';
  const item = { id: old ? old.id : 'u' + Date.now(), name: $('pl-name').value.trim() || addr || '登録地点', addr, lat: +(+pos.lat).toFixed(6), lng: +(+pos.lng).toFixed(6), kind };
  {
    const fp = formProf();
    if (fp && !fp.d.some(Boolean)) { toast('曜日を1つ以上選んでください'); return; }
    // 指定なしなら、営業ログ由来の傾向はそのまま残す
    const prof = fp || (old && old.prof && old.prof.src === 'log' ? old.prof : null);
    if (prof) item.prof = prof;
    if (old && old.rides) { item.rides = old.rides; item.fromLog = old.fromLog; }
  }
  if (old) cfg.events = cfg.events.map((x) => (x.id === old.id ? item : x));
  else cfg.events.push(item);
  closePlaceForm();
  placesChanged();
  toast(`「${item.name}」を${old ? '更新' : '追加'}しました${pos.title ? `（${pos.title}）` : ''}${cfg.demandSource === 'csv' ? '。登録地点は「任意で設定」のときに使われます' : ''}`, 5000);
});
$('pl-cancel').onclick = closePlaceForm;
$('pl-add').onclick = () => openPlaceForm(null);
$('btn-places').onclick = openPlaces;

// ===== 候補のエリア：今どのエリアが行き先の候補か、なぜ候補なのか（なぜ候補でないのか） =====
const escH = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SKIP_JA = {
  small: () => '需要が小さい（一番高いエリアの4分の1未満。最短距離の時）',
  excluded: () => 'ルートを計算できなかったので、しばらく外しています',
  near: () => '今いる所から700m以内（近すぎる）',
  outside: () => `営業エリア（巡回を始めた所から${cfg.radiusKm}km）の外`,
  zone: () => `${areaData ? areaData.zone.name : '営業区域'}の外（乗せられない）`,
  home: () => `拠点エリア（${cfg.homeArea}）の外`,
  away: () => `拠点エリア（${cfg.homeArea}）に近づかない（帰りながら巡回）`,
  visited: (e) => `${e.lastMin}分前に通った（${settingsForNav().revisitMin}分は戻らない）`,
};
const fmtMin = (m) => (m >= 90 ? `${(m / 60).toFixed(1).replace('.0', '')}時間` : `${Math.max(1, Math.round(m))}分`);
const dirJa = (diff) => (diff < 50 ? '前方' : diff < 130 ? '横' : '後方');
function whyLines(e) {
  const a = e.area, w = a.why || {}, out = [];
  if (w.rides) {
    const r = w.rides;
    let t = `乗車実績：このエリアで ${r.n}件（まわり約${Math.round(r.hs * 2)}m以内 ${r.near}件）`;
    if (r.timeX >= 1.15) t += `・今の時間帯・曜日は普段の${r.timeX.toFixed(1)}倍乗せている`;
    else if (r.timeX <= 0.85) t += `・今の時間帯・曜日は普段の${r.timeX.toFixed(1)}倍（少なめ）`;
    out.push(t);
  }
  if (w.event) out.push(`イベント前：${[...w.event.venues].join('・')}${w.event.titles.size ? `（${[...w.event.titles].slice(0, 2).map((x) => x.slice(0, 24)).join('／')}）` : ''}・会場まで乗せた乗車 ${w.event.rides}件の乗車地`);
  if (w.cats) {
    const cats = Object.entries(w.cats).filter(([k]) => k !== 'custom').map(([k, c]) => `${CAT_JA[k]} ${c}`);
    if (cats.length) out.push(`${cats.join('・')}（${new Date(demandTime()).getHours()}時台の傾向・天気${weatherJa() ? '：' + weatherJa() : ''}）`);
  }
  if (w.life && w.life.cat) {
    const hm = (t) => `${Math.floor(t / 60)}時`;
    const lc = w.life.cat;
    const why = lc === 'hotel' ? '泊まったお客様の、翌朝のチェックアウトや夕方の外出' : lc === 'station' ? '降ろした時に、次のお客様が待っていることが多い' : `${LIFE_JA[lc] || '施設'}の用事が終わって帰るお客様（降ろしてすぐ次のお客様が乗ることも）`;
    out.push(`お客様の1日：${w.life.name ? `${w.life.name}など、` : ''}このあたりで降ろしたお客様 ${w.life.n}件（${w.life.tod != null ? `${hm(w.life.tod)}ごろに降ろした${LIFE_JA[lc] || '施設'}` : LIFE_JA[lc] || '施設'}）→ ${why}`);
  }
  if (w.today) out.push(`今日の営業：このエリアを空車で ${Math.round(w.today.min)}分（見込み ${w.today.E.toFixed(1)}件）、乗せた ${Math.round(w.today.k)}件 → 今日は需要 ×${w.today.f.toFixed(2)}（${w.today.f < 1 ? '空振りが続いたので弱く。待った時間は次の乗車を近づけません' : '乗せたので少し強く'}）`);
  if (w.calib) out.push(`実績との答え合わせ：このエリアで ${w.calib.days}日、見込み ${w.calib.E.toFixed(1)}件に対して実際 ${w.calib.O}件 → 需要 ×${w.calib.f.toFixed(2)}`);
  if (w.season && w.season.size) out.push(`季節の需要：${[...w.season].join('・')}（初詣・ルミナリエなど、その時期・時刻の人出）`);
  if (demand._wx > 1.01) out.push(`天気・気温（${weatherJa()}）：歩くのをやめてタクシーに乗る人が増えるので、乗せやすさ ×${demand._wx.toFixed(2)}${demand.weather !== 'clear' ? '。雨の日はショート（近距離）の依頼が多いので、遠くへ走らず近くで回すエリア・ルートを選び、ラッシュ以外は郊外・観光地を下げています' : ''}`);
  if (w.streets && w.streets.size) out.push(`よく手上げがある通り：${[...w.streets].join('・')}（乗務員の経験。${new Date(demandTime()).getHours()}時台の傾向）`);
  if (w.places && w.places.size) out.push(`登録地点：${[...w.places].slice(0, 3).join('・')}${w.places.size > 3 ? ` ほか${w.places.size - 3}` : ''}`);
  if (w.rides && w.rides.cal > 1.01) out.push(`${demand.social && demand.social.cal}：夜に乗せることが多いエリア（夜の乗車 ${Math.round(w.rides.night * 100)}%）なので ×${w.rides.cal.toFixed(2)}`);
  if (w.rides && demand.social && demand.social.pre) out.push('休みの前の夜：金曜・祝前日の夜に乗せた乗車を重く見ています');
  if (a.fare && Math.abs(a.fare - 1) >= 0.1) out.push(`運賃：このあたりで乗せた時は平均の${a.fare.toFixed(1)}倍`);
  if (!out.length) out.push('少し前まで需要があったエリア（需要は急に変えず、少しずつ下げています）');
  return out;
}
function candItem(e, i, best, maxScore, ctx) {
  const a = e.area;
  const tour = (nav.tour || []).filter((x) => !x.passed).map((x) => x.area.key);
  const isNow = nav.target && nav.target.key === a.key;
  const tags = [];
  if (isNow) tags.push('<span class="cd-tag now">今の行き先</span>');
  else if (tour.includes(a.key)) tags.push('<span class="cd-tag now">今のルートで通る</span>');
  if (a.event) tags.push(`<span class="cd-tag">${escH(a.event)}のイベント前</span>`);
  if (e.skip) tags.push(`<span class="cd-tag skip">${escH(SKIP_JA[e.skip](e))}</span>`);
  const src = (a.why && a.why.src) || {};
  const tot = Object.values(src).reduce((x, y) => x + y, 0) || 1;
  const pct = Math.max(4, Math.round((a.score / (maxScore || 1)) * 100));
  const segs = ['ride', 'street', 'season', 'life', 'event', 'spot', 'other'].filter((k) => src[k] > 0).map((k) => `<span class="cd-seg ${k}" style="width:${(pct * src[k]) / tot}%"></span>`).join('') || `<span class="cd-seg ride" style="width:${pct}%"></span>`;
  const lines = whyLines(e).map((t) => `<li>${escH(t)}</li>`);
  if (ctx.pick === 'demand' && e.searchMin) lines.push(`<li>${escH(`乗せられる確率（ポアソン過程）：このエリアを15分回って 約${Math.round(pickupWithin(e.searchMin, 15) * 100)}%・30分で 約${Math.round(pickupWithin(e.searchMin, 30) * 100)}%`)}</li>`);
  lines.push(`<li class="muted">${escH(`${dirJa(e.diff)} ${e.dist >= 1000 ? (e.dist / 1000).toFixed(1) + 'km' : Math.round(e.dist / 10) * 10 + 'm'}（直線）`)}${
    ctx.pick === 'demand' ? escH(`・移動 約${fmtMin(e.travelMin)}＋乗車まで 約${fmtMin(e.searchMin)}の見込み`) : ''}</li>`);
  const score = best > 0 ? Math.round((e.utility / best) * 100) : 0;
  return `<div class="cd-item${isNow ? ' now' : ''}${e.skip ? ' off' : ''}">
    <div class="cd-top"><span class="cd-rank">${e.skip ? '−' : i + 1}</span><span class="cd-name">${escH(demand.areaName(a).replace(/（.*のイベント前）$/, ''))}</span>${e.skip ? '' : `<span class="cd-score">${ctx.pick === 'demand' ? '期待収入' : '近さ'} ${score}</span>`}</div>
    <div>${tags.join('')}</div>
    <div class="cd-bar" title="需要の大きさと内訳">${segs}</div>
    <ul class="cd-why">${lines.join('')}</ul>
    <button class="btn text cd-map" data-lng="${a.center[0]}" data-lat="${a.center[1]}">地図で見る</button>
  </div>`;
}
// 時間帯ごとのおすすめ（今日）：同じデータの需要エンジンを、時間帯ごとの時刻で計算し直して、需要の多い順に上位3か所
const PLAN_BANDS = [[7, 9], [9, 11], [11, 13], [13, 15], [15, 17], [17, 19], [19, 21], [21, 23], [23, 25]];
function renderPlan() {
  const e = new DemandEngine();
  for (const k of ['spots', 'csvRides', 'model', 'poiSpots', 'dropRides', 'eventRides', 'eventFeed', 'eventWin', 'weather', 'temp', 'railDisruption', 'railStations', 'searchMin', 'searchByTime', 'hailRel']) e[k] = demand[k];
  const now = new Date(), hNow = now.getHours();
  const rows = PLAN_BANDS.map(([a, b]) => {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), a, 60 * (b - a) / 2);
    e.areas = new Map(); e.update(t, 1);
    const top = [...e.areas.values()].sort((x, y) => y.score - x.score).slice(0, 3);
    const mark = (x) => { const s = (x.why && x.why.src) || {}; const k = Object.entries(s).sort((p, q) => q[1] - p[1])[0]; return k ? { ride: '乗', street: '通', season: '季', life: '1日', spot: '街', event: '催' }[k[0]] || '' : ''; };
    const cur = hNow >= a && hNow < b;
    return `<span class="t${cur ? ' now' : ''}">${a}〜${b % 24}時${cur ? '（今）' : ''}</span><span class="a">${top.length ? top.map((x) => `${escH((x.name || '需要エリア').slice(0, 14))}<small>（${mark(x)}）</small>`).join('・') : '—'}</span>`;
  });
  $('cd-plan').innerHTML = rows.join('') + '<span class="t"></span><span class="a"><small>（乗）乗車実績 （1日）お客様の1日 （街）駅・ホテルなど （催）イベント前：その時間帯の需要の一番の元</small></span>';
}
function renderCands() {
  renderPlan();
  if (!running) { syncDemand(); demand.update(demandTime()); }
  const from = (lastFix && lastFix.point) || cfg.lastCenter || DEFAULT_CENTER;
  const ns = settingsForNav();
  const opts = { center: nav.serviceCenter || from, radiusM: ns.radiusM, exclude: nav.rankOpts().exclude, now: Date.now(), revisitMin: ns.revisitMin, pick: ns.pickMode, ...(nav.areaOpts || {}) };
  const ex = demand.explain(from, nav.heading, opts);
  const on = ex.list.filter((e) => !e.skip), off = ex.list.filter((e) => e.skip);
  const best = on.length ? on[0].utility : 0;
  const t = new Date(demandTime());
  const m = demand.model;
  $('cd-count').textContent = `候補 ${on.length}か所`;
  $('cd-context').textContent = [
    `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}ごろ（${DEMAND_LEAD_MIN}分後に着くころ）の需要`,
    `行き先の選び方：${ns.pickMode === 'demand' ? `需要の高さ優先（空車の時間あたりの期待収入。乗車まで 中くらいのエリアで約${fmtMin(demand.searchMin)}）` : '最短距離（需要のあるエリアのうち近い順）'}`,
    `天気：${weatherJa() || '—'}`,
    demand.social && (demand.social.pre || demand.social.cal) ? `暮らしのリズム：${[demand.social.pre ? '休みの前の夜（花金）' : '', demand.social.cal || ''].filter(Boolean).join('・')}` : '',
    cfg.demandSource === 'csv' ? `需要の元：タクシーアナライザのCSV${m && m.fitted ? `（営業ログで検証した見方：まわり${m.params.hs}m・前後${m.params.st}分）` : ''}` : '需要の元：任意で設定（駅・ホテル・登録地点など）',
    Object.keys(demand.activeEvents || {}).length ? `イベント前：${Object.keys(demand.activeEvents).map((k) => VENUES[k] ? VENUES[k].name : k).join('・')}` : '',
    running && nav.target && nav.target.wait ? `配車を待つ走り方：${nav.target.name.replace(/^配車待ち（|）$/g, '')}の半径1km を南北にジグザグに走っています（この時間の配車は1日の平均の${nav.target.why.wait.rel.toFixed(1)}倍・その${Math.round(nav.target.why.wait.share * 100)}%がこの範囲）` : '',
    running && ns.pickMode === 'demand' && nav.lastOpt ? `今のルート（${nav.lastOpt.tour.map((a) => a.name || '需要エリア').join('→')}）の見込み：空車1時間あたり 約${(nav.lastOpt.v * 60).toFixed(2)}件${demand.meanFare ? `・約${Math.round((nav.lastOpt.v * 60 * demand.meanFare) / 100) * 100}円` : ''}（再生報酬定理で、通るエリアの組み合わせと順番を一番高いものに）` : '',
    running && nav.lastRouteValue ? `今のルートの選び方：ルートの案のうち、途中の需要も含めた期待収入が一番高い案（このルートを走る間に乗せる確率 約${Math.round(nav.lastRouteValue.pEnRoute * 100)}%）` : '',
    running ? '' : '巡回していないので、最後にいた所から見た候補です',
  ].filter(Boolean).join('。') + '。点数は一番の候補を100とした比べやすい値です。';
  $('cd-list').innerHTML = on.length ? on.slice(0, 20).map((e, i) => candItem(e, i, best, ex.maxScore, ex)).join('') : '<p class="hint">候補のエリアがありません。需要エリアの元のデータ（CSV・需要スポット）を確認してください。</p>';
  $('cd-skip-count').textContent = `（${off.length}か所）`;
  $('cd-skip').innerHTML = off.slice(0, 30).map((e, i) => candItem(e, i, best, ex.maxScore, ex)).join('');
}
function openCands() {
  renderCands();
  $('cands').classList.remove('hidden');
}
$('btn-cands').onclick = openCands;
$('cd-refresh').onclick = renderCands;
$('cands').addEventListener('click', (ev) => {
  const b = ev.target.closest('.cd-map');
  if (!b) return;
  $('cands').classList.add('hidden'); $('settings').classList.add('hidden');
  if (running) setFollow(false);
  map.easeTo({ center: [+b.dataset.lng, +b.dataset.lat], zoom: 15.5, duration: 600 });
});
$('pl-export').onclick = () => {
  if (!cfg.events.length) { toast('登録地点がありません'); return; }
  const d = new Date();
  const name = `junkai-navi_places_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.csv`;
  const body = placesToCsv(cfg.events);
  // アプリの中では「ダウンロード/巡回ナビ」に直接保存（できない古い Android では共有メニューから保存先を選ぶ）
  if (isNative()) {
    const share = () => nativeCall('Filesystem', 'writeFile', { path: name, data: body, directory: 'CACHE', encoding: 'utf8' })
      .then((r) => nativeCall('Share', 'share', { title: name, files: [r.uri] }))
      .catch((e) => { if (!/cancel/i.test(String(e && e.message))) toast('保存できませんでした'); });
    nativeCall('NaviDevice', 'saveDownload', { name, data: body, mime: 'text/csv' })
      .then(() => toast(`${cfg.events.length}件を「ダウンロード/巡回ナビ」に保存しました`))
      .catch(share);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  toast(`${cfg.events.length}件をCSVで保存しました`);
};
$('pl-csv').addEventListener('change', async () => {
  const f = $('pl-csv').files[0];
  $('pl-csv').value = '';
  if (!f) return;
  try {
    const { items, errors, analyzer } = csvToPlaces(decodeCsv(await f.arrayBuffer()), { kinds: cfg.csvKinds });
    // 緯度・経度が無い行は、住所（無ければ施設名）から調べる。結果は端末に残すので、2回目からは速い
    const need = items.filter((it) => it.lat == null);
    need.forEach((it) => { if (!it.q) it.q = queryCandidates(it.name, it.addr); });
    const missedItems = await resolveMany(need, analyzer ? '乗車した場所の位置を調べています' : '住所から位置を調べています');
    const missed = missedItems.map((it) => it.name);
    items.forEach((it) => delete it.q);
    const ok = items.filter((it) => it.lat != null);
    if (!ok.length) throw new Error(errors[0] || (missed.length ? `住所が見つかりませんでした（${missed.slice(0, 3).join('、')}）` : '読み込める行がありません'));
    const { list, added, updated, removed } = mergePlaces(cfg.events, ok, undefined, { replaceLog: !!analyzer });
    cfg.events = list;
    placesChanged();
    const skip = errors.length + missed.length;
    toast(`${analyzer ? `営業ログの乗車 ${analyzer.used}件（${kindsLabel(cfg.csvKinds)}）から、乗車した場所 ` : ''}追加 ${added}件・更新 ${updated}件${removed ? `・対象外になった地点 ${removed}件を削除` : ''}${skip ? `・読み込めなかった行 ${skip}件（${errors.concat(missed.map((m) => `${m}：住所が見つからない`)).slice(0, 2).join('／')}${skip > 2 ? ' ほか' : ''}）` : ''}`, 8000);
  } catch (e) {
    toast(e.message, 6000);
  }
});

const bind = (id, key, conv = (v) => v, prop = 'value') => $(id).addEventListener('change', () => {
  cfg[key] = conv($(id)[prop]);
  save();
  syncDemand();
  nav.s = { ...nav.s, ...settingsForNav() };
});
bind('set-radius', 'radiusKm', Number);
// 拠点エリア：変えたらすぐ行き先の選び方に入れ、需要スポットも取り直す（巡回中なら行き先も選び直す）
function homeChanged() {
  save(); applyArea();
  if (running) {
    const c = (lastFix && lastFix.point) || cfg.lastCenter;
    if (c) ensureSpots(c).then(() => { syncDemand(); demand.update(demandTime(), 1); refreshHeat(); if (nav.pos && !riding) nav.plan('initial'); });
  }
}
$('set-home').addEventListener('change', () => { cfg.homeArea = $('set-home').value; if (cfg.homeArea && cfg.homeMode === 'off') { cfg.homeMode = 'return'; document.querySelectorAll('input[name=set-home-mode]').forEach((r) => (r.checked = r.value === 'return')); } homeChanged(); });
document.querySelectorAll('input[name=set-home-mode]').forEach((r) => r.addEventListener('change', () => { if (r.checked) { cfg.homeMode = r.value; homeChanged(); } }));
bind('set-voice', 'voice', Boolean, 'checked');
bind('set-commit', 'commitSec', Number);
bind('set-replan', 'replanMin', Number);
bind('set-gain', 'switchGain', Number);
$('set-events').addEventListener('change', async () => {
  cfg.eventsOn = $('set-events').checked;
  applyDemandChange();
  $('set-event-info').textContent = eventSettingText();
  if (cfg.eventsOn && (await loadEventFeed(true))) { applyDemandChange(); $('set-event-info').textContent = eventSettingText(); }
});
$('set-wait').addEventListener('change', () => { cfg.waitMode = $('set-wait').checked; save(); nav.s = { ...nav.s, ...settingsForNav() }; });
$('set-calibon').addEventListener('change', () => { cfg.calibOn = $('set-calibon').checked; applyDemandChange(); });
$('set-dropvalue').addEventListener('change', () => { cfg.dropValue = $('set-dropvalue').checked; applyDemandChange(); $('set-dropvalue-info').textContent = dropValueText(); });
// 効き目を確かめる実験：選んだ日から始める（種は新しく決める。前の実験の結果は使わない）
$('set-exp').addEventListener('change', () => {
  const f = $('set-exp').value;
  cfg.experiment = f ? { feature: f, seed: Math.random().toString(36).slice(2, 10), start: expDay(Date.now()) } : null;
  applyDemandChange(); nav.s = { ...nav.s, ...settingsForNav() };
  $('set-exp-info').textContent = expSettingText(); renderStart();
});
// 降ろした先まで考える：説明と、営業ログから求めた値
function dropValueText() {
  const base = 'エリアの運賃の見込みを、運賃だけでなく「そのお客様を降ろした所から、次のお客様を乗せるまでの空車の時間」も含めて決めます。郊外・山の上など戻るまでが長い乗車の多い所は低く、繁華街の近くへの乗車の多い所は高く見ます（タクシーの走り方をマルコフ決定過程で考える研究の、1段先まで）。';
  const v = dropValueCache.v;
  if (!cfg.csvRides.length) return base + '営業ログを読み込むと使えます。';
  if (!v || !v.n) return base + '降ろした場所と時刻のある乗車が少ないため、まだ使えません（営業ログを読み込み直すと、降ろした場所も使えるようになります）。';
  return base + `営業ログの ${v.n}回の「降ろしてから次に乗せるまで」（平均 ${v.mean.toFixed(0)}分）と、営業1分あたりの売上 ${Math.round(v.g)}円から求めています。`;
}
function expSettingText() {
  const e = cfg.experiment;
  if (!e) return '';
  const arm = armFor(e, new Date());
  const today = arm ? `今日は「${EXP_FEATURES[e.feature]}」を${arm === 'on' ? '使う' : '使わない'}日です（${e.start}から）。` : '';
  return today + expText(expResults(e, cfg.csvRides, cfg.csvEmptyDays, cfg.expRun), e.feature);
}
// 配車を待つ走り方の説明（営業ログの配車の件数と、今が待つ時間・エリアか）
function waitSettingText() {
  const n = demand.dispatchRides.length;
  const base = '営業ログで、アプリ配車（GO・Uber など）・無線の配車が多い時間に、配車の多い範囲（半径約1km）の近くにいる時は、遠くの需要エリアへ移らず、その範囲の中を南北にジグザグに走って配車を待ちます。';
  if (!n) return base + '営業ログ（タクシーアナライザのCSV）を読み込むと使えます。';
  const z = demand.waitZoneAt(demandTime());
  return base + `営業ログの配車 ${n}件から決めます。` + (z ? `今は配車が多い時間です（1日の平均の${z.rel.toFixed(1)}倍）。${z.name ? `${z.name}周辺` : '配車の多い所'}の半径1km に、この時間の配車の${Math.round(z.share * 100)}%が集まっています。` : '今は配車が多い時間・エリアではありません。');
}
document.querySelectorAll('input[name=set-pick]').forEach((r) => r.addEventListener('change', () => { cfg.pickMode = r.value; save(); nav.s = { ...nav.s, ...settingsForNav() }; }));
// ===== 画面の昼・夜 =====
// 夜の運転では明るい画面はまぶしく、暗さに慣れた目を乱すので、日の入り〜日の出は画面も地図も暗くする（ISO 15008）
var OUR_LAYERS = /^(route|turn|heat|tour|car|hail|stops)/; // tour-block も含む
var COLOR_PROPS = ['background-color', 'fill-color', 'fill-outline-color', 'fill-extrusion-color', 'line-color', 'text-color', 'text-halo-color'];
var mapThemed = null, mapOrig = null; // var：地図の load が先に来ても使えるように
function themeDark() {
  if (cfg.theme === 'dark') return true;
  if (cfg.theme === 'light') return false;
  const c = (lastFix && lastFix.point) || cfg.lastCenter || DEFAULT_CENTER;
  return isDark(new Date(), c[1], c[0]);
}
function applyTheme() {
  const dark = themeDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.getElementById('meta-theme');
  if (meta) meta.content = dark ? '#0f1511' : '#f6fbf3';
  // 地図：背景・道・文字などの色を夜の色に（ルート・需要マップ・矢印などアプリの印はそのまま）
  if (!map.getStyle || !map.setPaintProperty || mapThemed === dark) return;
  let style;
  try { style = map.getStyle(); } catch { return; }
  if (!style || !style.layers) return;
  if (!mapOrig) {
    mapOrig = {};
    for (const l of style.layers) {
      if (OUR_LAYERS.test(l.id) || !l.paint) continue;
      for (const pr of COLOR_PROPS) if (l.paint[pr] != null) (mapOrig[l.id] || (mapOrig[l.id] = {}))[pr] = l.paint[pr];
    }
  }
  // 地図の見た目（js/mapskin.js）：主な層は昼・夜それぞれの配色で塗る。それ以外の層だけ、元の色（夜は暗くした色）
  const skinned = applySkin(map, dark);
  for (const [id, props] of Object.entries(mapOrig)) {
    if (skinned.has(id)) continue;
    for (const [pr, v] of Object.entries(props)) {
      try { map.setPaintProperty(id, pr, dark ? mapColors(v, pr) : v); } catch { /* この地図では使えない */ }
    }
  }
  try { if (map.getLayer('heat')) map.setPaintProperty('heat', 'heatmap-opacity', dark ? 0.75 : 1); } catch { /* noop */ }
  mapThemed = dark;
  drawRail.base = undefined; drawRail();
}
function themeInfo() {
  const c = (lastFix && lastFix.point) || cfg.lastCenter || DEFAULT_CENTER;
  const { sunrise, sunset } = sunTimes(new Date(), c[1], c[0]);
  const hm = (d) => (d ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : '—');
  return `自動：今いる所の日の入りから日の出までは、画面と地図を暗くします（夜の運転でまぶしくないように）。今日の日の出 ${hm(sunrise)}・日の入り ${hm(sunset)}`;
}
document.querySelectorAll('input[name=set-theme]').forEach((r) => r.addEventListener('change', () => { cfg.theme = r.value; save(); applyTheme(); }));
applyTheme();
setInterval(applyTheme, 60e3); // 日の出・日の入りをまたいだら切り替える

$('set-eco').addEventListener('change', () => {
  cfg.eco = $('set-eco').checked; save();
  document.body.classList.toggle('eco', cfg.eco);
  try { if (map.setPixelRatio) map.setPixelRatio(mapPixelRatio()); } catch { /* 古い地図ライブラリ */ }
  render.cam = null; if (running) render();
});
document.body.classList.toggle('eco', !!cfg.eco);
bind('set-revisit', 'revisitMin', (v) => Math.min(180, Math.max(15, Math.round(Number(v)) || 60)));
bind('set-tour', 'tourMax', (v) => Math.min(3, Math.max(1, Math.round(Number(v)) || 2)));
// ルートの計算の状態（設定画面）
function routeEngineInfo() {
  const el = $('set-engine-info');
  if (!el) return;
  const i = localRouter.info, l = localRouter.loaded;
  el.textContent = i ? `道路網：営業区域（神戸市域交通圏）とまわり1.5km（交差点 ${i.vertices.toLocaleString()}・${i.tiles}タイル）。GPSのまわりとルートが通る所だけ読みます${l ? `（今は ${l.tiles}タイル・交差点 ${l.vertices.toLocaleString()}）` : ''}${router.lastFallback ? `。直近の計算できなかった理由：${router.lastFallback}` : ''}`
    : localRouter.failed ? `道路網を読み込めませんでした（${localRouter.failed}）。次のルート計算でもう一度読み込みます` : '道路網を読み込んでいます…';
  if (!i && !localRouter.failed) localRouter.load().then(routeEngineInfo, routeEngineInfo);
}
bind('set-sim', 'simSpeed', Number);
bind('set-simrail', 'simRail');
$('set-simrail').addEventListener('change', () => { drawRail(); $('set-rail-info').textContent = railInfoText(); if (running) { demand.update(demandTime()); refreshHeat(); } });

// ===== 需要エリアの入力方法 =====
function showSourcePanels() {
  const csv = cfg.demandSource === 'csv';
  $('src-manual').classList.toggle('hidden', csv);
  $('src-csv').classList.toggle('hidden', !csv);
  const info = cfg.csvInfo;
  $('set-csv').textContent = cfg.csvRides.length && info
    ? `読み込み済み：乗車 ${cfg.csvRides.length} 件（${info.from}〜${info.to}）・内訳 ${kindCounts()}・使う乗車 ${cfg.csvRides.filter(rideFilter(cfg.csvKinds)).length} 件${info.skipped ? `・場所がわからない ${info.skipped} 件は除外` : ''}`
    : 'まだ読み込まれていません';
  $('set-csv-model').textContent = cfg.csvRides.length ? modelText() : '';
  $('set-calib').textContent = calibText();
}
// 需要の見込みの答え合わせの状況
function calibText() {
  const L = calibLog(), st = Object.values(L.stats);
  const waiting = Object.keys(L.days).length;
  const used = Object.keys(L.stats).filter((k) => calibFactor(L.stats, k) !== 1);
  const up = used.filter((k) => calibFactor(L.stats, k) > 1).length;
  const E = st.reduce((s, x) => s + x.E, 0), O = st.reduce((s, x) => s + x.O, 0);
  const head = `巡回中に通ったエリアと需要の見込みを記録し、日報を読み込んだ時に実際の乗車と比べて、エリアの需要を調整します（${CALIB.MIN_DAYS}日以上記録したエリアだけ。1回の記録では変えません）。`;
  if (!st.length) return head + (waiting ? `記録 ${waiting}日分が、次の日報の読み込みを待っています` : 'まだ記録がありません');
  return head + `答え合わせ ${L.done.length}日分：見込み ${E.toFixed(1)}件・実際 ${O}件。調整中のエリア ${used.length}か所（上げた ${up}・下げた ${used.length - up}）${waiting ? `。記録 ${waiting}日分が次の日報を待っています` : ''}`;
}
// 需要モデルの検証結果（日ごとに1日ずつ抜いて当てる交差検証）
function modelText() {
  const m = cfg.csvModel, rate = pickupRate(cfg.csvRides.filter(rideFilter(cfg.csvKinds)), cfg.csvEmptyMin);
  const r = rate ? `空車1時間あたりの乗車 ${rate.toFixed(2)} 件（乗車まで平均 約${Math.round(60 / rate)}分）。` : '';
  if (fitState.key) return `${r}営業ログに合わせて需要の見方を選んでいます…（その間は前の設定で案内します）`;
  if (!m || !m.fitted) return `${learnText() ? learnText() + '。' : ''}${r}乗車の日数が少ないので、需要の見方は初期の設定です（4日分・12件以上で、営業ログに合わせて選びます）`;
  const t = m.gainTime >= 1.05 ? `時刻・曜日の傾向を使うと、実際に乗せた場所に付く確率が ${m.gainTime.toFixed(2)} 倍` : '時刻・曜日の傾向ははっきりせず、場所の傾向を中心に見ます';
  const poiT = m.spots ? `街の成り立ち（駅・ホテルなど ${m.spots}か所）を${Math.round((m.params.lam || 0) * 100)}%混ぜる${m.gainPoi > 1.005 ? `（当たる確率 ${m.gainPoi.toFixed(2)}倍）` : m.params.lam ? '' : '（営業ログでは当たりやすくならないので使わない）'}。` : '街の地点（駅・ホテルなど）を取得すると、乗車の需要に混ぜるかを確かめます。';
  const lifeT = m.drops ? `お客様の1日（降ろした場所 ${m.drops}件）を${Math.round((m.params.mu || 0) * 100)}%混ぜる${m.gainLife > 1.005 ? `（当たる確率 ${m.gainLife.toFixed(2)}倍）` : m.params.mu ? '' : '（営業ログでは当たりやすくならないので使わない）'}。` : '';
  const regT = m.gainRegion > 1.005 ? `地区の時刻の傾向を使う（当たる確率 ${m.gainRegion.toFixed(2)}倍）。` : '';
  return `${learnText()}。${r}営業ログ ${m.days} 日分で検証：${t}。乗車のまわり ${m.params.hs}m・時刻の前後 ${m.params.st}分で見ます。${regT}${lifeT}${poiT}${socialText(m)}`;
}
// 暮らしのリズムの要素（曜日の周期・休みの前の夜・社会の暦）を営業ログで確かめた結果
const SOCIAL_JA = { dowPen: '同じ曜日の乗車を重く見る（1週間の周期）', pre: '休みの前の夜（金曜・祝前日の夜）を別の日として見る', cal: '給料日のあと・忘年会・新年会の夜に、夜に乗せることが多いエリアを高く見る' };
function socialText(m) {
  if (!m || !m.social) return '';
  return '暮らしのリズム：' + Object.entries(m.social).map(([k, v]) => `${SOCIAL_JA[k]} → ${
    v.verdict === 'better' ? `使う（営業ログで当たる確率 ${v.gain.toFixed(2)}倍）` : v.verdict === 'worse' ? '使わない（営業ログでは当たりにくくなった）'
      : v.verdict === 'few' ? `${v.use ? '使う' : '使わない'}（その時の乗車が${v.n}件と少ないので、研究からの初期値）` : `${v.use ? '使う' : '使わない'}（営業ログでは差が出ないので、研究からの初期値）`}`).join('、');
}
function applyDemandChange() {
  save(); syncDemand(); demand.areas = new Map(); demand.update(demandTime(), 1); refreshHeat(); renderStart();
}
document.querySelectorAll('input[name=set-source]').forEach((r) => r.addEventListener('change', () => {
  cfg.demandSource = r.value;
  showSourcePanels();
  applyDemandChange();
}));
function kindCounts() {
  const c = { street: 0, stand: 0, app: 0 };
  for (const r of cfg.csvRides) c[rideType(r)]++;
  return `流し ${c.street}・乗り場 ${c.stand}・アプリ等 ${c.app}`;
}
document.querySelectorAll('input[name=set-kind]').forEach((c) => c.addEventListener('change', () => {
  cfg.csvKinds = { ...cfg.csvKinds, [c.value]: c.checked };
  applyDemandChange(); showSourcePanels();
  if (!Object.values(cfg.csvKinds).some(Boolean)) toast('使う乗車の種類を1つ以上選んでください');
}));
$('csv-file').addEventListener('change', async () => {
  const f = $('csv-file').files[0];
  $('csv-file').value = '';
  if (!f) return;
  try {
    const parsed = importAnalyzerCsv(decodeCsv(await f.arrayBuffer()));
    const { total } = parsed;
    let { rides, skipped } = parsed;
    if (!rides.length) throw new Error(total ? '乗車記録に位置も施設名・住所もありません' : '乗車記録がありません');
    // 施設・手入力で記録した乗車は緯度・経度が空なので、施設名・住所から位置を調べる（同じ場所は1回だけ）
    const groups = new Map();
    for (const r of rides) if (r.lat == null) {
      const k = placeKey(r);
      if (!groups.has(k)) groups.set(k, { q: queryCandidates(r.fac, r.addr), rides: [] });
      groups.get(k).rides.push(r);
    }
    if (groups.size) {
      const missed = await resolveMany([...groups.values()], '乗車した場所の位置を調べています');
      for (const g of groups.values()) if (g.lat != null) g.rides.forEach((r) => { r.lat = g.lat; r.lng = g.lng; });
      const before = rides.length;
      rides = rides.filter((r) => r.lat != null);
      skipped += before - rides.length;
      if (!rides.length) throw new Error(`乗車した場所の位置を調べられませんでした（${missed.length}か所）。通信を確認してください`);
    }
    // 降ろした場所（施設名のあるもの）の位置も調べる：お客様の1日（降ろした場所の次の需要）に使う。住所だけの降車（自宅など）は使わない
    const dgroups = new Map();
    for (const r of rides) if (r.dropFac && dropCategory(r.dropFac) && (r.dlat == null || !inJapanPos(r.dlat, r.dlng))) {
      const k = r.dropFac;
      if (!dgroups.has(k)) dgroups.set(k, { q: queryCandidates(r.dropFac, r.dropAddr), rides: [] });
      dgroups.get(k).rides.push(r);
    }
    if (dgroups.size) {
      await resolveMany([...dgroups.values()], '降ろした場所の位置を調べています');
      for (const g of dgroups.values()) if (g.lat != null) g.rides.forEach((r) => { r.dlat = g.lat; r.dlng = g.lng; });
    }
    const d = (t) => new Date(t).toLocaleDateString('ja-JP');
    const incoming = rides.map((r) => {
      const o = { lng: +r.lng.toFixed(6), lat: +r.lat.toFixed(6), t: r.t, name: r.name, fare: r.fare, kind: r.kind, app: r.app, venue: venueKey(r.dropFac, r.dropAddr) || undefined };
      // 降ろした所：施設名が無くても位置があれば残す（降ろした先まで含めた乗車の価値に使う）。施設名はお客様の1日に使う
      if (r.dlat != null && inJapanPos(r.dlat, r.dlng)) Object.assign(o, { dlat: +r.dlat.toFixed(6), dlng: +r.dlng.toFixed(6), te: r.te });
      else if (r.te != null) o.te = r.te;
      if (r.dropFac && o.dlat != null) Object.assign(o, { dname: r.dropFac, dcat: dropCategory(r.dropFac) });
      return o;
    });
    // ① 予測の答え合わせ：前回までの乗車で学んだ見方で、今回はじめて入った（前回より後の）乗車の場所を当てられたか
    const fwd = learnCheck(cfg.csvRides, incoming);
    // ② 前回までの乗車に、今回の乗車を足す（同じ乗車は今回の物に置き換え）。読み込むたびに学ぶ材料が増える
    const mg = mergeRides(cfg.csvRides, incoming);
    cfg.csvRides = mg.rides;
    cfg.csvInfo = { file: f.name, from: d(cfg.csvRides[0].t), to: d(cfg.csvRides[cfg.csvRides.length - 1].t), skipped, imports: ((cfg.csvInfo && cfg.csvInfo.imports) || 0) + 1, added: mg.added };
    // 空車で走った時間：今回のファイルが前回の乗車をすべて含む（全期間の出力）なら今回の値、そうでなければ新しく入った分だけ足す
    const share = incoming.length ? mg.added / incoming.length : 0;
    cfg.csvEmptyMin = mg.superset ? parsed.emptyMin || 0 : (cfg.csvEmptyMin || 0) + (parsed.emptyMin || 0) * share;
    cfg.csvEmptyHours = mg.superset ? parsed.emptyHours || null : addHours(cfg.csvEmptyHours, parsed.emptyHours, share); // 時間帯ごとの空車で走った時間（乗車の起きやすさを時間帯ごとに）
    cfg.csvEmptyDays = mergeEmptyDays(cfg.csvEmptyDays, parsed.emptyDays); // 日ごとの空車の時間（効き目を確かめる実験に使う）
    if (fwd) { cfg.learnHist = [...(cfg.learnHist || []), fwd].slice(-20); }
    // 需要の見込みの答え合わせ：記録した日のうち、この日報に入っている日の分を比べる
    const ev = evaluateCalib(calibLog(), cfg.csvRides.filter(rideFilter(cfg.csvKinds)));
    pruneLog(calibLog());
    cfg.calibLast = ev.days ? { ...ev, at: Date.now() } : cfg.calibLast || null;
    cfg.csvModel = null; // 読み込み直したら設定を選び直す
    cfg.eventLearn = null; // 会場まで乗せた乗車の時間帯も求め直す
    cfg.demandSource = 'csv';
    document.querySelectorAll('input[name=set-source]').forEach((x) => (x.checked = x.value === 'csv'));
    applyDemandChange();
    showSourcePanels();
    const calT = ev.days ? `。需要の見込みの答え合わせ ${ev.days}日分（見込み ${ev.E.toFixed(1)}件・実際 ${ev.O}件）` : '';
    const fwdT = fwd ? `。前回までの学習で新しい乗車 ${fwd.n}件の場所を予測：上位${fwd.top}エリアに ${Math.round(fwd.hit * 100)}%` : '';
    const msg = `乗車実績 ${rides.length} 件を読み込みました（新しく ${mg.added}件・合わせて ${cfg.csvRides.length}件で学習）${fwdT}${calT}`;
    toast(save() ? msg : `${msg}（件数が多く端末に保存できないため、次回起動時は読み込み直しが必要です）`, 8000);
  } catch (e) {
    toast(e.message, 6000);
  }
});
// ===== 記録を読み込むたびに学ぶ =====
// 予測の答え合わせ（前向き）：前回までの乗車（使う種類だけ）で学んだ見方で、今回はじめて入った、前回の最後より後の乗車を当てる
function learnCheck(old, incoming) {
  const use = rideFilter(cfg.csvKinds);
  const train = (old || []).filter(use);
  if (train.length < 12) return null;
  const last = train[train.length - 1].t;
  const have = new Set(train.map(rideKey));
  const test = incoming.filter(use).filter((r) => r.t > last && !have.has(rideKey(r)));
  if (test.length < 5) return null;
  const e = forwardEval(train, test, (cfg.csvModel && cfg.csvModel.params) || undefined);
  return e ? { at: Date.now(), from: test[0].t, to: test[test.length - 1].t, ...e } : null;
}
function learnText() {
  const info = cfg.csvInfo, H = cfg.learnHist || [], m = cfg.csvModel;
  if (!info) return '';
  const head = `学習：乗車 ${cfg.csvRides.length}件（${info.from}〜${info.to}）。日報を読み込むたびに乗車を足して学び直します（読み込み ${info.imports || 1}回）。`;
  const tau = m && m.tau ? (m.tau.verdict === 'better' ? `古さの効き方：${m.params.tau ? `${m.params.tau}日で約3分の1に弱める` : '古さを見ない'}（営業ログで選んだ）。` : m.tau.verdict === 'few' ? `古さの効き方：営業ログが${MIN_TAU_DAYS}日以上たまったら選びます（今は${m.tau.span}日。初期値の${m.params.tau}日）。` : `古さの効き方：初期値の${m.params.tau}日（営業ログでは差が出ない）。`) : '';
  const adapt = m && m.adapt ? (m.params.ad ? `場所の幅：乗車の多い所は狭く・まばらな所は広く（適応的なカーネル密度推定。営業ログで当たる確率 ${m.adapt.gain.toFixed(2)}倍）。` : '場所の幅：どこも同じ（乗車の多い所を狭くしても、営業ログでは差が出ない）。') : '';
  const tau2 = tau + adapt;
  if (!H.length) return head + tau2 + '予測の答え合わせ：次に日報を読み込んだ時、前回までの学習で新しい乗車の場所を当てられたかを調べます';
  const fmt = (h) => `${new Date(h.from).toLocaleDateString('ja-JP')}〜 ${h.n}件：${Math.round(h.hit * 100)}%（時刻を見ない時 ${Math.round(h.base * 100)}%・初めての場所 ${Math.round(h.fresh * 100)}%）`;
  return head + tau2 + `予測の答え合わせ（前回までの学習で、次に入った乗車の場所が上位${H[H.length - 1].top}エリアに入った割合）：` + H.slice(-5).map(fmt).join('、');
}
let clearCsvArmed = 0;
$('btn-clear-csv').onclick = () => {
  if (Date.now() - clearCsvArmed > 4000) { clearCsvArmed = Date.now(); toast('もう一度押すと読み込んだCSVを消去します'); return; }
  cfg.csvRides = []; cfg.csvInfo = null; cfg.csvModel = null; cfg.csvEmptyMin = 0; cfg.csvEmptyHours = null; cfg.csvEmptyDays = {}; cfg.learnHist = []; applyDemandChange(); showSourcePanels(); toast('CSVのデータを消去しました（学んだ乗車も消えます）');
};

$('btn-fetch').onclick = async () => {
  const c = lastFix ? lastFix.point : await firstPosition();
  cfg.spotsCenter = null;
  await ensureSpots(c);
  $('set-spots').textContent = `取得済み ${cfg.spots.length} 件`;
  syncDemand(); demand.update(demandTime(), 1); refreshHeat(); renderStart();
};
// ===== データのリセット（2回押して消す。4秒以内） =====
const armed = {};
const confirmTwice = (id, msg) => {
  if (Date.now() - (armed[id] || 0) > 4000) { armed[id] = Date.now(); toast(msg, 4000); return false; }
  armed[id] = 0;
  return true;
};
function resetInfo() {
  const n = cfg.csvRides.length, sp = cfg.spots.length, ev = (cfg.eventFeed && cfg.eventFeed.events.length) || 0;
  $('reset-demand-info').textContent = `消すもの：読み込んだ営業ログ（乗車 ${n} 件）・営業ログで選んだ需要の見方・取得した需要スポット（${sp} 件）・イベント情報（${ev} 件）・回ったエリアの記録・需要の見込みの答え合わせ。設定と登録地点は残します`;
  const pl = cfg.events.length + ((cfg.oldEvents && cfg.oldEvents.length) || 0);
  $('reset-places-info').textContent = `消すもの：登録地点 ${pl} 件（営業ログから登録した地点も含む）。需要データと設定は残します`;
}
$('btn-reset-demand').onclick = () => {
  if (!confirmTwice('demand', 'もう一度押すと、需要データ（営業ログ・需要スポット・イベント情報など）を消します')) return;
  Object.assign(cfg, { csvRides: [], csvInfo: null, csvEmptyMin: 0, csvEmptyHours: null, csvEmptyDays: {}, csvModel: null, learnHist: [], spots: [], spotsCenter: null, eventFeed: null, eventLearn: null, calib: emptyLog(), calibLast: null });
  fitState.key = null; fitState.id++; // 計算中の需要の見方は使わない
  demand.visited = new Map(); demand.areas = new Map(); hailDemand.areas = new Map();
  applyDemandChange(); showSourcePanels(); resetInfo(); drawHail.key = null; drawHail();
  $('set-spots').textContent = '取得済み 0 件';
  toast('需要データを消しました');
};
$('btn-reset-places').onclick = () => {
  if (!confirmTwice('places', 'もう一度押すと、登録地点をすべて消します')) return;
  cfg.events = []; cfg.oldEvents = [];
  applyDemandChange(); resetInfo();
  if (typeof renderPlaces === 'function') renderPlaces();
  if (typeof renderEvents === 'function') renderEvents();
  $('btn-places').textContent = '登録地点の一覧を開く（0件）';
  toast('登録地点を消しました');
};
$('btn-reset-all').onclick = () => {
  if (!confirmTwice('all', 'もう一度押すと、設定・需要データ・登録地点をすべて消して初期に戻します')) return;
  if (running) stop();
  try { localStorage.removeItem(STORE); } catch { /* noop */ }
  saveDisabled = true; // 読み込み直すまで、今の設定を保存し直さない
  location.reload();
};

$('btn-clear-spots').onclick = () => { cfg.spots = []; cfg.spotsCenter = null; save(); $('set-spots').textContent = '取得済み 0 件'; renderStart(); };
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => $(b.dataset.close).classList.add('hidden')));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); }));

// ===== 巡回中の表示エリア：下にスワイプでたたむ、上にスワイプ（または取っ手をタップ）で開く =====
function setSheetCollapsed(on) {
  cfg.sheetCollapsed = !!on; save();
  $('sheet').classList.toggle('collapsed', cfg.sheetCollapsed);
  document.body.classList.toggle('sheet-collapsed', cfg.sheetCollapsed);
}
(() => {
  const sheet = $('sheet');
  let y0 = null, dy = 0, moved = false;
  const down = (y) => { y0 = y; dy = 0; moved = false; sheet.classList.add('dragging'); };
  const move = (y) => {
    if (y0 == null) return;
    dy = y - y0;
    if (Math.abs(dy) > 6) moved = true;
    // たたむ方向（下）だけ指についてくる
    sheet.style.transform = dy > 0 && !cfg.sheetCollapsed ? `translateY(${dy}px)` : '';
  };
  const up = () => {
    if (y0 == null) return;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    if (dy > 40) setSheetCollapsed(true);
    else if (dy < -40) setSheetCollapsed(false);
    y0 = null;
  };
  // ボタンの上から始まった操作も、上下に動かしたらスワイプとして扱う
  sheet.addEventListener('touchstart', (e) => down(e.touches[0].clientY), { passive: true });
  sheet.addEventListener('touchmove', (e) => move(e.touches[0].clientY), { passive: true });
  sheet.addEventListener('touchend', up);
  sheet.addEventListener('touchcancel', up);
  sheet.addEventListener('mousedown', (e) => down(e.clientY));
  window.addEventListener('mousemove', (e) => move(e.clientY));
  window.addEventListener('mouseup', up);
  // スワイプした時はボタンを押したことにしない
  sheet.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  $('sheet-handle').addEventListener('click', () => setSheetCollapsed(!cfg.sheetCollapsed));
  sheet.querySelector('.sheet-row1').addEventListener('click', () => { if (cfg.sheetCollapsed) setSheetCollapsed(false); });
  setSheetCollapsed(cfg.sheetCollapsed);
})();

$('btn-start').onclick = () => start(false);
$('btn-sim').onclick = () => start(true);
$('btn-settings').onclick = openSettings;
$('btn-settings2').onclick = openSettings;
// 終了は2回押し（走行中に隣の「設定」と押し間違えて案内が止まらないように）
$('btn-stop').onclick = () => {
  const b = $('btn-stop');
  if (b.classList.contains('armed')) { clearTimeout(b._t); b.classList.remove('armed'); b.lastElementChild.textContent = '終了'; stop(); return; }
  b.classList.add('armed'); b.lastElementChild.textContent = 'もう一度';
  b._t = setTimeout(() => { b.classList.remove('armed'); b.lastElementChild.textContent = '終了'; }, 3000);
};
$('btn-ride').onclick = toggleRide;
// 手上げのエリアの表示・非表示（初期は表示）
const setHail = (on) => {
  cfg.hailOn = on;
  for (const id of ['hail-band', 'hail-hand']) if (map.getLayer && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  $('btn-hail').classList.toggle('on', on);
  drawHail.key = null; drawHail();
};
$('btn-hail').onclick = () => { setHail(cfg.hailOn === false); save(); };
$('btn-hail').classList.toggle('on', cfg.hailOn !== false);
// タクシー乗り場の表示・非表示（初期は表示）
const setStops = (on) => {
  cfg.stopsOn = on;
  for (const id of ['stops-taxi']) if (map.getLayer && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  $('btn-stops').classList.toggle('on', on);
};
$('btn-stops').onclick = () => { setStops(cfg.stopsOn === false); save(); };
$('btn-stops').classList.toggle('on', cfg.stopsOn !== false);
$('btn-heat').onclick = () => {
  if (!map.getLayer('heat')) return;
  const on = map.getLayoutProperty('heat', 'visibility') !== 'visible';
  map.setLayoutProperty('heat', 'visibility', on ? 'visible' : 'none');
  $('btn-heat').classList.toggle('on', on);
};
$('recenter').onclick = () => { setFollow(true); render(); };

syncDemand();
demand.update(demandTime(), 1);
renderStart();
loadEventFeed().then((got) => { if (got) { syncDemand(); demand.update(demandTime()); refreshHeat(); renderStart(); } });
if (mapError) $('spot-info').textContent = `地図を表示できません（${mapError}）。案内と音声は使えます`;

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// デバッグ用
loadRail();
window.__navi = { nav, demand, cfg, get map() { return map; } };
