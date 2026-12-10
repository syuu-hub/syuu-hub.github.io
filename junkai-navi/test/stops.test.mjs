// タクシー乗り場・バス停（地図に出すだけ。js/stops.js）
import { stopsGeoJSON, stopText, standScores, standLevels } from '../js/stops.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const j = { bbox: [134.93, 34.58, 135.33, 34.89], taxi: [[135.196, 34.695, '三宮駅 タクシー乗り場', 0, ''], [135.195, 34.693, '夜間タクシー乗り場', 1, '22:00-05:00'], [135.19, 34.69, '', 0, '']], bus: [[135.19, 34.691, '三宮駅前']] };
const g = stopsGeoJSON(j);
const kinds = g.features.map((f) => f.properties.kind);
ok(g.features.length === 4 && kinds.filter((k) => k === 'taxi').length === 2 && kinds.includes('taxi-night') && kinds.includes('bus'), `乗り場・夜間の乗り場・バス停を分ける（${kinds.join('・')}）`);
ok(stopText(g.features[1].properties) === '夜間タクシー乗り場・22:00-05:00・今の需要：低い', `夜間の乗り場の説明：${stopText(g.features[1].properties)}`);
ok(stopText(g.features[2].properties) === 'タクシー乗り場・今の需要：低い', '名前の無い乗り場');
// 需要度：日報の乗り場の乗車（時刻・曜日が近いほど重い）。無ければ需要エリアの強さ
const now = new Date(2026, 11, 9, 22, 0); // 水曜 22時
const day = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const near = (lng, lat, t) => ({ lng, lat, t });
const rides = [
  near(135.1961, 34.6951, day(2, 22)), near(135.1960, 34.6950, day(3, 21, 40)), near(135.1959, 34.6949, day(8, 22, 20)), // 三宮：同じ時間帯に3回（平日）
  near(135.1951, 34.6931, day(8, 13)), // 夜間乗り場の近く：昼に1回（時間帯が離れている）
];
const sc = standScores(j.taxi, rides, now);
ok(sc[0].n === 3 && sc[0].score > 2, `同じ時間帯に3回乗せた乗り場は点が高い（${sc[0].score.toFixed(2)}）`);
ok(sc[1].n === 1 && sc[1].score < 0.1, `時間帯の離れた乗車は軽い（${sc[1].score.toFixed(3)}）`);
const lv = standLevels(j.taxi, sc, (p) => (p[0] === 135.19 ? 4 : 0));
ok(lv[0] === 2 && lv[1] === 0 && lv[2] === 2, `需要度：高い・低い・（日報なし→需要エリア4で）高い（${lv.join(',')}）`);
const old = standScores(j.taxi, rides.map((r) => ({ ...r, t: r.t - 365 * 864e5 })), now);
ok(old[0].score < sc[0].score * 0.05, '1年前の乗車はほとんど効かない');
const g2 = stopsGeoJSON(j, lv);
ok(g2.features[0].properties.lv === 2 && g2.features[0].properties.sort === -2 && /今の需要：高い/.test(stopText(g2.features[0].properties)), '地図の点に需要度（高いほど先に置く）');
ok(/三宮駅前（バス停）/.test(stopText(g.features[3].properties)) && /駐停車禁止/.test(stopText(g.features[3].properties)), `バス停の説明：${stopText(g.features[3].properties)}`);
ok(stopsGeoJSON(null).features.length === 0, '読めない時は何も出さない');
// 巡回の行き先・需要には入れない：需要の地点（js/sources.js の fetchSpots）は乗り場・バス停を拾わない
const { fetchSpots } = await import('../js/sources.js');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ bbox: j.bbox, elements: [{ type: 'node', id: 1, lat: 34.695, lon: 135.196, tags: { amenity: 'taxi', name: '乗り場' } }, { type: 'node', id: 2, lat: 34.695, lon: 135.1961, tags: { railway: 'station', name: '三宮' } }] }) });
const sp = await fetchSpots([135.1955, 34.695], 3000, { local: 'x' });
ok(sp.length === 1 && sp[0].cat === 'station', '乗り場は需要の地点（行き先の候補）に入らない');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
