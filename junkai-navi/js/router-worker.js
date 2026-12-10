// スマホの中のルート計算（js/localrouter.js）を、画面とは別の処理（Web Worker）で行う（地図の動きが止まらないように）
import { loadGraph } from './roadgraph.js?v=78';
import { LocalRouter } from './localrouter.js?v=78';

let router = null, loading = null;
async function ensure(url) {
  if (router) return router;
  if (!loading) loading = loadGraph(url).then((G) => (router = new LocalRouter(G))).catch((e) => { loading = null; throw e; });
  return loading;
}
self.onmessage = async (ev) => {
  const { id, op, args, url } = ev.data || {};
  try {
    const r = await ensure(url);
    let result;
    if (op === 'load') result = { bbox: r.G.bbox, vertices: r.G.nV, edges: r.G.nE, version: r.G.version };
    else if (op === 'route') result = r.routeSync(...args);
    else if (op === 'matrix') result = r.matrixSync(...args);
    else throw new Error(`unknown op ${op}`);
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: { message: String((e && e.message) || e), code: e && e.code } });
  }
};
