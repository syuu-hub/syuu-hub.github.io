// 街の成り立ち（駅・ホテル・病院・繁華街・商業施設・登録地点）からの需要の見込み
// 人の行動の決まった流れ（通勤・宿泊・通院・飲食・買い物）ごとの、時間帯の傾向・曜日・天気・鉄道の乱れ
import { profFactor } from './profile.js?v=97';
import { isOffDay, isNight, serviceDay, socialCalendar, dayCalendar } from './calendar.js?v=97';
import { isRush } from './season.js?v=97';

// 時間帯プロファイル（0〜23時、0〜1）
export const P = {
  station: [1.0, 0.7, 0.2, 0.1, 0.1, 0.2, 0.5, 0.9, 1.0, 0.7, 0.5, 0.5, 0.6, 0.5, 0.5, 0.6, 0.7, 0.9, 1.0, 0.9, 0.8, 0.8, 0.9, 1.0],
  hotel: [0.3, 0.2, 0.1, 0.1, 0.2, 0.5, 0.9, 1.0, 0.9, 0.7, 0.5, 0.4, 0.4, 0.4, 0.5, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.6, 0.6, 0.5],
  hospital: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.4, 0.8, 1.0, 1.0, 0.9, 0.8, 0.8, 0.9, 0.9, 0.7, 0.5, 0.3, 0.2, 0.2, 0.1, 0.1, 0.1],
  nightlife: [1.0, 0.9, 0.7, 0.5, 0.4, 0.3, 0.1, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.2, 0.3, 0.5, 0.6, 0.8, 0.9, 1.0],
  // 観光地：昼（10〜17時）。休日はずっと多い（下の timeFactor）
  sight: [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.05, 0.1, 0.3, 0.6, 0.8, 0.9, 1.0, 1.0, 1.0, 0.9, 0.7, 0.4, 0.2, 0.1, 0.05, 0.02, 0.02],
  shopping: [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.2, 0.5, 0.6, 0.6, 0.6, 0.6, 0.7, 0.8, 0.9, 0.9, 0.8, 0.6, 0.3, 0.1, 0.05],
};
const HOTEL_OFF = [0.3, 0.2, 0.1, 0.1, 0.1, 0.2, 0.4, 0.6, 0.8, 1.0, 1.0, 0.8, 0.5, 0.4, 0.5, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.6, 0.6, 0.5];
export const BASE = { station: 1.0, hotel: 0.5, hospital: 0.6, nightlife: 0.12, shopping: 0.6, sight: 0.3, custom: 1.0 };
export const CAT_JA = { station: '駅', hotel: 'ホテル', hospital: '病院', nightlife: '繁華街', shopping: '商業施設', sight: '観光地', custom: '登録地点' };

export function timeFactor(cat, date, spot = null) {
  const h = date.getHours();
  const dow = date.getDay(); // 0=日
  const weekend = isOffDay(date); // 祝日・年末年始も休日の傾向
  let f = (P[cat] || P.station)[h];
  // 平日の朝は通院・通勤・出張、休日はチェックアウト・観光（乗務員の経験）
  if (cat === 'hospital' && weekend) f *= 0.3;
  // ホテル：平日は出張のチェックアウトが早い（7〜9時）、休日は観光のお客様がゆっくり（9〜11時）
  if (cat === 'hotel') f = weekend ? HOTEL_OFF[h] : f;
  // 観光地：休日は平日の2倍
  if (cat === 'sight' && weekend) f = Math.min(1, f * 2) * (h >= 9 && h <= 18 ? 1 : 0.6);
  if (cat === 'sight' && !weekend) f *= 0.5;
  // 繁華街：次の日が休みの夜（金曜・土曜・祝日の前の夜）は高く。給料日のあと・忘年会・新年会の夜も（社会の暦。js/calendar.js）
  if (cat === 'nightlife' && isNight(date)) {
    const s = serviceDay(date);
    if (isOffDay(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1))) f *= 1.3;
    const c = socialCalendar(date);
    if (c) f *= c.mult;
  }
  if (cat === 'station' && weekend && (h === 7 || h === 8)) f *= 0.6; // 休日は朝ラッシュなし
  // 昼の社会の暦（年金支給日・五十日。js/calendar.js の dayCalendar）
  const dc = dayCalendar(date);
  if (dc && dc.cats[cat]) f *= dc.cats[cat];
  // 登録地点：営業ログの乗車時刻・曜日、または自分で指定した時間帯・曜日（指定がなければ一日中同じ）
  if (cat === 'custom') f = spot && spot.prof ? profFactor(spot.prof, date) : 1;
  return f;
}

// 天気：雨の日はタクシーに乗る人が増える。ただし観光（外を歩く用事）は出かけるのをやめる人が多い。
// ラッシュの時間帯は、駅から雨を避けて乗る人がさらに増える（Chen ほか 2017：雨のラッシュは需要が増える）
export function weatherFactor(cat, weather, date = null) {
  if (!weather || weather === 'clear') return 1;
  const heavy = weather === 'heavy';
  if (cat === 'sight') return heavy ? 0.4 : 0.6;
  if (cat === 'station') return (heavy ? 2.0 : 1.6) * (date && isRush(date) ? 1.25 : 1);
  return heavy ? 1.7 : 1.4;
}



// 1つの地点の、時刻 date の需要の見込み（相対的な重み）
export function poiWeight(s, date, weather = 'clear', rail = false) {
  let v = (BASE[s.cat] || 0.3) * timeFactor(s.cat, date, s) * weatherFactor(s.cat, weather, date);
  // rail：true（手動で「発生中」）なら全部の駅、Map（data/rail.json から、駅名 → 倍率）なら乱れている路線の駅だけ
  if (s.cat === 'station' && rail) v *= rail instanceof Map ? rail.get(String(s.name || '').replace(/駅$/, '')) || 1 : 1.8;
  // タクシーアナライザから取り込んだ地点は、乗車が多いほど重く（1回=1倍、4回=1.5倍、上限3倍）
  if (s.rides > 1) v *= Math.min(3, 0.5 + 0.5 * Math.sqrt(s.rides));
  return v;
}
