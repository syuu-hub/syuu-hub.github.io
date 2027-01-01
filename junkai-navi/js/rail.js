// 鉄道の運行情報（遅延・運転見合わせ）で、乱れている路線の駅のまわりの需要を上げる
//
// 運行情報は GitHub Actions が10分ごとに各社の公式サイトから集めて data/rail.json に置く（tools/fetch_rail.mjs）。
// スマホから各社のサイトは直接読めない（ほかのサイトからの読み込みを許していない）ため。
// 電車が止まる・遅れると、駅からタクシーに乗り換えるお客様が増える（全国ハイヤー・タクシー連合会の資料でも繁忙の要因）。
// 乱れている区間の駅だけを強く上げる：遅延 ×RAIL.DELAY、運転見合わせ・運休 ×RAIL.STOP。同じ路線の区間の外の駅は ×RAIL.LINE（直通の列車も遅れる）。
// 区間の両端が営業区域の中の駅でなければ（例：神戸〜姫路）、路線の全部の駅を区間とみなす
// Actions の定期実行は遅れることがあり、止まることもあるので、RAIL.MAX_AGE_MIN 分より古い情報は使わない
export const RAIL = { DELAY: 1.5, STOP: 2.2, LINE: 1.2, MAX_AGE_MIN: 90 };

// 路線（営業区域の中の駅を、路線の順に。名前は地図データ data/kobe-spots.json の駅名と同じ）。branch：支線の駅 → つながる駅
export const LINES = {
  jr_kobe: { name: 'JR神戸線', co: 'JR西日本', stations: ['魚住', '大久保', '西明石', '明石', '朝霧', '舞子', '垂水', '塩屋', '須磨', '須磨海浜公園', '鷹取', '新長田', '兵庫', '神戸', '元町', '三ノ宮', '灘', '摩耶', '六甲道', '住吉', '摂津本山', '甲南山手', '芦屋', 'さくら夙川', '西宮', '甲子園口', '立花', '尼崎'], branch: { 和田岬: '兵庫' } },
  jr_takarazuka: { name: 'JR宝塚線', co: 'JR西日本', stations: ['尼崎', '塚口', '猪名寺', '伊丹', '北伊丹', '川西池田', '中山寺', '宝塚', '生瀬', '西宮名塩', '武田尾'] },
  jr_tozai: { name: 'JR東西線', co: 'JR西日本', stations: ['尼崎'] },
  sanyo: { name: '山陽電車', co: '山陽電気鉄道', stations: ['西代', '板宿', '東須磨', '月見山', '須磨寺', '山陽須磨', '須磨浦公園', '山陽塩屋', '滝の茶屋', '東垂水', '山陽垂水', '霞ヶ丘', '舞子公園', '西舞子', '大蔵谷', '人丸前', '山陽明石', '西新町', '林崎松江海岸', '藤江', '中八木', '江井ヶ島', '西江井ヶ島', '山陽魚住'] },
};

// JR西日本の運行情報（公式サイトが使うデータ api/v3/area_kinki_trafficinfo.json）の路線 → LINES
export const JR_KEYS = { kobesanyo: 'jr_kobe', takarazuka: 'jr_takarazuka', fukuchiyama: 'jr_takarazuka', tozai: 'jr_tozai' };

// 状況の文 → 強さ（2：運転見合わせ・運休、1：遅延・一部運休）
export const levelOf = (status) => (/見合わせ|運転中止|運休/.test(status || '') && !/一部/.test(status || '') ? 2 : 1);

// JR西日本のデータを読む
export function parseJR(json) {
  const out = [];
  for (const [k, v] of Object.entries((json && json.lines) || {})) {
    const id = JR_KEYS[k];
    if (!id || !v) continue;
    const sec = v.section && v.section.from ? (v.section.to ? `${v.section.from}〜${v.section.to}` : v.section.from) : '';
    out.push({ id, name: LINES[id].name, status: v.status || '遅延', cause: v.cause || '', section: sec, level: levelOf(v.status) });
  }
  // 同じ路線（JR宝塚線・福知山線）は強い方だけ
  const m = new Map();
  for (const x of out) if (!m.has(x.id) || m.get(x.id).level < x.level) m.set(x.id, x);
  return [...m.values()];
}

// 山陽電車のトップページ（運行情報の欄）を読む。欄が見つからなければ null（読み取れなかった）
export function parseSanyo(html) {
  const m = /p-railway-info-wigdet__text[\s\S]*?<dd>([\s\S]*?)<\/dd>/.exec(html || '');
  if (!m) return null;
  const text = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (/ございません|平常/.test(text)) return [];
  const status = /見合わせ|運転を中止|運休/.test(text) ? '運転見合わせ' : '遅延';
  return [{ id: 'sanyo', name: LINES.sanyo.name, status, cause: text.slice(0, 60), section: '', level: levelOf(status) }];
}

// data/rail.json → 駅名ごとの需要の倍率（Map）。古い・読めない時は空
export function stationFactors(data, now = Date.now()) {
  const f = new Map();
  if (!data || !data.checked || !Array.isArray(data.lines)) return f;
  if ((now - Date.parse(data.checked)) / 60e3 > RAIL.MAX_AGE_MIN) return f;
  const up = (s, x) => f.set(s, Math.max(f.get(s) || 1, x));
  for (const l of data.lines) {
    const L = LINES[l.id];
    if (!L) continue;
    const x = l.level >= 2 ? RAIL.STOP : RAIL.DELAY, sec = new Set(sectionStations(L, l.section));
    for (const s of L.stations) up(s, sec.has(s) ? x : RAIL.LINE);
    for (const [b, to] of Object.entries(L.branch || {})) up(b, sec.has(to) ? x : RAIL.LINE);
  }
  return f;
}

// 区間（「神戸〜西明石」「全線」など）の駅。両端が路線の駅でなければ全部
export function sectionStations(L, section) {
  const m = /^(.+?)〜(.+)$/.exec(section || '');
  const i = m ? L.stations.indexOf(m[1]) : -1, j = m ? L.stations.indexOf(m[2]) : -1;
  if (i < 0 || j < 0) return L.stations.slice();
  return L.stations.slice(Math.min(i, j), Math.max(i, j) + 1);
}

// 路線ごとの、影響の出ている駅（区間の駅と支線の駅）。古い・読めない時は空
export function affected(data, now = Date.now()) {
  if (!stationFactors(data, now).size) return [];
  return data.lines.filter((l) => LINES[l.id]).map((l) => {
    const L = LINES[l.id], st = sectionStations(L, l.section);
    for (const [b, to] of Object.entries(L.branch || {})) if (st.includes(to)) st.push(b);
    return { ...l, stations: st };
  });
}

// 画面に出す短い文（例：JR神戸線 遅延（神戸〜西明石・14駅）・山陽電車 運転見合わせ（24駅））
export function railText(data, now = Date.now()) {
  return affected(data, now).map((l) => `${l.name} ${l.status}（${l.section ? `${l.section}・` : ''}${l.stations.length}駅）`).join('・');
}
