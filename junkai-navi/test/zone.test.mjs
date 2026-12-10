// 営業区域（神戸市域交通圏）と拠点エリア（js/zone.js・demand.js の evalArea）
import { readFileSync } from 'node:fs';
import { parseArea } from '../js/zone.js';
import { DemandEngine } from '../js/demand.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
const A = parseArea(JSON.parse(readFileSync(new URL('../data/kobe-area.json', import.meta.url))));
const P = { 三宮: [135.195, 34.694], 尼崎駅: [135.418, 34.72], 梅田: [135.498, 34.702], 三田駅: [135.225, 34.889], 伊丹空港: [135.438, 34.785], 明石駅: [134.993, 34.649], 二見: [134.89, 34.69], 加古川: [134.84, 34.757], 有馬: [135.247, 34.797], 宝塚駅: [135.36, 34.809], 猪名川町: [135.376, 34.895], 西宮北口: [135.358, 34.745] };
const inZ = Object.entries(P).filter(([, p]) => A.zone.contains(p)).map(([n]) => n);
ok(inZ.join() === '三宮,尼崎駅,伊丹空港,明石駅,有馬,宝塚駅,猪名川町,西宮北口', `営業区域の中：${inZ.join('・')}（梅田・三田・二見・加古川は外）`);
const names = A.areas.map((a) => a.name);
ok(names.includes('神戸市') && names.includes('神戸市中央区') && names.includes('尼崎市') && names.includes('明石市（瀬戸川以東）') && names.length === 18, `拠点エリアに選べる所 ${names.length}か所`);
const kobe = A.areas.find((a) => a.name === '神戸市'), chuo = A.areas.find((a) => a.name === '神戸市中央区'), ama = A.areas.find((a) => a.name === '尼崎市');
ok(kobe.contains(P.三宮) && !kobe.contains(P.尼崎駅) && chuo.contains(P.三宮) && !chuo.contains(P.有馬), '神戸市・中央区の中か');
const d = kobe.dist(P.尼崎駅);
ok(kobe.dist(P.三宮) === 0 && d > 5000 && d < 12000, `尼崎駅から神戸市まで ${Math.round(d)}m`);
ok(ama.contains(ama.center) && kobe.contains(kobe.center), '代表の点は中にある');

// 行き先の選び方：尼崎駅にいて、拠点＝神戸市
const dm = new DemandEngine();
const mk = (key, c, score = 1) => ({ key, center: c, score, dens: score * score, fare: 1, name: key });
const areas = [mk('西宮北口', P.西宮北口), mk('梅田', P.梅田, 3), mk('伊丹空港', P.伊丹空港), mk('三宮', P.三宮), mk('尼崎近く', [135.43, 34.718])];
dm.areas = new Map(areas.map((a) => [a.key, a]));
const from = P.尼崎駅;
const rank = (o) => dm.rank(from, 270, { minDistM: 300, ...o }).map((e) => e.area.key);
const ex = (o) => Object.fromEntries(dm.explain(from, 270, { minDistM: 300, ...o }).list.map((e) => [e.area.key, e.skip]));
const z = ex({ zone: A.zone });
ok(z.梅田 === 'zone' && !z.伊丹空港, '営業区域の外（梅田）は行き先にしない');
const r = ex({ zone: A.zone, home: kobe, homeMode: 'return', center: from, radiusM: 3000 });
ok(r.伊丹空港 === 'away' && r.尼崎近く === 'away' && !r.西宮北口 && !r.三宮, `帰りながら：神戸に近づく所だけ（${JSON.stringify(r)}）`);
const st = ex({ zone: A.zone, home: kobe, homeMode: 'stay' });
ok(st.西宮北口 === 'home' && !st.三宮, '拠点の中で巡回：神戸市の中だけ');
// 帰り道の途中は近い扱い（まっすぐ帰るより余分に走る分で測る）
const e1 = dm.explain(from, 270, { minDistM: 300, zone: A.zone, home: kobe, homeMode: 'return' }).list.find((e) => e.area.key === '西宮北口');
ok(e1.effM < e1.dist * 0.6, `西宮北口は帰り道の途中なので近い扱い（${Math.round(e1.dist)}m → ${Math.round(e1.effM)}m）`);
// 拠点に着いたら、その中で巡回
const inK = dm.explain(P.三宮, 0, { minDistM: 300, zone: A.zone, home: kobe, homeMode: 'return' }).list;
ok(inK.find((e) => e.area.key === '西宮北口').skip === 'home', '着いた後は拠点の外へは出ない');
ok(rank({ zone: A.zone, home: kobe, homeMode: 'return' }).length >= 1, '帰りながらでも行き先がある');
// 拠点エリアの中の需要がまだ無い時（需要はGPSのまわりだけ読む）：拠点エリアそのものへ向かう
const far = new DemandEngine();
far.areas = new Map([['尼崎近く', mk('尼崎近く', [135.43, 34.718])]]);
const st2 = far.rank(P.尼崎駅, 270, { minDistM: 300, zone: A.zone, home: kobe, homeMode: 'stay' });
ok(st2.length === 1 && st2[0].area.home && kobe.contains(st2[0].area.center) && kobe.dist(P.尼崎駅) - 1 < st2[0].dist && st2[0].dist < kobe.dist(P.尼崎駅) + 1500, `拠点の中の需要が無ければ、拠点エリアの一番近い所へ（${Math.round(st2[0] && st2[0].dist)}m・${far.areaName(st2[0] && st2[0].area)}）`);
ok(far.rank(P.尼崎駅, 270, { minDistM: 300, zone: A.zone }).length === 1 && !far.rank(P.尼崎駅, 270, { minDistM: 300, zone: A.zone })[0].area.home, '拠点エリアを使わない時は、ふだんの行き先');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
