// 需要モデルの交差検証を、画面とは別の処理（Web Worker）で行う（件数が多くても画面が止まらないように）
import { fitModel } from './model.js?v=101';
self.onmessage = (e) => {
  const { id, rides, spots, drops } = e.data || {};
  try { self.postMessage({ id, model: fitModel(rides, undefined, { spots: spots || [], drops: drops || [] }) }); }
  catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
