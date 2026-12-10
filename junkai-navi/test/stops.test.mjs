// タクシー乗り場・バス停（地図に出すだけ。js/stops.js）
import { stopsGeoJSON, stopText } from '../js/stops.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const j = { bbox: [134.93, 34.58, 135.33, 34.89], taxi: [[135.196, 34.695, '三宮駅 タクシー乗り場', 0, ''], [135.195, 34.693, '夜間タクシー乗り場', 1, '22:00-05:00'], [135.19, 34.69, '', 0, '']], bus: [[135.19, 34.691, '三宮駅前']] };
const g = stopsGeoJSON(j);
const kinds = g.features.map((f) => f.properties.kind);
ok(g.features.length === 4 && kinds.filter((k) => k === 'taxi').length === 2 && kinds.includes('taxi-night') && kinds.includes('bus'), `乗り場・夜間の乗り場・バス停を分ける（${kinds.join('・')}）`);
ok(stopText(g.features[1].properties) === '夜間タクシー乗り場・22:00-05:00', `夜間の乗り場の説明：${stopText(g.features[1].properties)}`);
ok(stopText(g.features[2].properties) === 'タクシー乗り場', '名前の無い乗り場');
ok(/三宮駅前（バス停）/.test(stopText(g.features[3].properties)) && /駐停車禁止/.test(stopText(g.features[3].properties)), `バス停の説明：${stopText(g.features[3].properties)}`);
ok(stopsGeoJSON(null).features.length === 0, '読めない時は何も出さない');
// 巡回の行き先・需要には入れない：需要の地点（js/sources.js の fetchSpots）は乗り場・バス停を拾わない
const { fetchSpots } = await import('../js/sources.js');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ bbox: j.bbox, elements: [{ type: 'node', id: 1, lat: 34.695, lon: 135.196, tags: { amenity: 'taxi', name: '乗り場' } }, { type: 'node', id: 2, lat: 34.695, lon: 135.1961, tags: { railway: 'station', name: '三宮' } }] }) });
const sp = await fetchSpots([135.1955, 34.695], 3000, { local: 'x' });
ok(sp.length === 1 && sp[0].cat === 'station', '乗り場は需要の地点（行き先の候補）に入らない');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
