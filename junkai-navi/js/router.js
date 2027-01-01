// ルート計算：スマホの中の計算（営業区域＝神戸市域交通圏。js/localrouter.js）だけを使う（ルートサーバーには接続しない）
// HybridRouter は remote（ルートサーバー）を渡した時だけ、範囲の外などをそちらに頼む（テスト・将来用）
import { RouterError } from './valhalla.js?v=101';

// 道路網はタイルに分けてある（tools/split_graph.mjs）。GPSのまわりとルートが通る範囲だけを読む（js/router-worker.js）
export const GRAPH_URL = 'data/roads/index.json';

// 画面の側：Web Worker に頼んで、答えを待つ
export class LocalRouterClient {
  constructor(url = GRAPH_URL, makeWorker = () => new Worker(new URL('./router-worker.js?v=101', import.meta.url), { type: 'module' })) {
    // Worker の中では、場所は Worker のファイル（js/）から数えられるので、画面の場所から数えた完全な URL にしておく
    this.url = typeof location !== 'undefined' ? new URL(url, location.href).href : url; this.makeWorker = makeWorker;
    this.worker = null; this.seq = 0; this.wait = new Map();
    this.info = null; this.failed = null; this.ready = null;
  }
  call(op, args = []) {
    if (!this.worker) {
      this.worker = this.makeWorker();
      this.worker.onmessage = (ev) => {
        const { id, result, error } = ev.data || {};
        const w = this.wait.get(id);
        if (!w) return;
        this.wait.delete(id);
        if (error) { const e = new RouterError(error.message); e.code = error.code; w.reject(e); } else w.resolve(result);
      };
      this.worker.onerror = (ev) => { for (const w of this.wait.values()) w.reject(new RouterError(ev.message || '道路網の計算でエラー')); this.wait.clear(); };
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.wait.set(id, { resolve, reject }); this.worker.postMessage({ id, op, args, url: this.url }); });
  }
  // 道路網を読み込む（1回だけ）。読み込めなければ failed に理由
  load() {
    if (!this.ready) this.ready = this.call('load').then((i) => (this.info = i)).catch((e) => { this.failed = e.message; this.ready = null; throw e; });
    return this.ready;
  }
  covers(p, marginM = 300) {
    if (!this.info) return false;
    const [w, s, e, n] = this.info.bbox, d = marginM / 111000;
    return p[0] >= w - d && p[0] <= e + d && p[1] >= s - d && p[1] <= n + d;
  }
  // GPSのまわり（と進む向きの先）のタイルを前もって読ませる（答えは待たない）
  focus(p, heading = null) {
    if (!p) return;
    this.call('focus', [p, heading]).then((r) => { if (r && !r.skipped) this.loaded = r; }, () => {});
  }
  route(from, to, opts) { return this.call('route', [from, to, opts || {}]); }
  matrix(from, targets) { return this.call('matrix', [from, targets]); }
}

// どちらで計算したか（last）と、スマホの中で計算できなかった理由（lastFallback）を残す
export class HybridRouter {
  constructor(local, remote, { mode = 'auto' } = {}) {
    this.local = local; this.remote = remote; this.mode = mode;
    this.last = null; this.lastFallback = null; this.stats = { local: 0, remote: 0 };
  }
  useLocal(points) {
    return this.mode !== 'server' && this.local && this.local.info && points.every((p) => this.local.covers(p));
  }
  async run(op, points, args) {
    if (this.mode !== 'server' && this.local && !this.local.info) {
      if (this.remote) {
        if (!this.local.failed) try { await Promise.race([this.local.load(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]); } catch { /* ルートサーバーへ */ }
      } else {
        // ルートサーバーが無い時は、読み込み終わるまで待つ（読めなかった時は理由を出す。次の計算でもう一度読む）
        try { await this.local.load(); } catch (e) { throw Object.assign(new RouterError(`道路網を読み込めません（${e.message}）`), { code: 0 }); }
      }
    }
    if (this.useLocal(points)) {
      try {
        const r = await this.local[op](...args);
        this.last = 'local'; this.stats.local++;
        return r;
      } catch (e) {
        this.lastFallback = e.message;
        if (this.mode === 'local' || !this.remote) throw e;
      }
    } else if (this.mode === 'local' || !this.remote) {
      throw Object.assign(new RouterError('スマホの中の道路網（神戸市域交通圏）の範囲の外です'), { code: 171 });
    }
    const r = await this.remote[op](...args);
    this.last = 'remote'; this.stats.remote++;
    return r;
  }
  route(from, to, opts = {}) { return this.run('route', [from.point, to, ...((opts && opts.via) || [])], [from, to, opts]); }
  matrix(from, targets) { return this.run('matrix', [from.point], [from, targets]); }
}
