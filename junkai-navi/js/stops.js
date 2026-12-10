// タクシー乗り場・バス停（地図にアイコンで出すだけ。巡回の行き先・需要には入れない）
// data/kobe-stops.json は GitHub Actions が週1回 OpenStreetMap から作る（tools/build_stops.py）
//   { bbox, taxi: [[経度, 緯度, 名前, 夜間なら1, 営業時間]], bus: [[経度, 緯度, 名前]] }
import { fetchT } from './sources.js?v=81';
import { isOffDay, serviceDay } from './calendar.js?v=81';

export const STOPS_URL = new URL('../data/kobe-stops.json', import.meta.url).href;

// 地図に出す形（GeoJSON）。kind：taxi / taxi-night / bus
// levels：乗り場ごとの需要度（0 低い・1 ふつう・2 高い。standLevels で作る）。無ければ 0
export function stopsGeoJSON(j, levels = null) {
  const features = [];
  ((j && j.taxi) || []).forEach(([lng, lat, name, night, hours], i) => {
    const lv = levels ? levels[i] || 0 : 0;
    features.push({ type: 'Feature', properties: { kind: night ? 'taxi-night' : 'taxi', name: name || '', hours: hours || '', lv, sort: -lv }, geometry: { type: 'Point', coordinates: [lng, lat] } });
  });
  for (const [lng, lat, name] of (j && j.bus) || []) {
    features.push({ type: 'Feature', properties: { kind: 'bus', name: name || '' }, geometry: { type: 'Point', coordinates: [lng, lat] } });
  }
  return { type: 'FeatureCollection', features };
}

// 読み込む（読めなければ null。アプリは止めない）
export async function loadStops(url = STOPS_URL) {
  try {
    const res = await fetchT(url, {}, 20000);
    if (!res.ok) return null;
    const j = await res.json();
    return j && Array.isArray(j.taxi) && Array.isArray(j.bus) ? j : null;
  } catch { return null; }
}

// ===== 乗り場の需要度（色分けに使うだけ。巡回の行き先・需要の計算には入れない） =====
// 日報（タクシーアナライザ）の「乗り場」の乗車のうち、乗り場から R_M 以内のものを数える。重みは
//   時刻の近さ（今の時刻との差を ±SIG_MIN 分のガウス）× 曜日の種類（平日/休日が同じなら1、違えば0.5）× 新しさ（半減期 HALF_DAYS 日）
// 日報に近くの乗り場の乗車が無い時は、その場所の需要エリアの強さ（1〜5。areaLevel）で決める（4以上で高い、2以上でふつう）
export const STAND = { R_M: 200, SIG_MIN: 60, HALF_DAYS: 60, MID: 0.6, HIGH: 2, AREA_MID: 2, AREA_HIGH: 4 };
export const LEVEL_NAME = ['低い', 'ふつう', '高い'];
const M_LAT = 111320;
export function standScores(taxi, rides, now = new Date()) {
  const nowD = now instanceof Date ? now : new Date(now);
  const nowMin = nowD.getHours() * 60 + nowD.getMinutes();
  const off = isOffDay(serviceDay(nowD));
  const prep = (rides || []).filter((r) => r && Number.isFinite(r.lat) && Number.isFinite(r.lng) && Number.isFinite(r.t)).map((r) => {
    const d = new Date(r.t);
    let dm = Math.abs(d.getHours() * 60 + d.getMinutes() - nowMin); dm = Math.min(dm, 1440 - dm);
    const age = Math.max(0, (nowD - r.t) / 864e5);
    const w = Math.exp(-0.5 * (dm / STAND.SIG_MIN) ** 2) * (isOffDay(serviceDay(d)) === off ? 1 : 0.5) * 0.5 ** (age / STAND.HALF_DAYS);
    return { lng: r.lng, lat: r.lat, w };
  });
  return (taxi || []).map(([lng, lat]) => {
    const kx = M_LAT * Math.cos((lat * Math.PI) / 180);
    let s = 0, n = 0;
    for (const r of prep) {
      if (Math.hypot((r.lng - lng) * kx, (r.lat - lat) * M_LAT) <= STAND.R_M) { s += r.w; n++; }
    }
    return { score: s, n };
  });
}
// scores：standScores の結果。areaLevel(p)：その地点の需要エリアの強さ（1〜5、無ければ0）
export function standLevels(taxi, scores, areaLevel = () => 0) {
  return (taxi || []).map(([lng, lat], i) => {
    const sc = scores && scores[i];
    if (sc && sc.n > 0) return sc.score >= STAND.HIGH ? 2 : sc.score >= STAND.MID ? 1 : 0;
    const a = areaLevel([lng, lat]) || 0;
    return a >= STAND.AREA_HIGH ? 2 : a >= STAND.AREA_MID ? 1 : 0;
  });
}

// タップした時の説明
export function stopText(p) {
  const what = p.kind === 'bus' ? 'バス停' : p.kind === 'taxi-night' ? '夜間タクシー乗り場' : 'タクシー乗り場';
  const nm = p.name && !p.name.includes(what) ? `${p.name}（${what}）` : p.name || what;
  const lv = p.kind !== 'bus' && p.lv != null ? `・今の需要：${LEVEL_NAME[p.lv] || LEVEL_NAME[0]}` : '';
  return p.hours ? `${nm}・${p.hours}${lv}` : p.kind === 'bus' ? `${nm}：バス停の前後10mは駐停車禁止` : nm + lv;
}
