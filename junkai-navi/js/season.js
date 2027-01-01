// 季節で変わる需要（初詣・ルミナリエ。ネット上の資料から。数値は初期値で、営業ログがあれば乗車実績のほうが強く効く）
// 天気・気温は需要の計算に入れない
//
// 資料：
//  ・神戸新聞：三が日の初詣は生田神社 約123万人・湊川神社 約107万人（2019年）、長田神社 例年 約13万人
//  ・第32回神戸ルミナリエ：2027年1月29日〜2月7日、点灯は夕方〜21時30分（メリケンパーク・東遊園地・旧居留地）
import { isOffDay } from './calendar.js?v=101';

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

