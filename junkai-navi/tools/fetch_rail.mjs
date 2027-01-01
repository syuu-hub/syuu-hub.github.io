// 鉄道の運行情報（JR西日本・山陽・阪急・阪神・神戸電鉄・ポートライナー・六甲ライナー）を各社の公式サイトから集めて junkai-navi/data/rail.json に保存する（GitHub Actions で10分ごと）
// 使い方：node junkai-navi/tools/fetch_rail.mjs [出力ファイル]
// 中身が変わらない時は書き換えない（保存の記録を増やさない）。ただし、変わらなくても55分に1回は checked を新しくする
// （アプリは checked が90分より古い情報を使わないので、集めるのが止まった時に古い乱れの情報を使い続けない）
import { readFileSync, writeFileSync } from 'node:fs';
import { parseJR, parseSanyo, parseHankyu, parseHanshin, parseShintetsu, parseKNT } from '../js/rail.js';

const OUT = process.argv[2] || new URL('../data/rail.json', import.meta.url).pathname;
const UA = { 'User-Agent': 'junkai-navi rail-status (GitHub Actions)' };

async function get(url, type) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return type === 'json' ? await r.json() : await r.text();
  } finally { clearTimeout(t); }
}

const SOURCES = [
  { id: 'jr', url: 'https://www.train-guide.westjr.co.jp/api/v3/area_kinki_trafficinfo.json', type: 'json', parse: parseJR },
  { id: 'sanyo', url: 'https://www.sanyo-railway.co.jp/', type: 'text', parse: parseSanyo },
  { id: 'hankyu', url: 'https://www.hankyu.co.jp/railinfo/include/page_railinfo.html', type: 'text', parse: parseHankyu },
  { id: 'hanshin', url: 'https://www.hanshin.co.jp/', type: 'text', parse: parseHanshin },
  // 神戸新交通は https の証明書の設定が不完全（中間証明書が無い）で読めないため http で読む（公開の運行状況だけなので問題ない）
  { id: 'knt', url: 'http://www.knt-liner.co.jp/', type: 'text', parse: parseKNT },
  { id: 'shintetsu', load: async () => ({ summary: await get('https://www.shintetsu.co.jp/railinfo_common/json/top_summary.json', 'json'), info: await get('https://www.shintetsu.co.jp/railinfo_common/json/info.json', 'json').catch(() => null) }), parse: parseShintetsu },
];

const src = {}, lines = [];
for (const s of SOURCES) {
  try {
    const got = s.parse(s.load ? await s.load() : await get(s.url, s.type));
    if (!got) throw new Error('運行情報の欄が見つかりません（サイトの作りが変わった可能性）');
    lines.push(...got);
    src[s.id] = 'ok';
  } catch (e) {
    src[s.id] = 'error';
    console.error(`${s.id}: ${e.message}`);
  }
}
lines.sort((a, b) => a.id.localeCompare(b.id));

let old = null;
try { old = JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* 初めて */ }
const same = old && JSON.stringify({ src: old.src, lines: old.lines }) === JSON.stringify({ src, lines });
const fresh = old && old.checked && Date.now() - Date.parse(old.checked) < 55 * 60e3;
if (same && fresh) { console.log('変わりなし'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ checked: new Date().toISOString(), src, lines }, null, 1) + '\n');
console.log(`保存：${lines.length ? lines.map((l) => `${l.name} ${l.status}`).join('・') : '乱れなし'}（${Object.entries(src).map(([k, v]) => `${k}:${v}`).join(' ')}）`);
