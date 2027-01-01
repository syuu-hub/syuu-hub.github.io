// 乗車実績からの需要モデル（根拠のある統計の方法で、設定を自分の営業ログから決める）
//
// ■ モデル：乗車は「場所 × 時刻」の上でランダムに起きる（非一様ポアソン過程）と考え、その強さ（乗車密度）を
//   過去の乗車からカーネル密度推定で求める（Silverman 1986）
//   ・場所：ガウスカーネル（幅 hs メートル）
//   ・時刻：1日を円とみなしたガウスカーネル（幅 st 分。23:50 と 0:10 は近い）
//   ・平日／休日（土日・祝日・年末年始）が違う乗車は dayPen だけ弱める
//   ・時刻の傾向の信じ方は経験ベイズの縮小推定：近くの乗車が少ない場所ほど「時刻を問わない平均」に寄せ、
//     多い場所ほど時刻の傾向を使う（重み c = n / (n + K)、n は近くの乗車の数。Efron & Morris 1975 と同じ考え方）
// ■ 設定（hs, st, K, dayPen）は決め打ちせず、営業ログで「1日ずつ抜いて、その日の乗車場所を他の日から当てる」
//   交差検証をして、対数予測スコア（正しい確率予報ほど高くなる、厳密に適正なスコア。Gneiting & Raftery 2007）が
//   一番高い組み合わせを選ぶ
import { isOffDay, isPreOffNight, serviceDay, isNight, socialCalendar } from './calendar.js?v=101';
import { poiWeight } from './poi.js?v=101';
import { returnWeight } from './life.js?v=101';

// 人の暮らしのリズムの要素（営業ログで確かめる。確かめられない時はこの初期値＝理論からの値）
//   dowPen：同じ曜日でない乗車を弱める（人の動きは1週間の周期でくり返す。González ほか 2008、Song ほか 2010）
//   pre：休みの前の夜（金曜・祝前日の夜）を、ふだんの平日の夜と別の種類の日として見る
//   cal：社会の暦（給料日のあと・忘年会・新年会の夜）に、夜に乗せることが多いエリアを高く見る
// lam：街の成り立ち（駅・ホテル・病院・繁華街・商業施設・登録地点）からの見込みを混ぜる割合（混合モデル）
// mu：お客様の1日（降ろした場所の次の需要。life.js）を混ぜる割合
// tau：新しい乗車ほど重く見る（日数。重み e^(−経った日数/tau)。0 は古さを見ない）。街・お客様の好みが少しずつ変わる速さを、営業ログで選ぶ
export const DEFAULT_PARAMS = { hs: 250, st: 60, K: 8, dayPen: 0.5, dowPen: 0.3, pre: 1, cal: 1, K2: 10, lam: 0.3, mu: 0.15, tau: 200, ad: 0 };
// ===== 適応的なカーネル密度推定（Abramson 1982 の平方根の法則）=====
// 乗車の多い所（ホテルの玄関・病院の前など、同じ所で何度も乗せる所）は場所の幅を狭く、まばらな所は広くする。
// 乗車 j の幅 = hs ×（G ÷ 下見の密度_j）^ad。下見の密度は幅 hs の近くの乗車の数（localCounts）、G はその幾何平均。
// ad＝0.5 が Abramson の平方根の法則。幅は hs の AD.LO〜AD.HI 倍に収める。ad＝0 なら今までどおり（固定の幅）
// 営業ログ（2026年10〜12月、流し・アプリ配車182件。その日より前の乗車でその日の乗車を当てる）では、
// 固定の幅で一番良い時（−17.04）より、どの幅でもよく当たった（−16.90〜−16.97。乗車場所に付く確率で約13%高い）
export const AD = { LO: 0.25, HI: 3 };
export const AD_GRID = [0, 0.5];
// 幅の倍率。use(j) が false の乗車は幾何平均に入れない（交差検証で抜いた日）
export function adaptFactors(nLoc, a, use = null) {
  const out = new Float64Array(nLoc.length).fill(1);
  if (!a) return out;
  let s = 0, c = 0;
  for (let j = 0; j < nLoc.length; j++) if (!use || use(j)) { s += Math.log(Math.max(nLoc[j], 1e-9)); c++; }
  const G = c ? Math.exp(s / c) : 1;
  for (let j = 0; j < nLoc.length; j++) out[j] = Math.min(AD.HI, Math.max(AD.LO, Math.pow(G / Math.max(nLoc[j], 1e-9), a)));
  return out;
}
// 幅 h のガウスカーネル（1平方メートルあたりの確率）。4h より遠いと 0
export const kern2 = (d2, h) => (d2 < 16 * h * h ? Math.exp(-d2 / (2 * h * h)) / (2 * Math.PI * h * h) : 0);
export const TAU_GRID = [0, 30, 90, 200, 600];
export const MIN_TAU_DAYS = 21; // 古さの効き方は、営業ログが3週間以上ある時だけ選ぶ（短いと差が出ない）
// 時期の近さの重み（交差検証では、当てる日と使う乗車の日の差。案内では今との差）
export const ageWeight = (dtMs, tau) => (tau ? Math.exp(-Math.abs(dtMs) / 864e5 / tau) : 1);
export const POI_HS = 150; // 街の地点の広がり（m）
export const GRID = { hs: [120, 200, 300, 450, 700], st: [30, 60, 120, 240], K: [1, 3, 8, 20, 60], dayPen: [0, 0.4, 0.8], K2: [0, 3, 10, 30], lam: [0, 0.1, 0.25, 0.5], mu: [0, 0.15, 0.3] };
// ===== 地区の時刻の傾向（階層ベイズ：その場所 → 地区（半径 REGION_M）→ 時刻を問わない、の3段の縮小）=====
// 1回だけ乗せた場所でも、まわりの地区（約800m）で乗せた時刻の傾向を借りる（例：繁華街の地区は夜に多い）。
// 地区の乗車も少なければ「時刻を問わない」に寄せる。重み cR = 地区の件数 / (地区の件数 + K2)。K2 = 0 は使わない
export const REGION_M = 800;
const NB = 48, BIN = 30; // 30分ごと
const binOf = (tod) => Math.min(NB - 1, Math.floor(tod / BIN));
const gTabs = new Map();
// 時刻の幅 st のガウスの、ビンの差 0〜47 の値と、1日の平均
export function gTab(st) {
  if (gTabs.has(st)) return gTabs.get(st);
  const t = new Float64Array(NB);
  for (let d = 0; d < NB; d++) { const m = Math.min(d, NB - d) * BIN; t[d] = Math.exp(-(m * m) / (2 * st * st)); }
  const mean = t.reduce((a, b) => a + b, 0) / NB;
  const o = { t, mean };
  gTabs.set(st, o);
  return o;
}
// 各乗車のまわり（半径 R）の、ほかの乗車の時刻の数（30分ごと）と件数。自分は入れない（その場所の傾向と二重に数えない）
export function regionHists(P, R = REGION_M, grid = new SpatialGrid(P, R)) {
  const hist = new Float32Array(P.length * NB), cnt = new Float64Array(P.length);
  const lim = R * R;
  for (let j = 0; j < P.length; j++) grid.near(P[j].x, P[j].y, (i) => {
    if (i === j) return;
    const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y;
    if (dx * dx + dy * dy <= lim) { hist[j * NB + binOf(P[i].tod)] += 1; cnt[j] += 1; }
  });
  return { hist, cnt };
}
// 地区の時刻の傾向で、今の時刻の重み（1日の平均が1）
export function regionFactor(hist, cnt, j, tod, st, corr = 0, cntSub = 0) {
  const n = cnt[j] - cntSub;
  if (n <= 0) return 1;
  const { t, mean } = gTab(st), b0 = binOf(tod);
  let v = 0;
  for (let b = 0; b < NB; b++) { const h = hist[j * NB + b]; if (h) v += h * t[Math.abs(b - b0)]; }
  return Math.max(0, v - corr) / (n * mean);
}
// 地区の傾向の混ぜ方：B = (1 − cR) + cR × 地区の重み
export const regionBlend = (n, K2, f) => { if (!K2 || n <= 0) return 1; const cR = n / (n + K2); return 1 - cR + cR * f; };
const DAY_MIN = 1440;
const MIN_EVIDENCE = 10; // 暮らしのリズムの要素を営業ログで良い・悪いと決めるのに要る乗車の数
const BG = 0.05; // 予報のうち一様分布に回す割合（初めての場所でも確率0にしない、頑健な混合）

// 乗車 → 計算用（平面のメートル座標、時刻・曜日）
export function prep(rides, origin = null) {
  const o = origin || (rides.length ? [rides[0].lng, rides[0].lat] : [0, 0]);
  const kx = 111320 * Math.cos((o[1] * Math.PI) / 180), ky = 110540;
  return rides.map((r) => {
    const d = new Date(r.t);
    const c = socialCalendar(d);
    return { x: (r.lng - o[0]) * kx, y: (r.lat - o[1]) * ky, ...nowInfo(d), night: isNight(d), cal: c, day: d.toDateString(), fare: r.fare || 0, t: r.t };
  });
}
export const toXY = (p, origin) => [(p[0] - origin[0]) * 111320 * Math.cos((origin[1] * Math.PI) / 180), (p[1] - origin[1]) * 110540];

// 時刻 now における乗車 r の重み（時刻のカーネル × 平日／休日、経験ベイズの縮小つき、1日の平均が1になるよう正規化）
// reg：地区の時刻の傾向（regionBlend。1なら使わない）。その場所の乗車が少ないほど（c が小さいほど）地区の傾向に寄る
export function timeWeight(r, now, st, c, dayPen, dowPen = 0, pre = 0, reg = 1) {
  const md = Math.abs(r.tod - now.tod) % DAY_MIN;
  const dm = Math.min(md, DAY_MIN - md);
  const g = Math.exp(-(dm * dm) / (2 * st * st));
  const mean = Math.min(1, (st * Math.sqrt(2 * Math.PI)) / DAY_MIN); // 時刻カーネルの1日の平均
  const tw = ((1 - c) * reg + c * g) / (1 - c + c * mean);
  // 日の種類：平日・休日（pre なら、休みの前の夜も別の種類）。種類が違えば dayPen、同じ種類でも曜日が違えば dowPen だけ弱める
  const tr = pre ? r.type3 : r.off ? 'off' : 'on', tn = pre ? now.type3 : now.off ? 'off' : 'on';
  if (tr !== tn) return tw * (1 - Math.max(dayPen, dowPen) * c); // 日の種類が違えば、曜日が違うより弱く（少なくとも同じだけ）
  return r.dow === now.dow ? tw : tw * (1 - dowPen * c);
}
export const nowInfo = (date) => {
  const off = isOffDay(date);
  return { tod: date.getHours() * 60 + date.getMinutes(), off, dow: serviceDay(date).getDay(), type3: isPreOffNight(date) ? 'pre' : off ? 'off' : 'on', cal: socialCalendar(date) };
};
// ===== 街の成り立ちからの見込み（混合モデルのもう一方）=====
// 各地点の重み（時刻 t の需要の見込み。poi.js）で、幅 POI_HS のガウスカーネルを足し、確率の密度（1平方メートルあたり）にする
// spotsXY：[{ x, y, s（地点）}]
// 戻り値：{ p：その時刻の場所の確率の密度, a：その時刻の街の需要の強さ（1日の平均を1とした比）}
export function poiDensity(spotsXY, x, y, date, hp = POI_HS) {
  let tot = 0, v = 0;
  const lim = (4 * hp) ** 2;
  for (const p of spotsXY) {
    const w = poiWeight(p.s, date);
    tot += w;
    const dx = x - p.x, dy = y - p.y, d2 = dx * dx + dy * dy;
    if (d2 < lim) v += w * Math.exp(-d2 / (2 * hp * hp));
  }
  return { p: tot > 0 ? v / (tot * 2 * Math.PI * hp * hp) : 0, a: poiActivity(spotsXY, date, tot) };
}
// 街の需要の強さ：その時刻の重みの合計 ÷ その日の30分ごとの平均
export function poiActivity(spotsXY, date, tot = null) {
  if (tot == null) { tot = 0; for (const p of spotsXY) tot += poiWeight(p.s, date); }
  let mean = 0;
  const d0 = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  for (let b = 0; b < 48; b++) { const t = new Date(d0.getTime() + b * 1800e3); for (const p of spotsXY) mean += poiWeight(p.s, t); }
  mean /= 48;
  return mean > 0 ? tot / mean : 1;
}
export const spotsToXY = (spots, origin) => spots.filter((s) => Number.isFinite(s.lng) && Number.isFinite(s.lat)).map((s) => ({ x: (s.lng - origin[0]) * 111320 * Math.cos((origin[1] * Math.PI) / 180), y: (s.lat - origin[1]) * 110540, s }));
// 混ぜた密度：(1 − λ) × 乗車の密度 ＋ λ × 街の成り立ちの密度（どちらも1平方メートルあたりの確率）
// 時刻で変わる混ぜ方：それぞれの元の「その時刻の強さ」a（1日の平均を1）を掛けて混ぜ、確率になるように割る
//   p(場所 | 時刻) = Σ w_c a_c(t) p_c(場所 | 時刻) ÷ Σ w_c a_c(t)（w：乗車 1−λ−μ、街 λ、お客様の1日 μ）
// 朝はホテルのチェックアウト（お客様の1日）が強く、深夜は弱い、のように、どの元が効くかが時刻で変わる
export const mixDensity = (ride, aR, poi, lam, life = null, mu = 0) => {
  const l = lam && poi ? lam : 0, m = mu && life ? mu : 0;
  if (!l && !m) return ride;
  const wr = (1 - l - m) * (aR || 0), wp = l * (poi ? poi.a : 0), wl = m * (life ? life.a : 0), W = wr + wp + wl;
  return W > 0 ? (wr * ride + wp * (poi ? poi.p : 0) + wl * (life ? life.p : 0)) / W : ride;
};
// お客様の1日からの見込みの密度：降ろした場所 d ごとに、今の時刻にそこで次のお客様が乗る見込み × 場所のカーネル（幅 POI_HS）
// dropsXY：[{ x, y, tod, cat, day }]。skipDay の日の降車は使わない（交差検証で、当てる日の降車を使わないため）
// 戻り値：{ p：場所の確率の密度, a：その時刻のお客様の1日の強さ（1日の平均を1とした比。returnWeight は1日で合計1なので、平均は件数÷24）}
export function lifeDensity(dropsXY, x, y, tod, skipDay = null, hp = POI_HS, off = false) {
  let tot = 0, v = 0, n = 0;
  const lim = (4 * hp) ** 2;
  for (const d of dropsXY) {
    if (skipDay != null && d.day === skipDay) continue;
    n++;
    const w = returnWeight(d.tod, d.cat, tod, off);
    tot += w;
    const dx = x - d.x, dy = y - d.y, d2 = dx * dx + dy * dy;
    if (d2 < lim) v += w * Math.exp(-d2 / (2 * hp * hp));
  }
  return { p: tot > 0 ? v / (tot * 2 * Math.PI * hp * hp) : 0, a: n ? (24 * tot) / n : 0 };
}
export const dropsToXY = (drops, origin) => drops.filter((d) => Number.isFinite(d.lng) && Number.isFinite(d.lat)).map((d) => { const t = new Date(d.t); return { x: (d.lng - origin[0]) * 111320 * Math.cos((origin[1] * Math.PI) / 180), y: (d.lat - origin[1]) * 110540, tod: t.getHours() * 60 + t.getMinutes(), cat: d.cat || 'other', day: t.toDateString(), d }; });

// ===== 空間の格子（近くの乗車だけを速く探す）=====
// 全部の乗車どうしを比べると件数の2乗の手間になる（1年分 2500件で約600万回）。一辺 cell の格子に分けておき、
// 半径 cell 以内を探す時は、まわり3×3マスだけを見る（手間はほぼ件数に比例）
export class SpatialGrid {
  constructor(P, cell) {
    this.cell = cell; this.P = P; this.m = new Map();
    P.forEach((p, i) => { const k = this.key(p.x, p.y); const a = this.m.get(k); if (a) a.push(i); else this.m.set(k, [i]); });
  }
  key(x, y) { return `${Math.floor(x / this.cell)}:${Math.floor(y / this.cell)}`; }
  // (x, y) から半径 r（≤ cell）以内の候補の番号を f(i) に渡す
  near(x, y, f) {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const a = this.m.get(`${cx + dx}:${cy + dy}`); if (a) for (const i of a) f(i); }
  }
}

// 夜に乗せることが多いエリアか（0〜1）：まわりの乗車のうち、夜（18時〜翌3時）の乗車の割合（場所のカーネルで）
export function nightShares(P, hs, grid = new SpatialGrid(P, 3 * hs)) {
  const out = new Float64Array(P.length), lim = (3 * hs) ** 2;
  for (let i = 0; i < P.length; i++) {
    let n = 0, s = 0;
    grid.near(P[i].x, P[i].y, (j) => {
      const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, d2 = dx * dx + dy * dy;
      if (d2 >= lim) return;
      const k = Math.exp(-d2 / (2 * hs * hs));
      n += k; if (P[j].night) s += k;
    });
    out[i] = n > 0 ? s / n : 0;
  }
  return out;
}
// 社会の暦の倍率：今が給料日のあと等の夜なら、夜に乗せることが多いエリア（nightShare）ほど高く
export const calWeight = (nightShare, cal, on) => (on && cal ? 1 + (cal.mult - 1) * nightShare : 1);

// 各乗車の近くの乗車の数（場所のカーネルで数える。自分も含む）
export function localCounts(P, hs, grid = new SpatialGrid(P, 3 * hs)) {
  const out = new Float64Array(P.length);
  const lim = (3 * hs) ** 2;
  for (let i = 0; i < P.length; i++) {
    let n = 0;
    grid.near(P[i].x, P[i].y, (j) => {
      const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, d2 = dx * dx + dy * dy;
      if (d2 < lim) n += Math.exp(-d2 / (2 * hs * hs));
    });
    out[i] = n;
  }
  return out;
}

// 交差検証で設定を選ぶ。戻り値：{ params, fitted, n, days, score, scoreNoTime, gainTime }
//   score：1件あたりの対数予測スコア、gainTime：時刻を使うことで、実際の乗車場所に付く確率が何倍になったか
// 1日ずつ抜いて当てる交差検証の対数予測スコア（combos のそれぞれ、最後の1つは時刻を使わない見方）
export function cvScoresExact(P, folds, area, hs, combos, poi = null, life = null) {
  const sums = new Float64Array(combos.length + 1);
  const norm = 1 / (2 * Math.PI * hs * hs), lim = (4 * hs) ** 2;
  for (const f of folds) {
    const T = f.train.map((i) => P[i]);
    const nLoc = localCounts(T, hs);
    const nShare = combos.some((cb) => cb.cal) ? nightShares(T, hs) : null;
    const RH = combos.some((cb) => cb.K2) ? regionHists(T) : null;
    const facs = new Map(); // 適応的な幅の倍率（ad ごと）
    for (const cb of combos) if (cb.ad && !facs.has(cb.ad)) facs.set(cb.ad, adaptFactors(nLoc, cb.ad));
    for (const ti of f.test) {
      const q = P[ti];
      // 場所のカーネル（近くの乗車だけ）
      const near = new Float64Array(T.length);
      const nearAd = new Map();
      for (let j = 0; j < T.length; j++) {
        const dx = q.x - T[j].x, dy = q.y - T[j].y, d2 = dx * dx + dy * dy;
        near[j] = d2 < lim ? norm * Math.exp(-d2 / (2 * hs * hs)) : 0;
        for (const [a, F] of facs) { let arr = nearAd.get(a); if (!arr) nearAd.set(a, (arr = new Float64Array(T.length))); arr[j] = kern2(d2, hs * F[j]); }
      }
      combos.forEach((cb, ci) => {
        const nr = cb.ad ? nearAd.get(cb.ad) : near;
        let num = 0, den = 0;
        for (let j = 0; j < T.length; j++) {
          const reg = cb.K2 ? regionBlend(RH.cnt[j], cb.K2, regionFactor(RH.hist, RH.cnt, j, q.tod, cb.st)) : 1;
          let w = timeWeight(T[j], q, cb.st, nLoc[j] / (nLoc[j] + cb.K), cb.dayPen, cb.dowPen || 0, cb.pre || 0, reg);
          if (cb.cal) w *= calWeight(nShare[j], q.cal, 1);
          if (cb.tau) w *= ageWeight(q.t - T[j].t, cb.tau);
          den += w; if (nr[j]) num += w * nr[j];
        }
        sums[ci] += Math.log((1 - BG) * mixDensity(num / den, den / T.length, poi ? poi[ti] : null, cb.lam || 0, life ? life[ti] : null, cb.mu || 0) + BG / area);
      });
      let num0 = 0;
      for (let j = 0; j < T.length; j++) num0 += near[j];
      sums[combos.length] += Math.log((1 - BG) * (num0 / T.length) + BG / area);
    }
  }
  return sums;
}

// 古さの効き方（tau）を選ぶ：TAU_GRID のうち一番当たるもの。営業ログが MIN_TAU_DAYS 日より短い・差が EPS 未満なら初期値
// scoreOf(cands) → 各候補の対数予測スコアの合計
function pickTau(cur, curLL, EPS, spanDays, scoreOf) {
  if (spanDays < MIN_TAU_DAYS) { const p = { ...cur, tau: DEFAULT_PARAMS.tau }; return { params: p, ll: scoreOf([p])[0], info: { use: p.tau, verdict: 'few', span: Math.round(spanDays) } }; }
  const cands = TAU_GRID.map((tau) => ({ ...cur, tau }));
  const sc = scoreOf(cands);
  let bi = 0; sc.forEach((v, i) => { if (v > sc[bi]) bi = i; });
  const di = TAU_GRID.indexOf(DEFAULT_PARAMS.tau);
  // 偶然の差を拾わないよう、1件あたり1%以上よく当たる時だけ初期値から変える（ほかの要素の10倍の厳しさ）
  if (sc[bi] - sc[di] < EPS * 10) return { params: cands[di], ll: sc[di], info: { use: cands[di].tau, verdict: 'prior', span: Math.round(spanDays) } };
  return { params: cands[bi], ll: sc[bi], info: { use: cands[bi].tau, verdict: 'better', gain: Math.exp((sc[bi] - sc[di]) / Math.max(1, EPS * 1e3)), from: DEFAULT_PARAMS.tau, span: Math.round(spanDays) } };
}

// 適応的な幅（ad）を選ぶ：AD_GRID のうち一番当たるもの。固定の幅より 1件あたり0.1%以上よく当たる時だけ使う
function pickAdapt(cur, curLL, EPS, scoreOf) {
  const cands = AD_GRID.filter((a) => a).map((ad) => ({ ...cur, ad }));
  const base = { ...cur, ad: 0 };
  const sc = scoreOf(cands);
  let bi = 0; sc.forEach((v, i) => { if (v > sc[bi]) bi = i; });
  if (!cands.length || sc[bi] - curLL < EPS) return { params: base, ll: curLL, info: { use: 0, verdict: 'prior' } };
  return { params: cands[bi], ll: sc[bi], info: { use: cands[bi].ad, verdict: 'better', gain: Math.exp((sc[bi] - curLL) / Math.max(1, EPS * 1e3)) } };
}

// 交差検証で設定を選ぶ。戻り値：{ params, fitted, n, days, score, scoreNoTime, gainTime, social }
//   score：1件あたりの対数予測スコア、gainTime：時刻を使うことで、実際の乗車場所に付く確率が何倍になったか
//   social：人の暮らしのリズムの要素（曜日の周期・休みの前の夜・社会の暦）を、営業ログで確かめた結果
// 1段目で場所・時刻の幅などを選び、2段目でその設定のまま暮らしのリズムの要素を1つずつ確かめる。
// 営業ログで差が出ない要素（その時期の乗車がまだ無いなど）は、理論からの初期値のまま使う
export function fitModelExact(rides, grid = GRID, { spots = [], drops = [] } = {}) {
  const P = prep(rides);
  const SXY = spots.length && rides.length ? spotsToXY(spots, [rides[0].lng, rides[0].lat]) : [];
  const poi = SXY.length ? P.map((q) => poiDensity(SXY, q.x, q.y, new Date(q.t))) : null;
  const DXY = drops.length && rides.length ? dropsToXY(drops, [rides[0].lng, rides[0].lat]) : [];
  const life = DXY.length ? P.map((q) => lifeDensity(DXY, q.x, q.y, q.tod, q.day, POI_HS, q.off)) : null;
  const days = [...new Set(P.map((p) => p.day))];
  if (P.length < 12 || days.length < 4) return { params: { ...DEFAULT_PARAMS }, fitted: false, n: P.length, days: days.length };
  // 一様分布の面積：乗車のある範囲（＋1km）
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  const folds = days.map((d) => ({ test: P.map((p, i) => (p.day === d ? i : -1)).filter((i) => i >= 0), train: P.map((p, i) => (p.day !== d ? i : -1)).filter((i) => i >= 0) }));
  const combos = [];
  for (const st of grid.st) for (const K of grid.K) for (const dayPen of grid.dayPen) for (const K2 of grid.K2 || [0]) for (const lam of poi ? grid.lam || [0] : [0]) for (const mu of life ? grid.mu || [0] : [0]) combos.push({ st, K, dayPen, K2, lam, mu });
  let best = null, bestNoTime = -Infinity;
  for (const hs of grid.hs) {
    const sums = cvScoresExact(P, folds, area, hs, combos, poi, life);
    combos.forEach((cb, ci) => { if (!best || sums[ci] > best.ll) best = { ll: sums[ci], params: { hs, ...cb } }; });
    bestNoTime = Math.max(bestNoTime, sums[combos.length]);
  }
  // 2段目：暮らしのリズムの要素を1つずつ（使う・使わない）確かめる。差がわずか（1件あたり0.1%未満）なら理論からの初期値
  const n = P.length, EPS = n * 1e-3;
  const base = { ...best.params, dowPen: 0, pre: 0, cal: 0 };
  const social = {};
  const counts = { dowPen: n, pre: P.filter((p) => p.type3 === 'pre').length, cal: P.filter((p) => p.cal).length };
  let cur = { ...base }, curLL = best.ll;
  // 休みの前の夜は、日の種類の違いの強さ（dayPen）も合わせて選び直す（平日だけのデータでは dayPen が0に選ばれているため）
  const trials = [['pre', [{ pre: 1, dayPen: Math.max(0.4, cur.dayPen) }, { pre: 1, dayPen: 0.8 }]], ['dowPen', [{ dowPen: 0.3 }, { dowPen: 0.6 }]], ['cal', [{ cal: 1 }]]];
  for (const [k, vals] of trials) {
    const cands = vals.map((v) => ({ ...cur, ...v }));
    const sums = cvScoresExact(P, folds, area, cur.hs, cands, poi, life);
    let bi = -1;
    cands.forEach((cb, i) => { if (bi < 0 || sums[i] > sums[bi]) bi = i; });
    const gain = sums[bi] - curLL;
    // 確かめられない（その時期の乗車が無い）・差がわずか → 初期値のまま。はっきり良い → 使う。はっきり悪い → 使わない
    let use, verdict;
    // その時期の乗車が10件未満では、良し悪しを決めない（偶然の差を拾わない）
    let next;
    if (counts[k] < MIN_EVIDENCE || Math.abs(gain) < EPS) { verdict = counts[k] < MIN_EVIDENCE ? 'few' : 'prior'; next = { ...cur, [k]: DEFAULT_PARAMS[k] }; } // 日の種類の強さ（dayPen）は1段目で営業ログから選んだまま
    else if (gain > 0) { verdict = 'better'; next = cands[bi]; }
    else { verdict = 'worse'; next = { ...cur, [k]: 0 }; }
    use = next[k];
    social[k] = { use, verdict, gain: Math.exp(gain / n), n: counts[k] };
    if (verdict === 'better') curLL = sums[bi];
    else if (JSON.stringify(next) !== JSON.stringify(cur)) curLL = cvScoresExact(P, folds, area, next.hs, [next], poi, life)[0];
    cur = next;
  }
  // 3段目：古さの効き方（tau）。営業ログが短い・差がわずかなら初期値
  const span = (Math.max(...P.map((p) => p.t)) - Math.min(...P.map((p) => p.t))) / 864e5;
  const tauRes = pickTau(cur, curLL, EPS, span, (cands) => cvScoresExact(P, folds, area, cur.hs, cands, poi, life));
  cur = tauRes.params; curLL = tauRes.ll;
  // 4段目：適応的な幅（乗車の多い所は狭く）。はっきり良い時だけ使う
  const adRes = pickAdapt(cur, curLL, EPS, (cands) => cvScoresExact(P, folds, area, cur.hs, cands, poi, life));
  cur = adRes.params; curLL = adRes.ll;
  return {
    params: cur, fitted: true, n, days: days.length, tau: tauRes.info, adapt: adRes.info,
    score: curLL / n, scoreNoTime: bestNoTime / n,
    gainTime: Math.exp((best.ll - bestNoTime) / n),
    gainSocial: Math.exp((curLL - best.ll) / n),
    social,
  };
}

// ===== 速い交差検証（件数が増えても数秒で終わるように） =====
// fitModelExact と同じ「1日ずつ抜いて当てる」交差検証を、次の工夫で速くする（結果は test/model.test.mjs で fitModelExact と比べる）
//  1. 空間の格子：近くの乗車だけを探す（場所のカーネルは 4hs より遠いと 0 とみなす。exp(−8) ≈ 0.0003）
//  2. 抜いた日の分だけ引き算：近くの乗車の数（経験ベイズの縮小の強さ）と夜の割合は、全体で1回だけ数え、
//     その日の乗車の分を引いて「その日を抜いた値」にする（日ごとに数え直すと 日数 × 件数² の手間）
//  3. 当てる乗車は多くても MAX_TEST 件（時間の順に等間隔に選ぶ。どの時期もまんべんなく）。抜く日は同じ規則
//  4. 設定の選び方は座標降下法：1つずつ一番良い値を選び、変わらなくなるまで（最大3周）。すべての組み合わせ（300通り）を調べずに、
//     30〜50回の評価で済む。各評価の結果は覚えておき、同じ設定は計算し直さない
export const MAX_TEST = 400;
export function fitModel(rides, grid = GRID, { maxTest = MAX_TEST, spots = [], drops = [] } = {}) {
  const P = prep(rides);
  const SXY = spots.length && rides.length ? spotsToXY(spots, [rides[0].lng, rides[0].lat]) : [];
  const DXY = drops.length && rides.length ? dropsToXY(drops, [rides[0].lng, rides[0].lat]) : [];
  const dayKeys = [...new Set(P.map((p) => p.day))];
  if (P.length < 12 || dayKeys.length < 4) return { params: { ...DEFAULT_PARAMS }, fitted: false, n: P.length, days: dayKeys.length };
  const dayOf = P.map((p) => dayKeys.indexOf(p.day));
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const area = (Math.max(...xs) - Math.min(...xs) + 2000) * (Math.max(...ys) - Math.min(...ys) + 2000);
  // 当てる乗車（時間の順に等間隔）
  const order = P.map((_, i) => i);
  const step = Math.max(1, P.length / maxTest);
  const tests = [];
  for (let f = 0; f < P.length && tests.length < maxTest; f += step) tests.push(order[Math.floor(f)]);
  const byDay = new Map();
  for (const i of tests) { const d = dayOf[i]; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(i); }
  const ridesOfDay = new Map();
  P.forEach((_, i) => { const d = dayOf[i]; if (!ridesOfDay.has(d)) ridesOfDay.set(d, []); ridesOfDay.get(d).push(i); });
  const nT = tests.length;
  // 当てる乗車ごとの、街の成り立ちからの見込み（その時刻の）。設定によらないので1回だけ
  const poi = SXY.length ? new Map(tests.map((q) => [q, poiDensity(SXY, P[q].x, P[q].y, new Date(P[q].t))])) : null;
  // お客様の1日からの見込み（当てる日の降車は使わない）
  const life = DXY.length ? new Map(tests.map((q) => [q, lifeDensity(DXY, P[q].x, P[q].y, P[q].tod, P[q].day, POI_HS, P[q].off)])) : null;

  // 場所の幅 hs ごとの下ごしらえ（覚えておく）
  // 地区の時刻の傾向：全体で1回数え、抜いた日の乗車の分は、当てる時に引き算する
  const RH = regionHists(P);
  const regPairs = new Map(); // 日 → [j, その日の乗車のビン, …]（その日の乗車 i の地区に入っている乗車 j）
  {
    const gR = new SpatialGrid(P, REGION_M), lim = REGION_M * REGION_M;
    for (const d of byDay.keys()) {
      const arr = [];
      for (const i of ridesOfDay.get(d)) gR.near(P[i].x, P[i].y, (j) => { if (i === j) return; const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y; if (dx * dx + dy * dy <= lim) arr.push(j, binOf(P[i].tod)); });
      regPairs.set(d, arr);
    }
  }
  const smooth = new Map(); // 時刻の幅 st ごとの、地区の時刻の数をならしたもの
  const smoothed = (st) => {
    if (smooth.has(st)) return smooth.get(st);
    const { t } = gTab(st), S = new Float64Array(P.length * NB);
    for (let j = 0; j < P.length; j++) for (let b = 0; b < NB; b++) { const h = RH.hist[j * NB + b]; if (h) for (let b0 = 0; b0 < NB; b0++) S[j * NB + b0] += h * t[Math.abs(b - b0)]; }
    smooth.set(st, S);
    return S;
  };
  const corr = new Float64Array(P.length), cntSub = new Float64Array(P.length);
  const prepHs = new Map();
  const forHs = (hs) => {
    if (prepHs.has(hs)) return prepHs.get(hs);
    const g3 = new SpatialGrid(P, 3 * hs), g4 = new SpatialGrid(P, 4 * hs);
    const lim3 = (3 * hs) ** 2, lim4 = (4 * hs) ** 2, k2 = 2 * hs * hs, norm = 1 / (Math.PI * k2);
    const nLoc = localCounts(P, hs, g3);
    const nightSum = new Float64Array(P.length);
    for (let i = 0; i < P.length; i++) g3.near(P[i].x, P[i].y, (j) => { const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, d2 = dx * dx + dy * dy; if (d2 < lim3 && P[j].night) nightSum[i] += Math.exp(-d2 / k2); });
    // 日ごとの「引き算する分」：その日の乗車 i が、まわりの乗車 j の数に足していた分
    const sub = new Map();
    for (const d of byDay.keys()) {
      const m = new Map();
      for (const i of ridesOfDay.get(d)) g3.near(P[i].x, P[i].y, (j) => {
        const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, d2 = dx * dx + dy * dy;
        if (d2 >= lim3) return;
        const k = Math.exp(-d2 / k2), o = m.get(j) || [0, 0];
        o[0] += k; if (P[i].night) o[1] += k; m.set(j, o);
      });
      sub.set(d, m);
    }
    // 当てる乗車ごとの、近くの（別の日の）乗車と場所のカーネル
    const near = new Map();
    for (const q of tests) {
      const list = [];
      g4.near(P[q].x, P[q].y, (j) => { if (dayOf[j] === dayOf[q]) return; const dx = P[q].x - P[j].x, dy = P[q].y - P[j].y, d2 = dx * dx + dy * dy; if (d2 < lim4) list.push(j, norm * Math.exp(-d2 / k2)); });
      near.set(q, list);
    }
    // 時刻を使わない見方（比べる基準）
    let base = 0;
    for (const [d, qs] of byDay) {
      const nTrain = P.length - ridesOfDay.get(d).length;
      for (const q of qs) { const l = near.get(q); let s0 = 0; for (let t = 1; t < l.length; t += 2) s0 += l[t]; base += Math.log((1 - BG) * (s0 / nTrain) + BG / area); }
    }
    const o = { nLoc, nightSum, sub, near, base, nearD: null };
    prepHs.set(hs, o);
    return o;
  };
  // 適応的な幅の時：当てる乗車ごとの、近くの（別の日の）乗車と距離の2乗（幅は最大 AD.HI 倍なので、その4倍まで）
  const nearDist = (hs) => {
    const H = forHs(hs);
    if (H.nearD) return H.nearD;
    const R = 4 * hs * AD.HI, gA = new SpatialGrid(P, R), lim = R * R;
    H.nearD = new Map();
    for (const q of tests) {
      const list = [];
      gA.near(P[q].x, P[q].y, (j) => { if (dayOf[j] === dayOf[q]) return; const dx = P[q].x - P[j].x, dy = P[q].y - P[j].y, d2 = dx * dx + dy * dy; if (d2 < lim) list.push(j, d2); });
      H.nearD.set(q, list);
    }
    return H.nearD;
  };

  const cache = new Map();
  const evalP = (pr) => {
    const key = JSON.stringify([pr.hs, pr.st, pr.K, pr.dayPen, pr.dowPen || 0, pr.pre || 0, pr.cal || 0, pr.K2 || 0, pr.lam || 0, pr.mu || 0, pr.tau || 0, pr.ad || 0]);
    if (cache.has(key)) return cache.get(key);
    const H = forHs(pr.hs);
    const nAdj = Float64Array.from(H.nLoc), ngAdj = Float64Array.from(H.nightSum);
    let ll = 0;
    for (const [d, qs] of byDay) {
      const m = H.sub.get(d);
      for (const [j, [k, kn]] of m) { nAdj[j] -= k; ngAdj[j] -= kn; } // その日を抜く
      const pairs = pr.K2 ? regPairs.get(d) : null;
      const S = pr.K2 ? smoothed(pr.st) : null, gt = pr.K2 ? gTab(pr.st) : null;
      const F = pr.ad ? adaptFactors(nAdj, pr.ad, (j) => dayOf[j] !== d) : null, ND = pr.ad ? nearDist(pr.hs) : null; // その日を抜いた下見の密度で幅を決める
      for (const q of qs) {
        const Q = P[q], bq = binOf(Q.tod);
        if (pairs) for (let t = 0; t < pairs.length; t += 2) { corr[pairs[t]] += gt.t[Math.abs(pairs[t + 1] - bq)]; cntSub[pairs[t]] += 1; }
        let den = 0;
        const w = new Float64Array(P.length);
        for (let j = 0; j < P.length; j++) {
          if (dayOf[j] === d) continue;
          const nl = Math.max(nAdj[j], 1e-9);
          let reg = 1;
          if (pr.K2) { const nr = RH.cnt[j] - cntSub[j]; reg = regionBlend(nr, pr.K2, nr > 0 ? Math.max(0, S[j * NB + bq] - corr[j]) / (nr * gt.mean) : 1); }
          let wj = timeWeight(P[j], Q, pr.st, nl / (nl + pr.K), pr.dayPen, pr.dowPen || 0, pr.pre || 0, reg);
          if (pr.cal) wj *= calWeight(ngAdj[j] / nl, Q.cal, 1);
          if (pr.tau) wj *= ageWeight(Q.t - P[j].t, pr.tau);
          w[j] = wj; den += wj;
        }
        let num = 0;
        if (F) { const l = ND.get(q); for (let t = 0; t < l.length; t += 2) num += w[l[t]] * kern2(l[t + 1], pr.hs * F[l[t]]); }
        else { const l = H.near.get(q); for (let t = 0; t < l.length; t += 2) num += w[l[t]] * l[t + 1]; }
        ll += Math.log((1 - BG) * mixDensity(num / den, den / (P.length - ridesOfDay.get(d).length), poi ? poi.get(q) : null, pr.lam || 0, life ? life.get(q) : null, pr.mu || 0) + BG / area);
        if (pairs) for (let t = 0; t < pairs.length; t += 2) { corr[pairs[t]] = 0; cntSub[pairs[t]] = 0; }
      }
      for (const [j, [k, kn]] of m) { nAdj[j] += k; ngAdj[j] += kn; } // 戻す
    }
    cache.set(key, ll);
    return ll;
  };

  // 1段目：座標降下法で hs・st・K・dayPen を選ぶ
  let cur = { hs: DEFAULT_PARAMS.hs, st: DEFAULT_PARAMS.st, K: DEFAULT_PARAMS.K, dayPen: DEFAULT_PARAMS.dayPen, K2: grid.K2 ? DEFAULT_PARAMS.K2 : 0, lam: poi && grid.lam ? DEFAULT_PARAMS.lam : 0, mu: life && grid.mu ? DEFAULT_PARAMS.mu : 0, dowPen: 0, pre: 0, cal: 0 };
  if (!grid.hs.includes(cur.hs)) cur.hs = grid.hs[Math.floor(grid.hs.length / 2)];
  let curLL = evalP(cur);
  for (let round = 0; round < 3; round++) {
    let changed = false;
    for (const k of ['hs', 'st', 'K', 'dayPen', 'K2', ...(poi ? ['lam'] : []), ...(life ? ['mu'] : [])]) {
      for (const v of grid[k] || []) {
        if (v === cur[k]) continue;
        const cand = { ...cur, [k]: v }, ll = evalP(cand);
        if (ll > curLL + 1e-9) { cur = cand; curLL = ll; changed = true; }
      }
    }
    if (!changed) break;
  }
  const best = { ll: curLL, params: { hs: cur.hs, st: cur.st, K: cur.K, dayPen: cur.dayPen, K2: cur.K2, lam: cur.lam, mu: cur.mu } };
  const llNoLife = life ? evalP({ ...cur, mu: 0 }) : curLL;
  // 街の成り立ちを混ぜなかった時との比べ（画面に出す）
  const llNoPoi = poi ? evalP({ ...cur, lam: 0 }) : curLL;
  // 地区の時刻の傾向を使わなかった時との比べ（画面に出す）
  const llNoRegion = evalP({ ...cur, K2: 0 });
  let bestNoTime = -Infinity;
  for (const hs of grid.hs) bestNoTime = Math.max(bestNoTime, forHs(hs).base);

  // 2段目：暮らしのリズムの要素（fitModelExact と同じ決め方）
  const EPS = nT * 1e-3;
  const social = {};
  const counts = { dowPen: P.length, pre: P.filter((p) => p.type3 === 'pre').length, cal: P.filter((p) => p.cal).length };
  cur = { ...best.params, dowPen: 0, pre: 0, cal: 0 };
  const trials = [['pre', [{ pre: 1, dayPen: Math.max(0.4, cur.dayPen) }, { pre: 1, dayPen: 0.8 }]], ['dowPen', [{ dowPen: 0.3 }, { dowPen: 0.6 }]], ['cal', [{ cal: 1 }]]];
  for (const [k, vals] of trials) {
    const cands = vals.map((v) => ({ ...cur, ...v }));
    const lls = cands.map(evalP);
    let bi = 0;
    lls.forEach((v, i) => { if (v > lls[bi]) bi = i; });
    const gain = lls[bi] - curLL;
    let verdict, next;
    if (counts[k] < MIN_EVIDENCE || Math.abs(gain) < EPS) { verdict = counts[k] < MIN_EVIDENCE ? 'few' : 'prior'; next = { ...cur, [k]: DEFAULT_PARAMS[k] }; }
    else if (gain > 0) { verdict = 'better'; next = cands[bi]; }
    else { verdict = 'worse'; next = { ...cur, [k]: 0 }; }
    social[k] = { use: next[k], verdict, gain: Math.exp(gain / nT), n: counts[k] };
    curLL = evalP(next);
    cur = next;
  }
  const span = (Math.max(...P.map((p) => p.t)) - Math.min(...P.map((p) => p.t))) / 864e5;
  const tauRes = pickTau(cur, curLL, EPS, span, (cands) => cands.map(evalP));
  cur = tauRes.params; curLL = tauRes.ll;
  const adRes = pickAdapt(cur, curLL, EPS, (cands) => cands.map(evalP));
  cur = adRes.params; curLL = adRes.ll;
  return {
    params: cur, fitted: true, n: P.length, days: dayKeys.length, tested: nT, evals: cache.size, tau: tauRes.info, adapt: adRes.info,
    score: curLL / nT, scoreNoTime: bestNoTime / nT,
    gainTime: Math.exp((best.ll - bestNoTime) / nT),
    gainSocial: Math.exp((curLL - best.ll) / nT),
    gainRegion: Math.exp((best.ll - llNoRegion) / nT),
    gainPoi: Math.exp((best.ll - llNoPoi) / nT), spots: SXY.length,
    gainLife: Math.exp((best.ll - llNoLife) / nT), drops: DXY.length,
    social,
  };
}

// 空車で走っていた時間あたりの乗車の数（流し・アプリ配車など、待機して乗せたもの以外）。1件あたりの探す時間の目安に使う
// 時間帯ごとの乗車の起きやすさ（1時間あたり）：その時間帯（前後1時間を含む3時間）の乗車数 ÷ 空車で走った時間。
// 営業ログ（2026年10〜12月）では、平日の昼（11〜13時）は走って1時間に約1件、夕方（17〜19時）は約4.7件と、
// 時間帯で4倍以上違う。全体の平均（1つの値）では、昼は見込みが甘く、夕方は辛くなる。
// 件数が少ない時間帯は、ガンマ・ポアソンの経験ベイズで寄せる：平日・休日の同じ時間帯 → 1日全体（a 件分の重さ）
// hours：{ on, off }（csv.js の emptyHours、分）。戻り値は (date) => 1時間あたりの件数。データが少なければ null
export function pickupRateByTime(rides, hours, a = 3) {
  if (!hours || !hours.on) return null;
  const n = { on: new Array(24).fill(0), off: new Array(24).fill(0) };
  for (const r of rides) { if (r.kind === '乗り場') continue; const d = new Date(r.t); n[isOffDay(d) ? 'off' : 'on'][d.getHours()]++; }
  const sum = (x) => x.reduce((s, v) => s + v, 0);
  const E = (sum(hours.on) + sum(hours.off)) / 60, N = sum(n.on) + sum(n.off);
  if (E < 5 || N < 10) return null;
  const rAll = N / E;
  const band = (arr, h) => arr[(h + 23) % 24] + arr[h] + arr[(h + 1) % 24];
  const tab = { on: [], off: [] };
  for (let h = 0; h < 24; h++) {
    const nb = band(n.on, h) + band(n.off, h), eb = (band(hours.on, h) + band(hours.off, h)) / 60;
    const rHour = (nb + a) / (eb + a / rAll); // その時間帯（平日・休日を合わせて）
    for (const k of ['on', 'off']) tab[k][h] = (band(n[k], h) + a) / (band(hours[k], h) / 60 + a / rHour);
  }
  const fn = (date) => tab[isOffDay(date) ? 'off' : 'on'][date.getHours()];
  fn.tab = tab; fn.mean = rAll;
  return fn;
}

export function pickupRate(rides, emptyMin) {
  const n = rides.filter((r) => r.kind !== '乗り場').length;
  return emptyMin > 60 && n ? n / (emptyMin / 60) : null; // 1時間あたり
}

// ===== 予測の答え合わせ（前向き）=====
// 前回までに読み込んだ乗車（train）で学んだ見方で、そのあとに起きた乗車（test）の場所を、乗せた時刻に当てられたかを調べる
// （交差検証と違い、未来の乗車だけを当てるので、実際に使った時の当たり具合そのもの）
// エリアは約450m四方。乗車のあったエリアを今の見方（時刻・曜日・経験ベイズの縮小・古さ）で並べ、上位 TOP か所に入ったら当たり
// 比べる基準：時刻を見ずに、乗せた回数の多い順に並べた時
export const FWD = { CELL_M: 450, TOP: 10 };
export function forwardEval(train, test, params = DEFAULT_PARAMS) {
  const pr = { ...DEFAULT_PARAMS, ...params };
  if (!train.length || !test.length) return null;
  const origin = [train[0].lng, train[0].lat];
  const P = prep(train, origin), Q = prep(test, origin);
  const nLoc = localCounts(P, pr.hs);
  const cellOf = (p) => `${Math.floor(p.x / FWD.CELL_M)}:${Math.floor(p.y / FWD.CELL_M)}`;
  const cellIdx = new Map(), pc = new Int32Array(P.length);
  P.forEach((p, j) => { const k = cellOf(p); if (!cellIdx.has(k)) cellIdx.set(k, cellIdx.size); pc[j] = cellIdx.get(k); });
  const nC = cellIdx.size;
  const freq = new Float64Array(nC);
  for (let j = 0; j < P.length; j++) freq[pc[j]] += 1;
  const rankOf = (score, c) => { let r = 1; for (let i = 0; i < nC; i++) if (score[i] > score[c]) r++; return r; };
  let hit = 0, hitBase = 0, fresh = 0, rsum = 0;
  for (const q of Q) {
    const c = cellIdx.get(cellOf(q));
    if (c == null) { fresh++; continue; } // 初めての場所：どちらも外れ
    const sc = new Float64Array(nC);
    for (let j = 0; j < P.length; j++) {
      const w = timeWeight(P[j], q, pr.st, nLoc[j] / (nLoc[j] + pr.K), pr.dayPen, pr.dowPen || 0, pr.pre || 0) * ageWeight(q.t - P[j].t, pr.tau);
      sc[pc[j]] += w;
    }
    const r = rankOf(sc, c), rb = rankOf(freq, c);
    if (r <= FWD.TOP) hit++;
    if (rb <= FWD.TOP) hitBase++;
    rsum += r / nC;
  }
  const n = Q.length;
  return { n, train: P.length, cells: nC, top: FWD.TOP, hit: hit / n, base: hitBase / n, fresh: fresh / n, meanRank: n - fresh ? rsum / (n - fresh) : null };
}
