// タクシー乗り場・バス停（地図にアイコンで出すだけ。巡回の行き先・需要には入れない）
// data/kobe-stops.json は GitHub Actions が週1回 OpenStreetMap から作る（tools/build_stops.py）
//   { bbox, taxi: [[経度, 緯度, 名前, 夜間なら1, 営業時間]], bus: [[経度, 緯度, 名前]] }
import { fetchT } from './sources.js?v=75';

export const STOPS_URL = new URL('../data/kobe-stops.json', import.meta.url).href;

// 地図に出す形（GeoJSON）。kind：taxi / taxi-night / bus
export function stopsGeoJSON(j) {
  const features = [];
  for (const [lng, lat, name, night, hours] of (j && j.taxi) || []) {
    features.push({ type: 'Feature', properties: { kind: night ? 'taxi-night' : 'taxi', name: name || '', hours: hours || '' }, geometry: { type: 'Point', coordinates: [lng, lat] } });
  }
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

// タップした時の説明
export function stopText(p) {
  const what = p.kind === 'bus' ? 'バス停' : p.kind === 'taxi-night' ? '夜間タクシー乗り場' : 'タクシー乗り場';
  const nm = p.name && !p.name.includes(what) ? `${p.name}（${what}）` : p.name || what;
  return p.hours ? `${nm}・${p.hours}` : p.kind === 'bus' ? `${nm}：バス停の前後10mは駐停車禁止` : nm;
}
