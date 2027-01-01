// 需要エンジン：時間帯・曜日・天気・鉄道・登録地点・タクシーアナライザの乗車実績から需要エリアを算出（イベントは使わない）
// （乗車の記録はタクシーアナライザで行い、このアプリは記録したデータに基づいて案内するだけ）
import { haversine, bearing, angleDiff, pointAt } from './geo.js?v=97';
import { P, BASE, CAT_JA, timeFactor, weatherFactor, poiWeight } from './poi.js?v=97';
export { CAT_JA };
import { isOffDay, isPreOffNight, isNight, serviceDay, socialCalendar, dayCalendar } from './calendar.js?v=97';
import { activeVenues, VENUES } from './events.js?v=97';
import { returnWeight, LIFE_JA } from './life.js?v=97';
import { HAIL_STREETS, streetAt, streetDemand, streetPoints } from './streets.js?v=97';
import { seasonSpotsAt, weatherBoost, rainPeriphery, rainFare } from './season.js?v=97';
import { calibFactor } from './calib.js?v=97';
import { TodayLearner } from './today.js?v=97';
import { waitZone } from './dispatch.js?v=97';
import { DEFAULT_PARAMS, POI_HS, dropsToXY, poiActivity, prep, localCounts, timeWeight, nowInfo, nightShares, calWeight, regionHists, regionFactor, regionBlend, spotsToXY, SpatialGrid, ageWeight, adaptFactors, AD } from './model.js?v=97';

const CELL_LAT = 0.004, CELL_LNG = 0.005; // 約450m四方
export const cellKey = (p) => `${Math.floor(p[1] / CELL_LAT)}:${Math.floor(p[0] / CELL_LNG)}`;

// ===== 行き先の選び方（需要の高さ優先）の根拠 =====
// 空車の目的は「次のお客様を早く・高い運賃で乗せる」こと。タクシーの巡回先の推薦の研究では、
// 行き先までの移動の手間と、そこで乗車が見つかる見込みを合わせて、空車の時間・距離あたりの期待収入が最大の所を選ぶ
// （Ge ほか KDD 2010、Yuan ほか UbiComp 2011「T-Finder」、Powell ほか SSTD 2011、Qu ほか KDD 2014）。
// ここでは 期待収入 ÷（行き先までの時間 ＋ そこで乗車が見つかるまでの時間）で比べる
//   ・行き先までの時間：直線距離 × 道路の迂回係数1.3（Ballou ほか 2002）÷ 市街地の平均速度 20km/h。後ろの行き先はUターンの分だけ遠い扱い
//   ・乗車が見つかるまでの時間：乗車をポアソン過程とみなすと平均 1/λ。λ は需要の密度に比例するとして、
//     営業ログの「空車の時間あたりの乗車数」で目盛りを合わせる（需要が中くらいのエリアで 1/その数）
//   ・期待収入：そのエリアで乗せた時の運賃の平均（件数が少ない所は全体の平均に寄せる）
// イベントの前に、会場まで乗せた乗車1件を何件分の需要と見るか（仮の値。会場まで乗せた乗車がイベントのある日にどれだけ増えるかは、
// 過去のイベント情報が残っていないので、まだ営業ログからは推定できない）
export const EVENT_W = 2;
const VENUE_NAME = (k) => (VENUES[k] ? VENUES[k].name : k);
export const CIRCUITY = 1.3;
export const SPEED_KMH = 20;
// エリア a へ effM（m）走って向かう時の、空車の時間あたりの期待収入（運賃は平均を1とした比）
export function expectedRevenueRate(a, effM, searchMin, refDens) {
  const dens = Math.max(1e-9, a.dens || a.score * a.score);
  const search = Math.min(600, searchMin * (refDens / dens));
  return (a.fare || 1) / (travelMinutes(effM) + search);
}
// ===== ルートに沿った手上げの需要 =====
// step（m）ごとに、手上げの需要の倍率 ratio を調べ、1以上を level 1、l2 以上を level 2 として区間にまとめる。
// 続いている区間（ひとかたまり）ごとに一番高い所を peak にする（手のマークを置く所）
// ratioAt(point) → 倍率。戻り値：{ segs: [{ from, to, level }], peaks: [{ at, point, ratio }] }（at はルート上の距離）
export function routeHailSegments(route, ratioAt, from = 0, step = 40, l2 = 2) {
  const segs = [], peaks = [];
  let seg = null, run = null;
  for (let a = Math.max(0, from); a <= route.length + step / 2; a += step) {
    const at = Math.min(a, route.length), pt = pointAt(route, at).point;
    const r = ratioAt(pt), level = r >= l2 ? 2 : r >= 1 ? 1 : 0;
    if (seg && seg.level === level) seg.to = at;
    else { if (seg) { seg.to = Math.max(seg.from, at - step / 2); if (seg.level) segs.push(seg); } seg = { from: Math.max(0, at - step / 2), to: at, level }; }
    if (level) { if (!run || r > run.ratio) run = { at, point: pt, ratio: r }; }
    else if (run) { peaks.push(run); run = null; }
    if (at >= route.length) break;
  }
  if (seg && seg.level) segs.push(seg);
  if (run) peaks.push(run);
  return { segs, peaks };
}

// ===== ツアー（1回のルートで通る複数のエリア）の評価：再生報酬定理 × ポアソン過程 =====
// 空車で走り始めてから次のお客様を乗せるまでを1サイクルとすると、長い目で見た時間あたりの収入は
//   E[1サイクルの収入] ÷ E[1サイクルの時間]（再生報酬定理。Ross『確率モデル入門』）
// エリア i を通り抜ける間（dwell 分）に乗車が見つかる確率は、乗車をポアソン過程（1分あたり λ_i = 1/探す時間）とみなすと
//   p_i = 1 − e^(−λ_i · dwell)
// 途中のエリアで乗せられなかった時だけ次へ進み、最後のエリアでは乗せるまで回る（平均 1/λ）とすると、S を「まだ乗せていない確率」として
//   E[収入] = Σ_{i<k} S_{i−1} p_i f_i ＋ S_{k−1} f_k
//   E[時間] = Σ_i S_{i−1} 移動_i ＋ S_{k−1} / λ_k
// （通り抜ける時間は移動の中に入っているので、別には足さない）
// エリアが1つの時は f ÷（移動 ＋ 探す時間）になり、expectedRevenueRate と同じ
export const BG_SHARE = 0.2;
export const STREET_W = 0.6, STREET_GAIN = 1.5, STREET_AREA_MIN = 0.6;
export const HOME_PROGRESS_M = 300; // 拠点に向かって帰りながら：行き先は今より300m以上、拠点に近づく所だけ
export const SEASON_W = 1.0; // 季節の需要（初詣・ルミナリエ）：ほかの需要の中央値の何倍か（地点ごとの w を掛ける） // よく手上げがある通り：80mごとにほかの需要の中央値の0.6倍を足す。通りを走る間の乗車の起きやすさは最大2.5倍
export const HOT_RIDES = 1.5, HOT2 = 3, HOT_HS = 120; // ルートに色を付ける：流しの乗車が近く（約120m。市街地の1ブロックほど）に1.5件分以上（濃くするのは3件分以上）
export const PASS_MIN = 1.5; // 1つのエリア（約450m）を通り抜ける時間（分）。市街地 20km/h で約1.4分
export const passProb = (searchMin, passMin = PASS_MIN) => 1 - Math.exp(-passMin / Math.max(0.1, searchMin));
// stops：[{ legMin（前の所からの移動の分）, searchMin（そのエリアで乗車が見つかるまでの平均の分）, fare（運賃の比） }]
export function tourRate(stops, passMin = PASS_MIN) {
  let S = 1, ER = 0, ET = 0;
  stops.forEach((s, i) => {
    ET += S * s.legMin;
    if (i < stops.length - 1) {
      const p = passProb(s.searchMin, passMin);
      ER += S * p * (s.fare || 1);
      S *= 1 - p;
    } else {
      ER += S * (s.fare || 1);
      ET += S * Math.min(600, s.searchMin);
    }
  });
  return ET > 0 ? ER / ET : 0;
}
// 決めた時間（分）のうちに、このエリアで乗せられる確率（ポアソン過程）：1 − e^(−t/探す時間)
export const pickupWithin = (searchMin, t) => 1 - Math.exp(-t / Math.max(0.1, searchMin));

export const travelMinutes = (effM) => (effM * CIRCUITY) / ((SPEED_KMH * 1000) / 60);

const cellCenter = (key) => {
  const [a, b] = key.split(':').map(Number);
  return [(b + 0.5) * CELL_LNG, (a + 0.5) * CELL_LAT];
};

// 最短距離モードの点数：走る距離 effM（m）が短いほど高い。需要の比率 share（0〜1）は1割5分だけ効かせる
export const nearestUtility = (effM, share) => (0.85 + 0.15 * share) / (effM + 200);

export class DemandEngine {
  static streetAreas = true; // よく手上げがある通りを、その時刻・曜日に需要がありそうなら行き先の候補にもする
  static useStreets = true; // テストでは、地点の並びだけで確かめるために切る
  constructor() {
    this.spots = []; // {id,name,lng,lat,cat}
    this.csvRides = []; // タクシーアナライザの乗車実績 {lng,lat,t,name,fare}
    this.model = null; // 営業ログの交差検証で選んだ需要モデルの設定（js/model.js の fitModel）
    this.poiSpots = []; // 営業ログの需要に混ぜる、街の地点（駅・ホテル・病院・繁華街・商業施設・登録地点）
    this.rideDV = null; // 乗車ごとの降ろした先の価値（円。csvRides と同じ順。js/dropvalue.js）。運賃の見込みに足す
    this.dropRides = []; // 営業ログで降ろした場所（施設名のあるもの）{lng,lat,t,cat,name}。お客様の1日の見込みに使う
    this.eventRides = []; // 営業ログで降車地がイベント会場だった乗車（乗り場からの乗車は除く）{lng,lat,name,venue}
    this.eventFeed = []; // イベント情報（taxi-analyzer/events.json の events）
    this.activeEvents = {}; // 今イベントの前の需要がある会場 { key: { w, events } }
    this.eventWin = null; // 会場へ向かうお客様を乗せる時間帯（営業ログから。js/events.js の learnWindow）
    this.searchMin = 30;
    this.meanFare = 0;
    this.social = null; // 今の暮らしのリズム（休みの前の夜・社会の暦） // 需要が中くらいのエリアで、乗車が見つかるまでの平均の時間（分）。営業ログの空車の時間から
    this.weather = 'clear'; // clear | rain | heavy
    this.temp = null; // 体感温度（℃）。暑さ・寒さで歩くのをやめてタクシーに乗る（js/season.js）
    this._wx = 1; // 雨・暑さ・寒さで乗車が見つかりやすくなる倍率
    this.railDisruption = false;
    this.railStations = null; // 乱れている路線の駅 → 倍率（js/rail.js）
    this.searchByTime = null; // 時間帯ごとの乗車の起きやすさ（1時間あたり。model.js の pickupRateByTime）。あれば searchMin を時刻で変える
    this.hailRel = null; // 時間帯ごとの手上げの起きやすさ（1日の一番高い時を1）。よく手上げがある通りの時間の傾向に使う
    this.hailStreets = DemandEngine.useStreets; // よく手上げがある通り（乗務員の経験。js/streets.js）を需要に入れる
    this.calibStats = null; // 見込みと実際の乗車の答え合わせ（エリアごと。js/calib.js）
    this.today = new TodayLearner(); // 今日の営業の空振り・乗車から学ぶ（js/today.js）
    this.dispatchRides = []; // 営業ログの配車の乗車（アプリ配車・無線）。配車を待つ走り方に使う（js/dispatch.js）
    this.dispatchRate = null; // 時間帯ごとの、空車で走った時間あたりの配車の数（model.js の pickupRateByTime）
    this.areas = new Map(); // key -> {key, center, name, score, raw}
    this.visited = new Map(); // key -> { t: 回った時刻, c: 中心 }
  }

  // 需要エリアを再計算（EMA で平滑化して急変を防ぐ）
  update(now = new Date(), alpha = 0.35) {
    const raw = new Map();
    this._now = now; this._off = isOffDay(now);
    // 乗車まで（需要が中くらいのエリア）の時間：その時間帯の、空車で走った時間あたりの乗車から
    if (this.searchByTime) { const r = this.searchByTime(now); if (r > 0) this.searchMin = Math.min(300, Math.max(3, 60 / r)); }
    // 今の暮らしのリズム（候補のエリアの画面で見せる。乗車実績がある時は下で、営業ログで確かめた設定に合わせて上書き）
    const sc = socialCalendar(now);
    const dcal = dayCalendar(now);
    this.social = { pre: isPreOffNight(now), cal: sc ? sc.label : dcal ? dcal.label : null, dow: false };
    // why：なぜ需要があるか（候補のエリアの画面で見せる）。src は出どころごとの需要の合計
    // 雨・暑さ・寒さ（js/season.js）：乗車が見つかるまでの時間が短くなる。雨のラッシュ以外は郊外の需要が減る
    this._wx = weatherBoost(this.weather, this.temp, now);
    const add = (p, v, name, w, src = 'other') => {
      v *= rainPeriphery(p, this.weather, now);
      const k = cellKey(p);
      let a = raw.get(k);
      if (!a) { a = { score: 0, name: null, nameW: -1, pts: [], why: { src: {} } }; raw.set(k, a); }
      a.score += v;
      a.pts.push([p, v]);
      a.why.src[src] = (a.why.src[src] || 0) + v;
      if (name && w > a.nameW) { a.name = name; a.nameW = w; }
      return a;
    };
    for (const s of this.spots) {
      const v = poiWeight(s, now, this.weather, this.railDisruption || this.railStations);
      const a = s.name ? add([s.lng, s.lat], v, s.name, BASE[s.cat] || 0.3, 'spot') : add([s.lng, s.lat], v, s.cat === 'nightlife' ? '繁華街' : CAT_JA[s.cat], 0.01, 'spot');
      const cats = a.why.cats || (a.why.cats = {});
      cats[s.cat] = (cats[s.cat] || 0) + 1;
      if (s.cat === 'custom') (a.why.places || (a.why.places = new Set())).add(s.name || '登録地点');
    }
    // タクシーアナライザの乗車実績：カーネル密度推定（場所・時刻、経験ベイズの縮小つき。js/model.js）
    // 設定は営業ログの交差検証で選んだもの（読み込んでいなければ初期値）。乗車のあった場所だけを行き先の候補にし、
    // その場所の需要は、まわり（幅 hs）の乗車も含めた密度で見る
    if (!this.csvRides.length) this.kde = null;
    if (this.csvRides.length) {
      const prm = (this.model && this.model.params) || DEFAULT_PARAMS;
      const { P, nLoc, nShare, origin, RH } = this.rideCache(prm.hs);
      const K2 = prm.K2 ?? DEFAULT_PARAMS.K2;
      const nw = nowInfo(now);
      const calOn = prm.cal ?? DEFAULT_PARAMS.cal;
      // 地区の時刻の傾向（1回だけの場所も、まわりの地区で乗せた時刻の傾向を借りる）
      const w = P.map((r, i) => timeWeight(r, nw, prm.st, nLoc[i] / (nLoc[i] + prm.K), prm.dayPen, prm.dowPen ?? DEFAULT_PARAMS.dowPen, prm.pre ?? DEFAULT_PARAMS.pre,
        K2 ? regionBlend(RH.cnt[i], K2, regionFactor(RH.hist, RH.cnt, i, nw.tod, prm.st)) : 1)
        * calWeight(nShare[i], nw.cal, calOn) * ageWeight(Math.max(0, now - this.csvRides[i].t), prm.tau ?? DEFAULT_PARAMS.tau)); // 古さの効き方は営業ログで選んだもの（初期は200日）
      // その地点の需要を細かく（エリアの区切りではなく、乗車の位置から幅 hs で）調べるための値。ルート上の手上げの色付けに使う
      // 適応的な幅（乗車の多い所は狭く。営業ログの交差検証で選んだ時だけ。js/model.js の adaptFactors）
      const ad = prm.ad || 0, F = ad ? this.adaptCache(nLoc, ad) : null;
      this.kde = { P, w, hs: prm.hs, origin, g: null, F };
      // 「流しで何度も乗せた所」かを数える重み（1件は最大1件）：今の時刻の前後（幅 st）の乗車は1件、時刻が離れた乗車も0.3件
      this.kde.g = P.map((r) => { const md = Math.abs(r.tod - nw.tod) % 1440, dm = Math.min(md, 1440 - md); return 0.3 + 0.7 * Math.exp(-(dm * dm) / (2 * prm.st * prm.st)); });
      // 今の暮らしのリズム（候補のエリアの画面で見せる）
      this.social = { pre: (prm.pre ?? DEFAULT_PARAMS.pre) && nw.type3 === 'pre', cal: calOn && nw.cal ? nw.cal.label : this.poiSpots.length && dcal ? dcal.label : null, dow: (prm.dowPen ?? DEFAULT_PARAMS.dowPen) > 0 };
      const cells = new Map();
      this.csvRides.forEach((p, i) => {
        const k = cellKey([p.lng, p.lat]);
        let c = cells.get(k);
        if (!c) { c = { x: 0, y: 0, sw: 0, name: null, nameW: -1, n: 0, night: 0, street: 0 }; cells.set(k, c); }
        c.n++; c.night += nShare[i];
        if (!p.app && (p.kind === '流し' || !p.kind)) c.street++; // 手上げ（流し）の乗車
        const v = w[i] + 1e-6;
        c.x += P[i].x * v; c.y += P[i].y * v; c.sw += v;
        if (p.name && v > c.nameW) { c.name = p.name; c.nameW = v; }
      });
      const fares = P.filter((r) => r.fare > 0).map((r) => r.fare);
      const meanFare = fares.length ? fares.reduce((x, y) => x + y, 0) / fares.length : 0;
      this.meanFare = meanFare; // 運賃の平均（円）。候補のエリアの画面で、期待収入を円で見せる
      const hs = prm.hs, lim = (4 * hs * (F ? AD.HI : 1)) ** 2;
      const DVs = this.rideDV && this.rideDV.length === P.length ? this.rideDV : null;
      // 街の成り立ち（駅・ホテル・病院・繁華街・商業施設・登録地点）を混ぜる：密度 = (1 − λ) × 乗車 ＋ λ × 街の成り立ち（混合モデル。λ は交差検証で選ぶ）
      const lam = this.poiSpots.length ? prm.lam ?? DEFAULT_PARAMS.lam : 0;
      // お客様の1日（降ろした場所の次の需要）：密度 = (1 − λ − μ) × 乗車 ＋ λ × 街の成り立ち ＋ μ × お客様の1日
      const mu = this.dropRides.length ? prm.mu ?? DEFAULT_PARAMS.mu : 0;
      // 目盛り：乗車の1日の平均の強さ（件数）。街・お客様の1日は「その時刻の強さ a（1日の平均を1）」を掛けて足す（時刻で変わる混ぜ方。model.js の mixDensity と同じ）
      const scale = P.length * 2 * Math.PI * hs * hs;
      const SXY = lam ? this.poiCache(origin) : null;
      let Vtot = 0;
      const vS = SXY ? SXY.map((q) => { const v = poiWeight(q.s, now, this.weather, this.railDisruption || this.railStations); Vtot += v; return v; }) : null;
      const aP = SXY ? poiActivity(SXY, now, Vtot) : 0; // 街の需要の、その時刻の強さ（天気・鉄道の乱れも入る）
      const hp = POI_HS, limP = (4 * hp) ** 2;
      const poiAt = (cx, cy) => {
        if (!SXY || !Vtot) return 0;
        let v = 0;
        SXY.grid.near(cx, cy, (i) => { const dx = cx - SXY[i].x, dy = cy - SXY[i].y, d2 = dx * dx + dy * dy; if (d2 < limP) v += vS[i] * Math.exp(-d2 / (2 * hp * hp)); });
        return v / (Vtot * 2 * Math.PI * hp * hp);
      };
      const DXY = mu ? this.dropCache(origin) : null;
      let Ltot = 0;
      const nowTod = now.getHours() * 60 + now.getMinutes();
      const vD = DXY ? DXY.map((d) => { const v = returnWeight(d.tod, d.cat, nowTod, this._off); Ltot += v; return v; }) : null;
      const aL = DXY && DXY.length ? (24 * Ltot) / DXY.length : 0; // お客様の1日の、その時刻の強さ
      const lifeAt = (cx, cy, info) => {
        if (!DXY || !Ltot) return 0;
        let v = 0;
        DXY.grid.near(cx, cy, (i) => {
          const dx = cx - DXY[i].x, dy = cy - DXY[i].y, d2 = dx * dx + dy * dy;
          if (d2 >= limP) return;
          const k = vD[i] * Math.exp(-d2 / (2 * hp * hp));
          v += k;
          if (info && d2 < hp * hp * 4) { info.n++; info.cats[DXY[i].cat] = (info.cats[DXY[i].cat] || 0) + 1; if (k > info.bestK) { info.bestK = k; info.cat = DXY[i].cat; info.name = DXY[i].d.name; info.tod = DXY[i].tod; } }
        });
        return v / (Ltot * 2 * Math.PI * hp * hp);
      };
      if (DXY) DXY.forEach((d, i) => {
        if (!vD[i]) return;
        const k = cellKey([d.d.lng, d.d.lat]);
        let c = cells.get(k);
        if (!c) { c = { x: 0, y: 0, sw: 0, name: null, nameW: -1, n: 0, night: 0, street: 0, poiOnly: true, cats: {} }; cells.set(k, c); }
        if (c.poiOnly) { c.x += d.x * vD[i]; c.y += d.y * vD[i]; c.sw += vD[i]; if (d.d.name && vD[i] > c.nameW) { c.name = d.d.name; c.nameW = vD[i]; } }
      });
      // 候補の場所：乗車のあったマス（重心）と、街の地点のあるマス（重み付きの重心）
      if (SXY) SXY.forEach((q, i) => {
        if (!vS[i]) return;
        const k = cellKey([q.s.lng, q.s.lat]);
        let c = cells.get(k);
        if (!c) { c = { x: 0, y: 0, sw: 0, name: null, nameW: -1, n: 0, night: 0, street: 0, poiOnly: true, cats: {} }; cells.set(k, c); }
        if (c.poiOnly) { c.x += q.x * vS[i]; c.y += q.y * vS[i]; c.sw += vS[i]; }
        (c.cats || (c.cats = {}))[q.s.cat] = (c.cats[q.s.cat] || 0) + 1;
        const nm = q.s.name || (q.s.cat === 'nightlife' ? '繁華街' : CAT_JA[q.s.cat]);
        if (c.poiOnly && vS[i] > c.nameW) { c.name = nm; c.nameW = vS[i]; }
      });
      for (const [k, c] of cells) {
        const cx = c.x / c.sw, cy = c.y / c.sw;
        let dens = 0, fw = 0, fs = 0, flat = 0, near = 0;
        for (let j = 0; j < P.length; j++) {
          const dx = cx - P[j].x, dy = cy - P[j].y, d2 = dx * dx + dy * dy;
          if (d2 >= lim) continue;
          // 適応的な幅の時は、幅 h_j のカーネルを幅 hs と同じ目盛りに（h_j が狭いほど高く尖る）
          const hj = F ? hs * F[j] : hs;
          if (F && d2 >= 16 * hj * hj) continue;
          const kk = F ? Math.exp(-d2 / (2 * hj * hj)) / (F[j] * F[j]) : Math.exp(-d2 / (2 * hs * hs)), kw = w[j] * kk;
          dens += kw; flat += kk; // flat：時刻・曜日を問わない密度（今の時間帯が普段の何倍かを見る）
          if (d2 <= hs * hs * 4) near++;
          if (P[j].fare > 0) { fw += kw; fs += kw * (P[j].fare + (DVs ? DVs[j] : 0)); } // 降ろした先まで含めた価値
        }
        const info = { n: 0, cats: {}, bestK: 0, cat: null, name: null, tod: null };
        const rideD = (1 - lam - mu) * dens, poiD = lam ? lam * aP * poiAt(cx, cy) * scale : 0, lifeD = mu ? mu * aL * lifeAt(cx, cy, info) * scale : 0;
        if (rideD + poiD + lifeD <= 1e-9) continue;
        const center = [origin[0] + cx / (111320 * Math.cos((origin[1] * Math.PI) / 180)), origin[1] + cy / 110540];
        const ra = add(center, rideD + poiD + lifeD, c.name || '乗車実績', c.name ? 0.5 + rideD + poiD + lifeD : 0.005, 'ride');
        if (poiD > 0) { ra.why.src.ride -= poiD; ra.why.src.spot = (ra.why.src.spot || 0) + poiD; } // 内訳：乗車・街の成り立ち・お客様の1日
        if (lifeD > 0) { ra.why.src.ride -= lifeD; ra.why.src.life = (ra.why.src.life || 0) + lifeD; ra.why.life = { n: info.n, cat: info.cat, name: info.name, tod: info.tod }; }
        if (c.n) ra.why.rides = { n: c.n, street: c.street / c.n, near, hs, timeX: flat > 0 ? dens / flat : 1, night: c.night / c.n, cal: calOn && nw.cal ? calWeight(c.night / c.n, nw.cal, 1) : 1 };
        if (c.cats) ra.why.cats = { ...(ra.why.cats || {}), ...c.cats };
        // 期待運賃：件数が少ない所は全体の平均に寄せる（乗車2件分）
        if (meanFare > 0) ra.fare = Math.max(0.2, (fs + 2 * meanFare) / (fw + 2) / meanFare);
      }
      this.lam = lam; this.mu = mu;
    }

    // イベントの前：会場へ向かうお客様を、営業ログで実際に会場まで乗せた乗車の乗車地（よく乗せた場所）で見込む
    // 1件の乗車を EVENT_W 件分として数える（会場の大きさ・開演までの時間帯で増減）。同じ会場への乗車を重く、別の会場への乗車も3割
    this.activeEvents = activeVenues(this.eventFeed, now, this.eventWin || undefined);
    if (this.eventRides.length && Object.keys(this.activeEvents).length) {
      const keys = Object.keys(this.activeEvents);
      for (const r of this.eventRides) {
        let v = 0;
        for (const k of keys) v = Math.max(v, this.activeEvents[k].w * (r.venue === k ? 1 : 0.3));
        if (v <= 0) continue;
        const a = add([r.lng, r.lat], EVENT_W * v, r.name || 'イベント前の乗車地', 1 + v, 'event');
        if (r.venue in this.activeEvents) a.event = VENUE_NAME(r.venue);
        else if (!a.event) a.event = VENUE_NAME(keys[0]);
        const ev = a.why.event || (a.why.event = { rides: 0, venues: new Set(), titles: new Set() });
        ev.rides++;
        ev.venues.add(VENUE_NAME(r.venue));
        for (const k of keys) if (r.venue === k) this.activeEvents[k].events.forEach((t) => ev.titles.add(t));
      }
    }

    // よく手上げがある通り（乗務員の経験）：その時刻・曜日（平日／休日）の手上げの強さが STREET_AREA_MIN 以上の時だけ、
    // 通りに沿って80mごとに需要（ほかの需要の中央値の STREET_W 倍×強さ）を足し、行き先の候補にする。
    // 弱い時間・曜日は行き先にはせず、ルートが通る部分だけ（乗車の起きやすさ・手上げの帯）に効かせる
    if (this.hailStreets && DemandEngine.streetAreas) {
      const vals = [...raw.values()].map((a) => a.score).sort((x, y) => x - y);
      const med = vals.length ? vals[vals.length >> 1] : 1;
      for (const st of HAIL_STREETS) {
        const g = streetDemand(st, now, this._off, this.hailRel);
        if (g < STREET_AREA_MIN) continue;
        for (const p of streetPoints(st)) {
          const a = add(p, STREET_W * g * med, st.name.replace(/（.*$/, ''), 0.3, 'street');
          (a.why.streets || (a.why.streets = new Set())).add(st.name);
        }
      }
    }

    // 季節の需要（初詣・ルミナリエなど。js/season.js）：その時期・時刻だけ、ほかの需要の中央値の w 倍を足す
    const ss = seasonSpotsAt(now);
    if (ss.length) {
      const vals = [...raw.values()].map((a) => a.score).sort((x, y) => x - y);
      const med = vals.length ? vals[vals.length >> 1] : 1;
      for (const { s, f } of ss) {
        const a = add([s.lng, s.lat], SEASON_W * f * s.w * med, s.name, 2 + f, 'season');
        (a.why.season || (a.why.season = new Set())).add(s.name);
      }
    }

    const next = new Map();
    const keys = new Set([...raw.keys(), ...this.areas.keys()]);
    for (const k of keys) {
      const r = raw.get(k);
      // 見込みと実際の乗車の差で調整（記録が2日以上あるエリアだけ。js/calib.js）
      const cf = r ? calibFactor(this.calibStats, k) : 1;
      if (cf !== 1) { r.score *= cf; r.why.calib = { f: cf, ...this.calibStats[k] }; }
      // 今日の営業：空車で回っても乗せられなかったエリアは弱く、乗せたエリアは少し強く（js/today.js）
      const tf = r && this.today ? this.today.factor(k, now.getTime ? now.getTime() : now) : 1;
      if (tf !== 1) { r.score *= tf; r.why.today = this.today.info(k, now.getTime ? now.getTime() : now); }
      const prev = this.areas.get(k);
      const target = r ? Math.sqrt(r.score) : 0; // 大きな集積を少し抑える
      const score = prev ? prev.score + alpha * (target - prev.score) : target;
      if (score < 0.02) continue;
      // 重心（需要の重み付き）を目的地にする
      let center = prev ? prev.center : cellCenter(k);
      if (r) {
        let sw = 0, x = 0, y = 0;
        for (const [p, v] of r.pts) { x += p[0] * v; y += p[1] * v; sw += v; }
        if (sw > 0) center = [x / sw, y / sw];
      }
      const dens = r ? r.score : prev && prev.dens ? prev.dens * (1 - alpha) : score * score;
      next.set(k, { key: k, center, score, dens, why: r ? r.why : null, event: r && r.event ? r.event : null, fare: (r && r.fare) || (prev && prev.fare) || 1, name: (r && r.name) || (prev && prev.name) || null });
    }
    this.areas = next;
    return next;
  }

  // 適応的な幅の倍率（乗車・幅・ad が変わった時だけ計算し直す）
  adaptCache(nLoc, ad) {
    const c = this._ac;
    if (c && c.nLoc === nLoc && c.ad === ad) return c.F;
    this._ac = { nLoc, ad, F: adaptFactors(nLoc, ad) };
    return this._ac.F;
  }

  // 降ろした場所の平面の座標と格子（降車が変わった時だけ作り直す）
  dropCache(origin) {
    const c = this._dc;
    if (c && c.drops === this.dropRides && c.o === origin) return c.xy;
    const xy = dropsToXY(this.dropRides, origin);
    xy.grid = new SpatialGrid(xy, 4 * POI_HS);
    this._dc = { drops: this.dropRides, o: origin, xy };
    return xy;
  }

  // 街の地点の平面の座標と格子（地点が変わった時だけ作り直す）
  poiCache(origin) {
    const c = this._pc;
    if (c && c.spots === this.poiSpots && c.o === origin) return c.xy;
    const xy = spotsToXY(this.poiSpots, origin);
    xy.grid = new SpatialGrid(xy, 4 * POI_HS);
    this._pc = { spots: this.poiSpots, o: origin, xy };
    return xy;
  }

  // 乗車実績の計算用の値（乗車が変わった時・場所の幅が変わった時だけ計算し直す）
  rideCache(hs) {
    const c = this._rc;
    if (c && c.rides === this.csvRides && c.n === this.csvRides.length && c.hs === hs) return c;
    const origin = [this.csvRides[0].lng, this.csvRides[0].lat];
    const P = prep(this.csvRides, origin);
    this._rc = { rides: this.csvRides, n: this.csvRides.length, hs, P, origin, nLoc: localCounts(P, hs), nShare: nightShares(P, hs), RH: regionHists(P) };
    return this._rc;
  }

  // その地点を走っている時の、1分あたりの乗車の起きやすさ λ（ポアソン過程）。需要が中くらいのエリアで 1/searchMin
  // 需要エリアの無い所も、たまたま手を挙げる人はいるので、中くらいのエリアの BG_SHARE（2割）とみなす（仮の値）
  rateAt(p, refDens = this.refDens()) {
    const a = this.areas.get(cellKey(p));
    const dens = a ? a.dens || a.score * a.score : 0;
    const st = this.hailStreets && this._now ? streetAt(p, this._now, this._off, this.hailRel) : null;
    // 雨・暑さ・寒さの時は乗車が見つかりやすく（_wx）、手上げの通りはさらに（近くで手を挙げる人が増える）
    return (Math.max(dens, BG_SHARE * refDens) / Math.max(1e-9, refDens) / Math.max(0.1, this.searchMin / (this._wx || 1))) * (1 + STREET_GAIN * (st ? st.f : 0) * (this._wx || 1));
  }
  // 答え合わせの倍率（記録する見込みは調整前の値にする）
  calibAt(p) { return calibFactor(this.calibStats, cellKey(p)); }
  // 今日の営業の倍率（今日の分を学ぶ時は、この倍率を入れない見込みで数える）
  todayAt(p, t = Date.now()) { return this.today ? this.today.factor(cellKey(p), t) : 1; }
  // 運賃の見込み（平均を1とした比）。雨の日はショート（近距離）が多いので短め
  fareAt(p) { const a = this.areas.get(cellKey(p)); return ((a && a.fare) || 1) * rainFare(this.weather); }

  // 地点 p（[lng, lat]。x, y を渡せば平面のメートル座標）の需要：乗車の位置から幅 hs のガウスカーネルで、今の時刻の重みを掛けて足す
  kdeAt(p, x = null, y = null, hs = null, wts = null) {
    const k = this.kde;
    if (!k) return 0;
    hs = hs || k.hs;
    const W = wts || k.w;
    if (p) { x = (p[0] - k.origin[0]) * 111320 * Math.cos((k.origin[1] * Math.PI) / 180); y = (p[1] - k.origin[1]) * 110540; }
    const F = k.F && hs === k.hs ? k.F : null; // 適応的な幅（需要の幅と同じ時だけ）
    const lim = (3 * hs * (F ? AD.HI : 1)) ** 2;
    let v = 0;
    for (let j = 0; j < k.P.length; j++) {
      const dx = x - k.P[j].x, dy = y - k.P[j].y, d2 = dx * dx + dy * dy;
      if (d2 >= lim) continue;
      if (F) { const hj = hs * F[j]; if (d2 < 9 * hj * hj) v += (W[j] * Math.exp(-d2 / (2 * hj * hj))) / (F[j] * F[j]); }
      else v += W[j] * Math.exp(-d2 / (2 * hs * hs));
    }
    return v;
  }
  // ルートの色付け用：その地点のまわり（1ブロックほど。HOT_HS）で、今の時刻に近い流しの乗車が何件分あるかを HOT_RIDES 件で割った値
  // 1以上＝「流しで何度も（1.5件分以上）乗せた所」、HOT2/HOT_RIDES 以上＝3件分以上。1件だけ離れてある所は塗らない
  hotRatioAt(p) {
    const k = this.kde;
    // 乗車実績が無い時（任意で設定）は、エリアごとの需要で：中くらいのエリアの2倍以上
    let r = k ? this.kdeAt(p, null, null, Math.min(k.hs, HOT_HS), k.g) / HOT_RIDES : (this.rateAt(p) * this.searchMin) / 2;
    // よく手上げがある通り：その時間帯に強ければ「とても多い」、ふつうなら「多め」
    const st = this.hailStreets && this._now ? streetAt(p, this._now, this._off, this.hailRel) : null;
    if (st && st.f >= 0.25) r = Math.max(r, st.f >= 0.6 ? this.hotLevel2() : 1);
    return r;
  }
  hotLevel2() { return this.kde ? HOT2 / HOT_RIDES : 2; }

  // 需要が中くらいのエリアの密度（乗車が見つかるまでの時間の目盛り）
  refDens() {
    const ds = [...this.areas.values()].map((a) => a.dens || a.score * a.score).sort((x, y) => x - y);
    return ds.length ? ds[ds.length >> 1] : 1;
  }

  markVisited(key, now = Date.now(), center = null) {
    if (!key) return;
    const c = center || (this.areas.get(key) && this.areas.get(key).center) || (this.visited.get(key) && this.visited.get(key).c) || null;
    this.visited.set(key, { t: now, c });
  }

  // 回ってから revisitMin 分以内のエリアの中心
  recentVisited(now, revisitMin) {
    const out = [];
    for (const [k, v] of this.visited) {
      if (now - v.t < revisitMin * 60e3) out.push({ key: k, c: v.c, t: v.t });
      else if (now - v.t > 6 * 3600e3) this.visited.delete(k); // 古い記録は捨てる
    }
    return out;
  }

  // 次の目標エリアを選ぶ
  // from: 出発点, heading: 進行方位, opts.center/radiusM: 営業エリア, opts.exclude: 除外キー
  // strict：回ってから revisitMin 分以内のエリアと、その近く（nearM 以内）は候補にしない（同じ所をぐるぐる回らない）
  //         false なら候補には残し、点数を大きく下げるだけ（他に行き先が無い時の予備）
  // pick：'nearest'＝需要のあるエリア（一番高いエリアの minShare 以上）のうち、近い順（後ろのエリアは遠い扱い）
  //       'demand' ＝需要の高さと距離のかね合い（需要が高ければ少し遠くても選ぶ）
  // 1つのエリアを行き先の候補として評価する（rank と、候補のエリアの画面の explain で同じ判定を使う）
  // skip：候補にしない理由（small＝需要が小さい、excluded＝ルートを計算できなかった、near＝近すぎる、outside＝営業エリアの外、visited＝回ったばかり、
  //       zone＝営業区域（神戸市域交通圏）の外、home＝拠点エリアの外、away＝拠点エリアに近づかない）
  // 拠点エリア（ctx.home。js/zone.js の Shape）：homeMode 'stay' ＝拠点の中だけ。'return' ＝拠点の外にいる間は、拠点に PROGRESS_M 以上
  //   近づくエリアだけを行き先にし、距離は「まっすぐ拠点へ帰るより余分に走る分」で測る（帰り道の途中のエリアは近い扱い）。拠点に着いたら 'stay' と同じ
  evalArea(a, from, heading, ctx) {
    const { center, radiusM, exclude, now, minDistM, revisitMin, nearM, strict, pick, minShare, maxScore, refDens, recent, zone, home, homeMode } = ctx;
    const d = haversine(from, a.center);
    const diff = heading != null ? angleDiff(heading, bearing(from, a.center)) : 0;
    let effM = d * (1 + 0.6 * (diff / 180)); // 後ろの行き先はUターン・回り込みの分だけ遠い扱い
    let homeSkip = null;
    if (home && homeMode && homeMode !== 'off') {
      const hFrom = this.homeDist(home, from), hA = this.homeDist(home, a.center);
      if (homeMode === 'stay' || hFrom === 0) { if (hA > 0) homeSkip = 'home'; } else if (hA > 0 && hA > hFrom - HOME_PROGRESS_M) homeSkip = 'away';
      else effM = Math.max(minDistM || 300, d + hA - hFrom) * (1 + 0.6 * (diff / 180));
    }
    const out = { area: a, dist: d, diff, effM, skip: null, lastMin: null };
    if (zone && !zone.contains(a.center)) out.skip = 'zone'; // 営業区域の外では乗せられない
    else if (homeSkip) out.skip = homeSkip;
    else if (pick === 'nearest' && a.score < maxScore * minShare) out.skip = 'small'; // 需要が小さいエリアは行き先にしない
    else if (exclude.has(a.key)) out.skip = 'excluded';
    else if (d < minDistM) out.skip = 'near';
    else if (center && haversine(center, a.center) > radiusM) out.skip = 'outside';
    if (pick === 'nearest') {
      // 走る距離が短いほど良い。需要は同じくらいの近さの時の決め手に少しだけ
      out.utility = nearestUtility(effM, a.score / (maxScore || 1));
    } else {
      // 空車の時間あたりの期待収入（上の「行き先の選び方の根拠」）
      // 雨・暑さ・寒さの時は乗車が見つかるまでが短い（_wx）ので、遠くへ走る時間が重くなり、近くのエリアが選ばれやすい
      const sm = this.searchMin / (this._wx || 1);
      out.utility = expectedRevenueRate(a, effM, sm, refDens);
      out.travelMin = travelMinutes(effM);
      out.searchMin = Math.min(600, sm * (refDens / Math.max(1e-9, a.dens || a.score * a.score)));
    }
    // 直近に回ったエリア（そのものか、すぐ近く）
    let last = null;
    for (const r of recent) if (r.key === a.key || (r.c && haversine(r.c, a.center) < nearM)) if (!last || r.t > last) last = r.t;
    if (last != null) {
      out.lastMin = Math.round((now - last) / 60e3);
      if (strict) out.skip = out.skip || 'visited';
      else out.utility *= 0.05 + 0.95 * ((now - last) / 60e3 / revisitMin) ** 2;
    }
    return out;
  }

  rankCtx({ center, radiusM = 6000, exclude = new Set(), now = Date.now(), minDistM = 700, revisitMin = 60, nearM = 500, strict = true, pick = 'demand', minShare = 0.25, zone = null, home = null, homeMode = 'off' } = {}) {
    let maxScore = 0;
    for (const a of this.areas.values()) maxScore = Math.max(maxScore, a.score);
    // 拠点エリアを使う時は、巡回を始めた所からの距離（営業エリアの円）では絞らない
    if (home && homeMode && homeMode !== 'off') center = null;
    return { center, radiusM, exclude, now, minDistM, revisitMin, nearM, strict, pick, minShare, maxScore, refDens: this.refDens(), recent: this.recentVisited(now, revisitMin), zone, home, homeMode };
  }

  // 拠点エリアまでの距離（m。中なら0）。エリアの中心は変わらないので覚えておく
  homeDist(home, p) {
    if (!this._hd || this._hd.home !== home) this._hd = { home, m: new Map() };
    const k = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
    let v = this._hd.m.get(k);
    if (v == null) { v = home.dist(p); if (this._hd.m.size > 20000) this._hd.m.clear(); this._hd.m.set(k, v); }
    return v;
  }

  rank(from, heading, opts = {}) {
    const ctx = this.rankCtx(opts);
    const list = [];
    for (const a of this.areas.values()) {
      const e = this.evalArea(a, from, heading, ctx);
      if (!e.skip) list.push(e);
    }
    list.sort((x, y) => y.utility - x.utility);
    // 拠点エリアの外にいて、行ける需要エリアが無い時（需要はGPSのまわりだけ読むので、遠い拠点の中の需要はまだ無い）：拠点エリアそのものへ
    if (!list.length && ctx.home && ctx.homeMode && ctx.homeMode !== 'off' && this.homeDist(ctx.home, from) > 0) {
      const a = this.homeAnchor(ctx.home, from);
      const d = haversine(from, a.center);
      if (d >= (ctx.minDistM || 0) * 0.5) list.push({ area: a, dist: d, diff: 0, effM: d, skip: null, lastMin: null, utility: 1e-6, travelMin: travelMinutes(d), searchMin: this.searchMin });
    }
    return list;
  }

  // 拠点エリアへ向かう行き先：一番近い境い目から、拠点の中心の方へ500m入った所（入れなければ境い目）
  homeAnchor(home, from) {
    const nb = home.nearest(from).point || home.center;
    const c = home.center || nb, d = haversine(nb, c);
    const t = d > 0 ? Math.min(1, 500 / d) : 0;
    let p = [nb[0] + (c[0] - nb[0]) * t, nb[1] + (c[1] - nb[1]) * t];
    if (!home.contains(p)) p = nb;
    return { key: `home:${home.name}`, center: p, score: 0, dens: 0, fare: 1, name: home.name, home: true, why: {} };
  }

  // 候補のエリアの画面用：すべてのエリアを、候補になっているか・なっていない理由・点数つきで返す（点数の高い順）
  explain(from, heading, opts = {}) {
    const ctx = this.rankCtx(opts);
    const list = [...this.areas.values()].map((a) => this.evalArea(a, from, heading, ctx));
    list.sort((x, y) => (!!x.skip - !!y.skip) || y.utility - x.utility);
    return { list, maxScore: ctx.maxScore, refDens: ctx.refDens, pick: ctx.pick };
  }

  utilityOf(key, from, heading, opts) {
    const r = this.rank(from, heading, { ...opts, minDistM: 0 }).find((x) => x.area.key === key);
    return r ? r.utility : 0;
  }

  // 配車を待つ範囲（js/dispatch.js の waitZone）。1分ごとに計算し直す
  waitZoneAt(now = Date.now()) {
    const m = Math.floor(+now / 60e3);
    if (this._wz && this._wz.m === m && this._wz.r === this.dispatchRides) return this._wz.z;
    const z = this.dispatchRides.length ? waitZone(this.dispatchRides, new Date(+now), { rate: this.dispatchRate }) : null;
    this._wz = { m, r: this.dispatchRides, z };
    return z;
  }

  areaName(a) {
    if (a && a.wait) return a.name;
    if (a && a.home) return `拠点エリア（${a.name}）`;
    return a && a.name ? `${a.name}周辺${a.event ? `（${a.event}のイベント前）` : ''}` : '需要エリア';
  }

  level(a) {
    if (!a) return 0;
    let max = 0;
    for (const x of this.areas.values()) max = Math.max(max, x.score);
    return max > 0 ? Math.max(1, Math.round((a.score / max) * 5)) : 0;
  }

  // 手上げのエリア：流し（手を挙げたお客様）で乗せられる見込み。15分そのエリアを回って乗せられる確率（ポアソン過程）
  // 需要のうち、アプリ配車・無線・乗り場の乗車の分は除く（イベント前・駅やホテルなどの需要は、手を挙げる人もいるので含める）
  hailAreas(minutes = 15) {
    const refDens = this.refDens();
    const out = [];
    for (const a of this.areas.values()) {
      const w = a.why || {}, src = w.src || {};
      const dens = a.dens || a.score * a.score;
      const tot = Object.values(src).reduce((x, y) => x + y, 0) || dens;
      const rideShare = (src.ride || 0) / tot, street = w.rides ? w.rides.street : 1;
      const hail = dens * (1 - rideShare * (1 - street));
      if (hail <= 0) continue;
      const search = Math.min(600, this.searchMin * (refDens / Math.max(1e-9, hail)));
      out.push({ area: a, p: 1 - Math.exp(-minutes / search), search });
    }
    return out.sort((x, y) => y.p - x.p);
  }

  heatmapGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: [...this.areas.values()].map((a) => ({
        type: 'Feature',
        properties: { score: a.score },
        geometry: { type: 'Point', coordinates: a.center },
      })),
    };
  }
}
