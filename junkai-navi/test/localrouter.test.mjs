// TZ=Asia/Tokyo node test/localrouter.test.mjs — スマホの中のルート計算（tools/build_graph.py の道路網・js/localrouter.js）
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseGraph } from '../js/roadgraph.js';
import { LocalRouter } from '../js/localrouter.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('NG:', m); } else console.log('OK:', m); };
const load = (p) => { const b = gunzipSync(readFileSync(new URL(p, import.meta.url))); return parseGraph(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

// ===== テスト用の格子（tools/make_fixture.py）=====
// 北通 y0=34.6920・中通 y1=34.6911（東向きの一方通行）・南通 y2=34.6902、一丁目筋 x0=135.1900 〜 四丁目筋 x3=135.1933（約100m間隔）
const G = load('./fixtures/grid.bin.gz');
ok(G.nV === 12 && G.nE === 33 && G.nR === 1, `道路網：交差点 ${G.nV}・辺 ${G.nE}・右左折禁止 ${G.nR}（高速道路・有料道路・私道・駐車場の中の道・孤立した道は入らない。名前のある路地は入る）`);
ok(G.names.includes('中通') && !G.names.includes('阪神高速') && !G.names.includes('有料道路') && !G.names.includes('離れ小道') && !G.names.includes('六甲有料道路'), '名前：中通はある、高速道路・有料道路（印が無くても名前で）・孤立した道は無い');
const rt = new LocalRouter(G);
const X = [135.1900, 135.1911, 135.1922, 135.1933], Y = [34.6920, 34.6911, 34.6902];
const streetsOf = (r) => r.maneuvers.map((m) => `${m.ja}:${m.street}`).join(' > ');

// 駐車場の中を斜めに抜ける道（名前の無い service）は使わない：北通（二丁目筋の角）から中通（三丁目筋の角の先）へ
{
  const P950 = [135.19165, 34.69155];
  const near = (r) => r.coords.some((c) => Math.hypot((c[0] - P950[0]) * 91600, (c[1] - P950[1]) * 110540) < 20);
  const [r] = await rt.route({ point: [X[1], Y[0]], heading: 90 }, [X[2] + 0.0004, Y[1]], { alternates: 0 });
  ok(!near(r) && r.length > 150, `敷地の中の道を通らない（${r.length.toFixed(0)}m：${streetsOf(r)}）`);
  const [a] = await rt.route({ point: [X[1], Y[1] + 0.0001], heading: 180 }, [X[1], Y[2] - 0.0001], { alternates: 0 });
  ok(a.length < 150, `名前のある路地（小路）は使う（${a.length.toFixed(0)}m）`);
}

// 一方通行：中通を東へは通れるが、西へは通れない
{
  const [east] = await rt.route({ point: [X[0] + 0.0002, Y[1]], heading: 90 }, [X[3] - 0.0002, Y[1]], { alternates: 0 });
  ok(Math.abs(east.length - 260) < 40 && east.maneuvers.length === 0, `中通を東へまっすぐ（${east.length.toFixed(0)}m、案内なし）`);
  const [west] = await rt.route({ point: [X[3] - 0.0002, Y[0]], heading: 270 }, [X[0] + 0.0005, Y[1]], { alternates: 0 });
  ok(west.length > 400 && /左折:一丁目筋 > 左折:中通/.test(streetsOf(west)), `中通は東向きの一方通行なので、西の端から入る（${west.length.toFixed(0)}m：${streetsOf(west)}）`);
  const [wrong] = await rt.route({ point: [X[2] - 0.0002, Y[1]], heading: 270 }, [X[3], Y[0]], { alternates: 0 });
  ok(Math.abs(wrong.coords[0][1] - Y[1]) < 1e-5 && wrong.coords[1][0] > wrong.coords[0][0], `向きが逆（GPSの乱れ）でも、遠くの道へ飛ばずに今の道（中通）から一方通行の向きへ（${streetsOf(wrong)}）`);
}
// 曲がる案内：北通を東へ → 四丁目筋を右折（南）→ 南通の手前
{
  const [r] = await rt.route({ point: [X[0] + 0.0003, Y[0]], heading: 90 }, [X[3], Y[2] + 0.0003], { alternates: 0 });
  ok(r.maneuvers.some((m) => m.ja === '右折'), `北通を東へ → 南へ右折（${streetsOf(r)}）`);
  ok(r.coords[0][1] === Y[0] || Math.abs(r.coords[0][1] - Y[0]) < 1e-6, 'ルートは道の上から始まる');
  ok(r.time > r.length / (40 / 3.6) && r.time < 600, `時間 ${r.time.toFixed(0)}秒`);
}
// 右左折禁止：三丁目筋を南へ来て、中通（東）へは左折できない
{
  const [r] = await rt.route({ point: [X[2], Y[0] - 0.0003], heading: 180 }, [X[3] - 0.0002, Y[1]], { alternates: 0 });
  const viaBanned = r.maneuvers.some((m) => m.street === '中通' && Math.abs(r.coords.find((c, i) => r.cum[i] >= m.at - 1)[0] - X[2]) < 0.0002);
  ok(!viaBanned && r.length > 150, `三丁目筋から中通への左折禁止を守る（${r.length.toFixed(0)}m：${streetsOf(r)}）`);
}
// 向き：北通で西を向いていれば、西へ進んでから回る（その場でUターンしない）
{
  const [r] = await rt.route({ point: [X[1] + 0.0005, Y[0]], heading: 270 }, [X[3], Y[0]], { alternates: 0 });
  const b0 = r.coords[1][0] - r.coords[0][0];
  ok(b0 < 0 && !r.maneuvers.some((m) => m.uturn), `今の向き（西）に進み出す（${r.length.toFixed(0)}m：${streetsOf(r)}）`);
}
// 別ルート案と、通り抜ける地点
{
  const rs = await rt.route({ point: [X[0], Y[0] - 0.0002], heading: 180 }, [X[3], Y[2] + 0.0002], { alternates: 2 });
  ok(rs.length >= 2, `別ルート案 ${rs.length}本（${rs.map((r) => r.length.toFixed(0) + 'm').join('・')}）`);
  const [v] = await rt.route({ point: [X[0], Y[0] - 0.0002], heading: 180 }, [X[0] + 0.0002, Y[2]], { via: [[X[3], Y[1]]] });
  ok(v.coords.some((c) => Math.abs(c[0] - X[3]) < 0.0001), `通り抜ける地点を通る（${v.length.toFixed(0)}m）`);
}
// 道のりの距離（matrix）と、道が無い所
{
  const d = await rt.matrix({ point: [X[0] + 0.0002, Y[1]], heading: 90 }, [[X[3], Y[1]], [X[0], Y[2]], [135.25, 34.75]]);
  ok(d[0] > 200 && d[0] < 320 && d[1] > 250 && d[2] == null, `道のり：中通の東 ${d[0] && d[0].toFixed(0)}m・南西 ${d[1] && d[1].toFixed(0)}m・範囲外は無し`);
  let code = null;
  try { await rt.route({ point: [135.25, 34.75] }, [X[0], Y[0]]); } catch (e) { code = e.code; }
  ok(code === 171, '近くに道が無ければ、ルートサーバーと同じ番号（171）で知らせる');
  ok(rt.covers([X[1], Y[1]]) && !rt.covers([135.5, 34.7]), '範囲の中・外');
}

console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
