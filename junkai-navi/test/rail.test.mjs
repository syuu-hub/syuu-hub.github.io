// 鉄道の運行情報の読み取りと、乱れている区間の駅の需要（TZ=Asia/Tokyo node test/rail.test.mjs）
import { parseJR, parseSanyo, stationFactors, affected, railText, sectionStations, LINES, RAIL } from '../js/rail.js';
import { poiWeight } from '../js/poi.js';
let ng = 0;
const ok = (c, m) => { console.log(`${c ? 'OK' : 'NG'} ${m}`); if (!c) ng++; };

const jr = parseJR({ lines: {
  kobesanyo: { section: { from: '神戸', to: '西明石' }, status: '遅延', cause: '強風' },
  fukuchiyama: { section: { from: '全線', to: null }, status: '運転見合わせ', cause: '人身事故' },
  takarazuka: { section: { from: '尼崎', to: '宝塚' }, status: '遅延' },
  osakaloop: { section: { from: '全線' }, status: '遅延' },
} });
ok(jr.length === 2, `JR：神戸に関係する路線だけ（${jr.map((l) => l.id)}）`);
ok(jr.find((l) => l.id === 'jr_takarazuka').level === 2, 'JR宝塚線・福知山線は強い方（運転見合わせ）');
ok(parseJR({ lines: { kobesanyo: { status: '一部列車運休' } } })[0].level === 1, '一部運休は遅延と同じ強さ');

ok(parseSanyo('<dl class="p-railway-info-wigdet__text"><dt>運行情報</dt><dd><a>現在、30分以上の列車の遅れはございません</a></dd></dl>').length === 0, '山陽：遅れなし');
const sy = parseSanyo('<dl class="p-railway-info-wigdet__text"><dt>運行情報</dt><dd><a>人身事故のため、全線で運転を見合わせています</a></dd></dl>');
ok(sy.length === 1 && sy[0].level === 2, '山陽：運転見合わせ');
ok(parseSanyo('<html>作りが変わった</html>') === null, '山陽：欄が無ければ読み取れなかった（null）');

const sec = sectionStations(LINES.jr_kobe, '神戸〜西明石');
ok(sec[0] === '西明石' && sec[sec.length - 1] === '神戸' && sec.length === 12, `区間の駅 ${sec.length}駅`);
ok(sectionStations(LINES.jr_kobe, '神戸〜姫路').length === LINES.jr_kobe.stations.length, '区間の端が区域の外なら全部');

const now = Date.parse('2027-01-01T05:30:00Z');
const data = { checked: '2027-01-01T05:20:00Z', src: { jr: 'ok', sanyo: 'ok' }, lines: [{ id: 'jr_kobe', name: 'JR神戸線', status: '遅延', section: '神戸〜西明石', level: 1 }] };
const f = stationFactors(data, now);
ok(f.get('須磨') === RAIL.DELAY && f.get('三ノ宮') === RAIL.LINE && !f.has('板宿'), `区間の中 ×${f.get('須磨')}・区間の外 ×${f.get('三ノ宮')}・ほかの路線は変えない`);
ok(f.get('和田岬') === RAIL.DELAY, '支線（和田岬）は兵庫が区間の中なら上げる');
const a = affected(data, now);
ok(a[0].stations.length === 13, `影響の出ている駅 ${a[0].stations.length}駅`);
ok(railText(data, now) === 'JR神戸線 遅延（神戸〜西明石・13駅）', railText(data, now));
ok(stationFactors(data, now + 2 * 3600e3).size === 0, '90分より古い情報は使わない');

const t = new Date('2027-01-05T18:00:00+09:00');
const w = (name, rail) => poiWeight({ cat: 'station', name }, t, 'clear', rail);
ok(Math.abs(w('須磨駅', f) / w('須磨駅', false) - RAIL.DELAY) < 1e-9, '地図の駅名（〜駅）でも倍率が効く');
ok(w('板宿駅', f) === w('板宿駅', false), '乱れていない駅はそのまま');
ok(Math.abs(w('板宿駅', true) / w('板宿駅', false) - 1.8) < 1e-9, '手動の「発生中」は全部の駅');

// 路線の駅名が地図データの駅名と合っているか
import { readFileSync } from 'node:fs';
const names = new Set(JSON.parse(readFileSync(new URL('../data/kobe-spots.json', import.meta.url))).elements.filter((e) => /station|halt/.test(e.tags && e.tags.railway)).map((e) => e.tags.name));
const miss = Object.values(LINES).flatMap((L) => [...L.stations, ...Object.keys(L.branch || {})]).filter((s) => !names.has(s));
ok(!miss.length, `駅名が地図データにある（無い駅：${miss.join('・') || 'なし'}）`);
process.exit(ng ? 1 : 0);
