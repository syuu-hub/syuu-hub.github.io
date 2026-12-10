// ルートサーバーに接続しない（js/router.js の HybridRouter に remote を渡さない時）
import { HybridRouter } from '../js/router.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK: ' : 'NG: ') + m); if (!c) fails++; };
let fetched = 0;
globalThis.fetch = async () => { fetched++; throw new Error('接続してはいけない'); };
const from = { point: [135.19, 34.69] };
// 読み込みに時間がかかっても待つ（以前は8秒でルートサーバーへ回していた）
let loads = 0;
const slow = { info: null, failed: null, load() { loads++; return new Promise((r) => setTimeout(() => { this.info = { bbox: [135, 34.5, 135.4, 34.9] }; r(this.info); }, 50)); }, covers(p) { return p[0] > 135 && p[0] < 135.4; }, route: async () => [{ ok: 1 }], matrix: async () => [1] };
const r1 = new HybridRouter(slow, null, { mode: 'local' });
ok((await r1.route(from, [135.2, 34.7]))[0].ok === 1 && r1.last === 'local', '道路網を読み込み終わるのを待って、スマホの中で計算');
// 範囲の外：ルートサーバーに頼まずエラー
let e1 = null; try { await r1.route(from, [139.7, 35.6]); } catch (e) { e1 = e; }
ok(e1 && /範囲の外/.test(e1.message) && e1.code === 171, `範囲の外はエラー（${e1 && e1.message}）`);
// 読み込めない：理由を出し、次の計算でもう一度読む
let n = 0;
const bad = { info: null, failed: null, load() { n++; this.failed = 'HTTP 404'; return Promise.reject(new Error('HTTP 404')); }, covers: () => true };
const r2 = new HybridRouter(bad, null, { mode: 'local' });
let e2 = null; try { await r2.route(from, [135.2, 34.7]); } catch (e) { e2 = e; }
try { await r2.matrix(from, [[135.2, 34.7]]); } catch { /* 2回目 */ }
ok(e2 && /道路網を読み込めません/.test(e2.message) && n === 2, `読めない時は理由を出し、次の計算で読み直す（${e2 && e2.message}・${n}回）`);
// 道が見つからない：そのままエラー（ルートサーバーへ回さない）
const nopath = { ...slow, info: { bbox: [135, 34.5, 135.4, 34.9] }, route: async () => { throw Object.assign(new Error('道が見つかりません'), { code: 442 }); } };
const r3 = new HybridRouter(nopath, null, { mode: 'local' });
let e3 = null; try { await r3.route(from, [135.2, 34.7]); } catch (e) { e3 = e; }
ok(e3 && e3.code === 442, '道が見つからない時もルートサーバーへ回さない');
ok(fetched === 0, 'ネットには一度も接続しない');
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
