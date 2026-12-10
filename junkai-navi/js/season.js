// 季節・気温・天気で変わる需要（ネット上の資料と研究から。数値は初期値で、営業ログがあれば乗車実績のほうが強く効く）
//
// 資料：
//  ・全国ハイヤー・タクシー連合会（国土交通省の資料）：繁忙期は朝夕の通勤時間帯・休日前の夜間、
//    夏の猛暑日・冬の真冬日・ゲリラ雷雨。閑散期は土日祝・GW・お盆・年末年始（ビジネス需要）
//  ・Chen ほか（PLOS ONE 2017、雨とタクシー需要）：雨の日、ラッシュの時間帯は需要が増え、
//    ラッシュ以外の時間帯は郊外の需要が減る（出かけるのをやめる）
//  ・神戸新聞：三が日の初詣は生田神社 約123万人・湊川神社 約107万人（2019年）、長田神社 例年 約13万人
//  ・第32回神戸ルミナリエ：2027年1月29日〜2月7日、点灯は夕方〜21時30分（メリケンパーク・東遊園地・旧居留地）
import { isOffDay } from './calendar.js?v=78';

const md = (d) => (d.getMonth() + 1) * 100 + d.getDate();
const hm = (d) => d.getHours() * 60 + d.getMinutes();
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// 初詣（1/1〜1/7）：その時刻の強さ（0〜1）。元日の0〜3時（年越しの参拝の帰り）と、三が日の昼が多い
export function hatsumode(d) {
  const m = md(d), t = hm(d);
  if (m === 101 && t < 180) return 1;
  if (m >= 101 && m <= 103) return t >= 9 * 60 && t < 20 * 60 ? (m === 101 ? 0.9 : 0.7) : t >= 20 * 60 && t < 22 * 60 ? 0.3 : 0;
  if (m >= 104 && m <= 107) return t >= 10 * 60 && t < 17 * 60 ? (isOffDay(d) ? 0.35 : 0.2) : 0;
  return 0;
}

// 神戸ルミナリエの開催期間（年ごとに変わるので、決まったら足す）
export const LUMINARIE = [['2027-01-29', '2027-02-07']];
// ルミナリエ：点灯中（17時30分〜）は帰りのお客様が少しずつ、消灯（21時30分）の前後が一番多い
export function luminarie(d) {
  const day = ymd(d);
  if (!LUMINARIE.some(([a, b]) => day >= a && day <= b)) return 0;
  const t = hm(d);
  const f = t >= 20 * 60 + 30 && t < 22 * 60 + 15 ? 1 : t >= 17 * 60 + 30 && t < 20 * 60 + 30 ? 0.5 : 0;
  return f * (isOffDay(d) ? 1.2 : 1);
}

// 季節の需要の地点（行き先の候補に足す）。w：強さ（ほかの需要の中央値の何倍か）
export const SEASON_SPOTS = [
  { id: 'ikuta', name: '生田神社（初詣）', lng: 135.1913, lat: 34.6957, w: 2.0, when: hatsumode },
  { id: 'minatogawa', name: '湊川神社（初詣）', lng: 135.1801, lat: 34.6809, w: 1.8, when: hatsumode },
  { id: 'nagata', name: '長田神社（初詣）', lng: 135.1468, lat: 34.6683, w: 0.5, when: hatsumode },
  { id: 'lumi-meriken', name: 'メリケンパーク（ルミナリエ）', lng: 135.1886, lat: 34.6830, w: 1.5, when: luminarie },
  { id: 'lumi-higashi', name: '東遊園地（ルミナリエ）', lng: 135.1958, lat: 34.6896, w: 1.2, when: luminarie },
  { id: 'lumi-kyoryuchi', name: '旧居留地（ルミナリエ）', lng: 135.1922, lat: 34.6886, w: 1.0, when: luminarie },
];
// 今の時刻に需要がある季節の地点 [{ s, f }]
export function seasonSpotsAt(d) {
  const out = [];
  for (const s of SEASON_SPOTS) { const f = s.when(d); if (f > 0) out.push({ s, f }); }
  return out;
}

// 気温（体感温度 ℃）：暑さ・寒さで歩くのをやめてタクシーに乗る。猛暑日・真冬日は繁忙期（全国ハイヤー・タクシー連合会）
// 暑さは日中（9〜18時）、寒さは朝晩と夜に効く
export function tempFactor(t, d) {
  if (t == null || !isFinite(t)) return 1;
  const h = d.getHours(), day = h >= 9 && h < 18;
  if (day && t >= 35) return 1.3;
  if (day && t >= 31) return 1.15;
  if (!day && t <= 0) return 1.25;
  if (t <= 0) return 1.15;
  if (!day && t <= 4) return 1.1;
  return 1;
}
// 天気：雨は流しの手上げ・配車の依頼（すぐ近くまで乗りたい人）が増える。
// 神戸は坂が多く、雨になるとショート（近距離）の依頼が多発しやすい（乗務員の経験）ので、増え方を大きめに見る。
// 乗車が見つかるまでの時間が短くなるぶん、遠くのエリアへ走る時間が相対的に重くなり、近くで回すルートが選ばれる
export const rainFactor = (w) => (w === 'heavy' ? 1.8 : w === 'rain' ? 1.5 : 1);
// 雨・暑さ・寒さで、乗車が見つかるまでの時間が短くなる倍率（上限2倍）
export const weatherBoost = (w, t, d) => Math.min(2, rainFactor(w) * tempFactor(t, d));
// 雨の日は近距離（ショート）が多いので、1回の運賃は短め（運賃の見込みの倍率）
export const rainFare = (w) => (w === 'heavy' ? 0.8 : w === 'rain' ? 0.85 : 1);

// ラッシュの時間帯（平日の朝夕）
export const isRush = (d) => !isOffDay(d) && ((d.getHours() >= 7 && d.getHours() < 10) || (d.getHours() >= 17 && d.getHours() < 20));
// 雨のラッシュ以外の時間帯は、郊外（三宮から3km以上）の需要が減る（Chen ほか 2017）。0.7〜1
export const CENTER = [135.1955, 34.6950]; // 三宮
export function rainPeriphery(p, w, d) {
  if (!w || w === 'clear' || isRush(d)) return 1;
  const dx = (p[0] - CENTER[0]) * 91600, dy = (p[1] - CENTER[1]) * 110540;
  const km = Math.hypot(dx, dy) / 1000;
  if (km <= 3) return 1;
  const low = w === 'heavy' ? 0.7 : 0.85;
  return Math.max(low, 1 - ((1 - low) * (km - 3)) / 3);
}
