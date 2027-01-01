// 効き目を確かめる実験（スイッチバック実験）
//
// 配車アプリ・宅配の会社（Uber・DoorDash・Lyft など）の技術ブログにある方法：機能を使う日と使わない日を入れ替えて、
// 日ごとの成績を比べる。天気・曜日・季節の違いは、どちらの日にも同じように入るので打ち消し合う。
// 割り当ては営業日ごとに、実験を始めた時に決めた種（seed）と日付から決まる（前もって予想できず、あとから同じ割り当てを再現できる）。
//
// 成績は営業ログ（タクシーアナライザの CSV）から：
//   ・営業1時間あたりの売上（売上 ÷（空車の時間＋乗せていた時間））← 判定に使う
//   ・空車1時間あたりの乗車数
// 数えるのは、巡回ナビを30分以上使った日だけ（使っていない日は、機能を使ったかどうかが成績に関係しない）。
// 差の確かさ：日ごとのばらつきから、比（使う日 ÷ 使わない日）の95%の幅を出す（日を単位にしたサンドイッチ分散。
// 日によって成績が大きく揺れても、幅が広くなるだけで誤った判定になりにくい）
import { serviceDay } from './calendar.js?v=101';

export const EXP = { MIN_RUN_MIN: 30, MIN_DAYS: 3, RIDE_MAX: 150 };
export const EXP_FEATURES = {
  dropValue: '降ろした先まで考える',
  waitMode: '配車を待つ走り方',
  calib: '需要の答え合わせ（空車で走った時間あたり）',
};

export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const expDay = (t) => ymd(serviceDay(new Date(t)));

// 種と日付から 0〜1 の値（同じ種・日付ならいつも同じ）
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// その日の割り当て：'on'（機能を使う日）・'off'（使わない日）・null（実験していない）
export function armFor(exp, date) {
  if (!exp || !exp.feature || !EXP_FEATURES[exp.feature] || !exp.start) return null;
  const day = ymd(serviceDay(date));
  if (day < exp.start) return null;
  return hash01(`${exp.seed}|${day}`) < 0.5 ? 'on' : 'off';
}

// 日ごとの空車の時間を合わせる（同じ日は長い方。その日の記録がそろっている方）
export function mergeEmptyDays(old, incoming) {
  const out = { ...(old || {}) };
  for (const [k, v] of Object.entries(incoming || {})) out[k] = Math.max(out[k] || 0, v); // 途中までの出力で短くならないように
  return out;
}

// 比 ΣO_on/ΣE_on ÷ ΣO_off/ΣE_off と、その95%の幅（日を単位にしたサンドイッチ分散、対数で）
export function ratioCI(on, off) {
  const part = (ds) => {
    const O = ds.reduce((a, d) => a + d.o, 0), E = ds.reduce((a, d) => a + d.e, 0), n = ds.length;
    if (!(E > 0) || !(O > 0) || n < 2) return null;
    const R = O / E;
    const v = (ds.reduce((a, d) => a + (d.o - R * d.e) ** 2, 0) / (E * E)) * (n / (n - 1));
    return { R, v };
  };
  const a = part(on), b = part(off);
  if (!a || !b) return null;
  const ratio = a.R / b.R, se = Math.sqrt(a.v / (a.R * a.R) + b.v / (b.R * b.R));
  return { ratio, lo: ratio * Math.exp(-1.96 * se), hi: ratio * Math.exp(1.96 * se), se };
}

// 実験の結果。rides：営業ログの乗車（全部の種類）、emptyDays：日ごとの空車の時間（分）、runDays：日ごとに巡回ナビを使った時間（分）
export function expResults(exp, rides, emptyDays, runDays) {
  if (!exp || !exp.feature || !exp.start) return null;
  const byDay = new Map();
  for (const r of rides || []) {
    if (r.t == null) continue;
    const k = expDay(r.t);
    if (k < exp.start) continue;
    const d = byDay.get(k) || { n: 0, fare: 0, rideMin: 0 };
    d.n++; d.fare += r.fare > 0 ? r.fare : 0;
    if (r.te != null && r.te > r.t) d.rideMin += Math.min(EXP.RIDE_MAX, (r.te - r.t) / 60e3);
    byDay.set(k, d);
  }
  const arms = { on: [], off: [] };
  const skipped = { noApp: 0 };
  for (const [day, em] of Object.entries(emptyDays || {})) {
    if (day < exp.start || !(em > 0)) continue;
    if (!((runDays || {})[day] >= EXP.MIN_RUN_MIN)) { skipped.noApp++; continue; }
    const [y, m, dd] = day.split('-').map(Number);
    const arm = armFor(exp, new Date(y, m - 1, dd, 12));
    if (!arm) continue;
    const r = byDay.get(day) || { n: 0, fare: 0, rideMin: 0 };
    arms[arm].push({ day, rides: r.n, fare: r.fare, emptyH: em / 60, workH: (em + r.rideMin) / 60 });
  }
  const sum = (ds) => {
    const f = (k) => ds.reduce((a, d) => a + d[k], 0);
    const emptyH = f('emptyH'), workH = f('workH'), rides = f('rides'), fare = f('fare');
    return { days: ds.length, rides, fare, emptyH, workH, perHour: workH > 0 ? fare / workH : 0, ridesPerEmptyH: emptyH > 0 ? rides / emptyH : 0 };
  };
  const on = sum(arms.on), off = sum(arms.off);
  const revenue = ratioCI(arms.on.map((d) => ({ o: d.fare, e: d.workH })), arms.off.map((d) => ({ o: d.fare, e: d.workH })));
  const rate = ratioCI(arms.on.map((d) => ({ o: d.rides, e: d.emptyH })), arms.off.map((d) => ({ o: d.rides, e: d.emptyH })));
  let verdict = 'wait';
  if (on.days >= EXP.MIN_DAYS && off.days >= EXP.MIN_DAYS && revenue) verdict = revenue.lo > 1 ? 'better' : revenue.hi < 1 ? 'worse' : 'unclear';
  return { on, off, revenue, rate, verdict, skipped, days: arms };
}

// 結果の説明（設定の画面に出す）
export function expText(res, feature) {
  const nm = EXP_FEATURES[feature] || '';
  if (!res) return '';
  const pct = (x) => `${x >= 1 ? '+' : ''}${Math.round((x - 1) * 100)}%`;
  const line = (a, label) => `${label}：${a.days}日・営業1時間あたり ${Math.round(a.perHour).toLocaleString()}円・空車1時間あたり ${a.ridesPerEmptyH.toFixed(2)}件`;
  const head = `${line(res.on, '使った日')}／${line(res.off, '使わなかった日')}。`;
  if (!res.on.days && !res.off.days) return `まだ数えた日がありません。巡回ナビを30分以上使った日の営業ログを読み込むと、使った日・使わなかった日の成績を比べます（それぞれ${EXP.MIN_DAYS}日以上で判定）。`;
  if (res.verdict === 'wait') return head + `それぞれ${EXP.MIN_DAYS}日以上たまると比べられます（巡回ナビを30分以上使い、営業ログを読み込んだ日だけ数えます）。`;
  const r = res.revenue;
  const range = `営業1時間あたりの売上は ${pct(r.ratio)}（95%の幅 ${pct(r.lo)}〜${pct(r.hi)}）`;
  if (res.verdict === 'better') return head + `${range}。「${nm}」は効いています。`;
  if (res.verdict === 'worse') return head + `${range}。「${nm}」は逆効果のようです。`;
  return head + `${range}。まだ差がはっきりしません（日を重ねると幅が狭くなります）。`;
}
