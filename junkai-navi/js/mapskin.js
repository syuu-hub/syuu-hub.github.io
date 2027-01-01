// 地図の見た目（スキン）：よく使われる地図アプリのように、すっきりした配色にする（元の地図 OpenFreeMap「liberty」の色を塗り替える）
//  ・昼：明るい灰色の地面、白い道、大通りは黄色、高速道路は橙、公園は薄い緑、海・川は薄い青、建物は平らで薄い灰色
//  ・夜：紺色の地面、灰色の道、大通りは茶色がかった色、海は濃い紺（まぶしくない）
//  ・文字は灰色で控えめ。アプリの印（ルート・需要・看板・乗り場）は上に重ねるのでそのまま
// 形（線の太さ・出す範囲）は変えず、色と立体の建物だけを変える
export const SKIN = {
  light: {
    land: '#f3f3f1', residential: '#eeeeeb', park: '#cdeac3', wood: '#c4e4b8', water: '#a9d4f5', sand: '#f2ecd8',
    hospital: '#f9e3e3', school: '#f1ecde', cemetery: '#dfeadb', sport: '#d8eed0', airport: '#e9e9ec', runway: '#d6d6dc',
    building: '#e6e4df', buildingLine: '#d8d5cf',
    minor: '#ffffff', minorCase: '#d9d9d9', secondary: '#ffffff', secondaryCase: '#cfcfcf',
    primary: '#fde293', primaryCase: '#e9c25a', motorway: '#f8b55f', motorwayCase: '#dc8f36',
    path: '#d2d2d2', rail: '#bdbdbd', boundary: '#a9a3ba',
    text: '#5f6368', textHalo: '#ffffff', roadText: '#616161', poiText: '#7b7f84', waterText: '#4b7fb3',
  },
  dark: {
    land: '#222b38', residential: '#252f3c', park: '#22383a', wood: '#213534', water: '#142335', sand: '#2e3338',
    hospital: '#332c35', school: '#2c3038', cemetery: '#24332f', sport: '#233a35', airport: '#283140', runway: '#333d4c',
    building: '#2b3544', buildingLine: '#333e4e',
    minor: '#37404d', minorCase: '#1d2530', secondary: '#404a59', secondaryCase: '#1d2530',
    primary: '#6b604b', primaryCase: '#1d2530', motorway: '#7d6a48', motorwayCase: '#1b232d',
    path: '#343d49', rail: '#3f4856', boundary: '#5d5a72',
    text: '#a9b1be', textHalo: '#1a212b', roadText: '#8e97a5', poiText: '#8a909a', waterText: '#5c7fa6',
  },
};

// 元の地図の層の名前 → 塗る色（[性質, 色の名前] の並び）
function rules(id) {
  if (id === 'background') return [['background-color', 'land']];
  if (id === 'park' || id === 'landcover_grass') return [['fill-color', 'park'], ['fill-opacity', 1]];
  if (id === 'park_outline') return [['line-color', 'park']];
  if (id === 'landcover_wood') return [['fill-color', 'wood'], ['fill-opacity', 1]];
  if (id === 'landuse_residential') return [['fill-color', 'residential']];
  if (id === 'landuse_hospital') return [['fill-color', 'hospital']];
  if (id === 'landuse_school') return [['fill-color', 'school']];
  if (id === 'landuse_cemetery') return [['fill-color', 'cemetery']];
  if (id === 'landuse_pitch' || id === 'landuse_track') return [['fill-color', 'sport']];
  if (id === 'landcover_sand') return [['fill-color', 'sand']];
  if (id === 'water') return [['fill-color', 'water']];
  if (/^waterway/.test(id)) return [['line-color', 'water']];
  if (id === 'aeroway_fill') return [['fill-color', 'airport'], ['fill-opacity', 1]];
  if (/^aeroway_/.test(id)) return [['line-color', 'runway']];
  if (id === 'building') return [['fill-color', 'building'], ['fill-outline-color', 'buildingLine']];
  if (/^boundary/.test(id)) return [['line-color', 'boundary']];
  const m = /^(tunnel|road|bridge)_(.+)$/.exec(id);
  if (m) {
    const k = m[2], cas = /_casing$/.test(k);
    if (/hatching|rail/.test(k)) return [['line-color', 'rail']];
    if (/path_pedestrian/.test(k)) return cas ? [['line-color', 'land']] : [['line-color', 'path']];
    const cls = /^motorway/.test(k) ? 'motorway' : /^trunk_primary/.test(k) ? 'primary' : /^secondary_tertiary/.test(k) ? 'secondary' : /^(minor|street|link|service_track)/.test(k) ? 'minor' : null;
    if (cls) return [['line-color', cas ? cls + 'Case' : cls]];
  }
  if (/^label_|^airport$/.test(id)) return [['text-color', 'text'], ['text-halo-color', 'textHalo']];
  if (/^highway-name/.test(id)) return [['text-color', 'roadText'], ['text-halo-color', 'textHalo']];
  if (/^poi_/.test(id)) return [['text-color', 'poiText'], ['text-halo-color', 'textHalo']];
  if (/^water(way)?_.*label/.test(id)) return [['text-color', 'waterText'], ['text-halo-color', 'textHalo']];
  return null;
}

// 塗る：塗った層の名前の集まりを返す（夜の暗くする処理はそれ以外の層だけに使う）
export function applySkin(map, dark) {
  const pal = SKIN[dark ? 'dark' : 'light'], done = new Set();
  let layers;
  try { layers = map.getStyle().layers; } catch { return done; }
  for (const l of layers || []) {
    const r = rules(l.id);
    if (!r) continue;
    for (const [prop, v] of r) {
      try { map.setPaintProperty(l.id, prop, typeof v === 'string' ? pal[v] : v); } catch { /* この層には無い性質 */ }
    }
    done.add(l.id);
  }
  // 立体の建物は出さない（平らな建物だけ。すっきり見え、描く手間も減る）
  try { if (map.getLayer('building-3d')) map.setLayoutProperty('building-3d', 'visibility', 'none'); } catch { /* noop */ }
  return done;
}

export const _rules = rules; // テスト用
