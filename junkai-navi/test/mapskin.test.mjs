// 地図の見た目（js/mapskin.js）：元の地図の層ごとに、昼・夜の配色で塗る
import { SKIN, applySkin, _rules as rules } from '../js/mapskin.js';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'OK' : 'NG'}: ${m}`); if (!c) fails++; };
const color = (id, prop) => { const r = rules(id); const x = r && r.find(([p]) => p === prop); return x && x[1]; };
ok(color('road_trunk_primary', 'line-color') === 'primary' && color('road_trunk_primary_casing', 'line-color') === 'primaryCase', '大通り（国道・主要道）は黄色、ふちは濃い黄色');
ok(color('bridge_motorway', 'line-color') === 'motorway' && color('tunnel_motorway_link', 'line-color') === 'motorway', '高速道路は橙（橋・トンネル・出入口も）');
ok(color('road_minor', 'line-color') === 'minor' && color('bridge_street', 'line-color') === 'minor', 'ふつうの道は白');
ok(color('road_major_rail', 'line-color') === 'rail' && color('tunnel_transit_rail_hatching', 'line-color') === 'rail', '線路は灰色');
ok(color('water', 'fill-color') === 'water' && color('park', 'fill-color') === 'park' && color('background', 'background-color') === 'land', '海・公園・地面');
ok(color('label_city', 'text-color') === 'text' && color('poi_r1', 'text-color') === 'poiText' && color('highway-name-major', 'text-color') === 'roadText', '文字は灰色で控えめ');
ok(rules('route-line') === null && rules('jp-shield') === null && rules('stops-taxi') === null, 'アプリの印（ルート・看板・乗り場）は塗らない');
const names = new Set(['land', 'residential', 'park', 'wood', 'water', 'sand', 'hospital', 'school', 'cemetery', 'sport', 'airport', 'runway', 'building', 'buildingLine', 'minor', 'minorCase', 'secondary', 'secondaryCase', 'primary', 'primaryCase', 'motorway', 'motorwayCase', 'path', 'rail', 'boundary', 'text', 'textHalo', 'roadText', 'poiText', 'waterText']);
ok(['light', 'dark'].every((t) => [...names].every((n) => /^#[0-9a-f]{6}$/.test(SKIN[t][n]))), '昼・夜とも全部の色がある');
// 地図に塗る（偽の地図）
const set = [], lay = [];
const map = { getStyle: () => ({ layers: [{ id: 'background' }, { id: 'road_minor' }, { id: 'route-line' }, { id: 'building-3d' }] }), setPaintProperty: (...a) => set.push(a), setLayoutProperty: (...a) => lay.push(a), getLayer: (id) => id === 'building-3d' };
const done = applySkin(map, true);
ok(done.has('background') && done.has('road_minor') && !done.has('route-line'), '塗った層を返す（それ以外は夜に元の色を暗くする）');
ok(set.some(([id, p, v]) => id === 'road_minor' && p === 'line-color' && v === SKIN.dark.minor), '夜は夜の配色');
ok(lay.some(([id, p, v]) => id === 'building-3d' && p === 'visibility' && v === 'none'), '立体の建物は出さない');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
