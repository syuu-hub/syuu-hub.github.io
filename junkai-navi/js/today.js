// 今日の営業から学ぶ：空車で回っても乗せられなかったエリアは、今日は見込みより弱いとみなす（ベイズの更新）
//
// 行動の根拠
//  ・サンクコスト（埋没費用）の誤り（Arkes & Blumer 1985）・ギャンブラーの誤謬（Tversky & Kahneman 1971）：
//    「ここまで回ったのだから、もうすぐ乗せられるはず」と、空振りの続くエリアに長くとどまりがち。
//    乗車がポアソン過程なら、待った時間は次の乗車を近づけない（無記憶性）。空振りは「今日はこのエリアが弱い」という証拠として使う
//  ・限界値定理（最適採餌理論。Charnov 1976）：今いる所の取れ高が、全体の平均の取れ高を下回ったら移る。
//    空振りでエリアの見込みが下がると、行き先の選び方（空車の時間あたりの期待収入）で、自然にほかのエリアへ移る
// 数学：エリアの今日の倍率 m に、平均1・形 A のガンマ分布を事前に置く（ガンマ・ポアソン）。
//   見込み E 件分（Σ λ・空車でいた時間）回って k 件乗せたら、m の事後の平均 =（A + k）÷（A + E）
//   A が大きいほど、1日の空振りでは変えない。営業ログでは、同じ日に近く（500m）で続けて乗せる割合（9.7%）が
//   別の日（10.3%）と変わらず、日ごとの差は小さいので、A = 4（見込み4件分の空振りで 0.5倍）と控えめにする
//  ・時間がたつと、新しいお客様が来る・状況が変わるので、記録は2時間で半分に（半減期）。日が変わったら（朝5時）消す
import { serviceDay } from './calendar.js?v=101';

export const TODAY = { A: 4, HALF_MIN: 120, LO: 0.4, HI: 1.5, MIN_E: 0.2 };
const dayKey = (t) => serviceDay(new Date(t)).toDateString();

export class TodayLearner {
  constructor(json = null) {
    this.day = null; this.cells = {};
    if (json && json.day && json.cells) { this.day = json.day; this.cells = json.cells; }
  }
  toJSON() { return { day: this.day, cells: this.cells }; }
  // 日が変わったら消す。古い記録は半減期で弱める
  _at(t, key, create) {
    const d = dayKey(t);
    if (this.day !== d) { this.day = d; this.cells = {}; }
    let c = this.cells[key];
    if (!c) { if (!create) return null; c = this.cells[key] = { E: 0, k: 0, min: 0, t }; }
    if (t > c.t) { const f = 0.5 ** ((t - c.t) / 60e3 / TODAY.HALF_MIN); c.E *= f; c.k *= f; c.min *= f; c.t = t; }
    return c;
  }
  // 空車で key のエリアに dtMin 分いた。lam は今日の分を入れない見込み（1分あたりの乗車の起きやすさ）
  expose(t, key, lam, dtMin) {
    if (!(dtMin > 0) || !(lam >= 0)) return;
    const c = this._at(t, key, true);
    c.E += lam * dtMin; c.min += dtMin;
  }
  // key のエリアで乗せた（休止＝お客様を乗せた）
  pickup(t, key) { this._at(t, key, true).k += 1; }
  // 今日の倍率（記録が少なければ1）
  factor(key, t = Date.now()) {
    const c = this._at(t, key, false);
    if (!c || (c.E < TODAY.MIN_E && !c.k)) return 1;
    return Math.min(TODAY.HI, Math.max(TODAY.LO, (TODAY.A + c.k) / (TODAY.A + c.E)));
  }
  info(key, t = Date.now()) {
    const c = this._at(t, key, false);
    return c ? { E: c.E, k: c.k, min: c.min, f: this.factor(key, t) } : null;
  }
}
