// 外部の無料データソース
// ・Overpass API（OpenStreetMap）：駅・ホテル・病院・繁華街・商業施設・観光地
// ・Open-Meteo：現在の降水（※商用利用は有料プランが必要）
// ・ODPT（公共交通オープンデータ）：運行情報（任意・要無料登録キー）

// タイムアウト付き fetch（応答のないサーバーで止まらないように）
export async function fetchT(url, opt = {}, ms = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opt, signal: ctl.signal }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? '応答がありません' : e.message); }
  finally { clearTimeout(t); }
}

export const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// Overpass の応答を読む。混雑・時間切れの時は JSON ではなく XML・HTML のエラーページ（200 のことも）が返るので、
// JSON として読めなければ失敗として扱い、エラーページの中の説明（remark）を短く拾う
export function parseOverpass(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t);
      if (!j.elements) return { err: 'データがありません' };
      if (!j.elements.length && j.remark) return { err: String(j.remark).slice(0, 80) };
      return { json: j };
    } catch { /* 下へ */ }
  }
  const m = /<remark>([\s\S]*?)<\/remark>|<p><strong[^>]*>Error<\/strong>:([\s\S]*?)<\/p>/i.exec(t);
  const why = m ? (m[1] || m[2]).replace(/<[^>]+>/g, '').trim() : '';
  return { err: /timed? ?out|timeout/i.test(why) ? '時間切れ' : /too many|rate|load|busy/i.test(why) ? '混雑' : why ? why.slice(0, 60) : 'サーバーが混雑しています' };
}

// 取る地点の種類。full が取れない時（混雑・時間切れ）は、件数の多い観光地を外した軽い問い合わせで取り直す
const SPOT_LINES = (a, full) => [
  `node["railway"="station"]${a};`,
  `node["railway"="halt"]["name"]${a};`,
  `nwr["tourism"="hotel"]${a};`,
  `nwr["amenity"="hospital"]${a};`,
  `node["amenity"~"^(bar|pub|nightclub|karaoke_box)$"]${a};`,
  `nwr["shop"~"^(mall|department_store)$"]${a};`,
  ...(full ? [`nwr["tourism"~"^(attraction|museum|zoo|aquarium|theme_park)$"]["name"]${a};`] : []),
].join('\n');

async function overpass(q) {
  let lastErr = '';
  for (const ep of OVERPASS) {
    try {
      const res = await fetchT(ep, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }, 25000);
      if (!res.ok) { lastErr = res.status === 429 ? '混雑' : res.status === 504 ? '時間切れ' : String(res.status); continue; }
      const r = parseOverpass(await res.text());
      if (r.json) return { json: r.json };
      lastErr = r.err;
    } catch (e) { lastErr = e.message; }
  }
  return { err: lastErr };
}

// サイトに置いた需要スポット（GitHub Actions で週1回、OpenStreetMap から作る。tools/build_spots.py）。
// 公開の Overpass サーバーは混雑・故障で止まることがあるので、範囲の中ならまずこれを使う
export const LOCAL_SPOTS_URL = new URL('../data/kobe-spots.json', import.meta.url).href;
let localSpots = null; // 読み込んだもの（1回だけ読む）
async function loadLocalSpots(url) {
  if (!localSpots || localSpots.url !== url) {
    localSpots = { url, p: (async () => {
      const res = await fetchT(url, {}, 20000);
      if (!res.ok) throw new Error(String(res.status));
      const j = await res.json();
      if (!j || !Array.isArray(j.elements) || !Array.isArray(j.bbox)) throw new Error('形が違います');
      return j;
    })() };
    localSpots.p.catch(() => { localSpots = null; }); // 失敗したら次は読み直す
  }
  return localSpots.p;
}
const M_LAT = 110540;
function within(el, [lng, lat], r) {
  const dx = (el.lon - lng) * 111320 * Math.cos((lat * Math.PI) / 180), dy = (el.lat - lat) * M_LAT;
  return dx * dx + dy * dy <= r * r;
}
// 円（中心・半径 m）が範囲 [西,南,東,北] の中に収まるか
function inBox([w, s, e, n], [lng, lat], r) {
  const rx = r / (111320 * Math.cos((lat * Math.PI) / 180)), ry = r / M_LAT;
  return lng - rx >= w && lng + rx <= e && lat - ry >= s && lat + ry <= n;
}

// local：サイトに置いた需要スポットの URL（null で使わない）
export async function fetchSpots(center, radiusM = 6000, { local = LOCAL_SPOTS_URL } = {}) {
  // サイトのファイル（営業区域）からは広く取れる（拠点エリアまで。最大40km）。公開の Overpass サーバーには10kmまで
  const rl = Math.min(40000, Math.round(radiusM)), r = Math.min(10000, rl);
  const [lng, lat] = center;
  let json = null, full = true, localErr = '', source = 'site';
  if (local) {
    try {
      const j = await loadLocalSpots(local);
      // 中心が範囲の中ならサイトのファイルを使う（範囲の外の地点は営業区域の外なので、行き先にならない）
      if (inBox(j.bbox, center, 0)) json = { elements: j.elements.filter((el) => within(el, center, rl)) };
    } catch (e) { localErr = e.message; }
  }
  if (!json) {
    source = 'overpass';
    const a = `(around:${r},${lat},${lng})`;
    // 公開サーバーが混雑・不通のときは別のサーバーを試し、それでもだめなら軽い問い合わせで
    let got = await overpass(`[out:json][timeout:40];(\n${SPOT_LINES(a, true)}\n);out center tags;`);
    if (!got.json) { full = false; got = await overpass(`[out:json][timeout:30];(\n${SPOT_LINES(a, false)}\n);out center tags;`); }
    if (!got.json) throw new Error(`需要スポットの取得に失敗しました（地図データのサーバーが${got.err || '応答しません'}${localErr ? '・サイトの地点も読めません' : ''}）`);
    json = got.json;
  }
  const spots = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    const lat2 = el.lat ?? (el.center && el.center.lat);
    const lng2 = el.lon ?? (el.center && el.center.lon);
    if (lat2 == null) continue;
    let cat = null;
    if (t.railway === 'station' || t.railway === 'halt') cat = 'station';
    else if (t.tourism === 'hotel') cat = 'hotel';
    else if (t.amenity === 'hospital') cat = 'hospital';
    else if (/^(bar|pub|nightclub|karaoke_box)$/.test(t.amenity || '')) cat = 'nightlife';
    else if (/^(mall|department_store)$/.test(t.shop || '')) cat = 'shopping';
    else if (/^(attraction|museum|viewpoint|zoo|aquarium|theme_park)$/.test(t.tourism || '')) cat = 'sight';
    if (!cat) continue;
    const name = t['name:ja'] || t.name || null;
    spots.push({
      id: `${el.type}/${el.id}`,
      name: cat === 'nightlife' ? null : name ? (cat === 'station' && !/駅$/.test(name) ? name + '駅' : name) : null,
      lng: lng2,
      lat: lat2,
      cat,
    });
  }
  spots.full = full;
  spots.source = source;
  return spots;
}

// 天気と体感温度：{ weather: clear | rain | heavy, temp: 体感温度（℃。取れなければ null） }
export function readWeather(j) {
  const mm = j.current?.precipitation ?? 0;
  const code = j.current?.weather_code ?? 0;
  const t = j.current?.apparent_temperature ?? j.current?.temperature_2m;
  const weather = mm >= 4 || [65, 67, 75, 82, 86, 95, 96, 99].includes(code) ? 'heavy' : mm > 0.1 || (code >= 51 && code <= 86) ? 'rain' : 'clear';
  return { weather, temp: typeof t === 'number' && isFinite(t) ? t : null };
}
export async function fetchWeatherInfo([lng, lat]) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&current=precipitation,weather_code,temperature_2m,apparent_temperature&timezone=Asia%2FTokyo`;
  const res = await fetchT(url, {}, 10000);
  if (!res.ok) throw new Error('天気の取得に失敗しました');
  return readWeather(await res.json());
}
export async function fetchWeather(c) { return (await fetchWeatherInfo(c)).weather; }

// ODPT の運行情報から「平常運転」以外を検出
export async function fetchRailDisruption(consumerKey) {
  const url = `https://api.odpt.org/api/v4/odpt:TrainInformation?acl:consumerKey=${encodeURIComponent(consumerKey)}`;
  const res = await fetchT(url, {}, 15000);
  if (!res.ok) throw new Error('運行情報の取得に失敗しました');
  const list = await res.json();
  const bad = [];
  for (const it of list) {
    const text = (it['odpt:trainInformationText'] && (it['odpt:trainInformationText'].ja || it['odpt:trainInformationText'].en)) || '';
    if (text && !/平常|通常|normal/i.test(text)) bad.push(text);
  }
  return bad;
}
