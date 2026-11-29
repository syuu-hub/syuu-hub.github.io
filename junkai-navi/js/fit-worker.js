// 需要モデルの交差検証を、画面とは別の処理（Web Worker）で行う（件数が多くても画面が止まらないように）
import { fitModel } from './model.js?v=51';
self.onmessage = (e) => {
  const { id, rides } = e.data || {};
  try { self.postMessage({ id, model: fitModel(rides) }); }
  catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
