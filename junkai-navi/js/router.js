// ルート計算の切り替え：スマホの中の計算（神戸市全域。js/localrouter.js）を先に使い、範囲の外・道が見つからない・
// 道路網をまだ読み込めていない時は、ルートサーバー（Valhalla）に頼む
import { RouterError } from './valhalla.js?v=69';

export const GRAPH_URL = 'data/kobe-roads.bin.gz';

// 画面の側：Web Worker に頼んで、答えを待つ
export class LocalRouterClient {
  constructor(url = GRAPH_URL, makeWorker = () => new Worker(new URL('./router-worker.js?v=69', import.meta.url), { type: 'module' })) {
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
    if (this.mode !== 'server' && this.local && !this.local.info && !this.local.failed) {
      try { await Promise.race([this.local.load(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]); } catch { /* ルートサーバーへ */ }
    }
    if (this.useLocal(points)) {
      try {
        const r = await this.local[op](...args);
        this.last = 'local'; this.stats.local++;
        return r;
      } catch (e) {
        this.lastFallback = e.message;
        if (this.mode === 'local') throw e;
      }
    } else if (this.mode === 'local') {
      throw Object.assign(new RouterError('スマホの中の道路網（神戸市）の範囲の外です'), { code: 171 });
    }
    const r = await this.remote[op](...args);
    this.last = 'remote'; this.stats.remote++;
    return r;
  }
  route(from, to, opts = {}) { return this.run('route', [from.point, to, ...((opts && opts.via) || [])], [from, to, opts]); }
  matrix(from, targets) { return this.run('matrix', [from.point], [from, targets]); }
}
