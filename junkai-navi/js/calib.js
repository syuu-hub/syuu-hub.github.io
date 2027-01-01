// 需要の見込みと実際の乗車の差で、エリアごとの需要を調整する（見込みの答え合わせ）
//
// 巡回中（空車）に通ったエリア（約450m四方）ごとに、そこにいた時間と、その時の見込み（1分あたりの乗車の起きやすさ λ）を記録する。
// 見込みの乗車数 E = Σ λ・いた時間。新しい日報（タクシーアナライザの CSV）を読み込んだら、記録した日の分を答え合わせする：
// 実際の乗車数 O = そのエリアにいた時間（前後3分）に、そのエリアのまわり（350m）で乗せた乗車の数。
// 調整の倍率 = (O + A) / (E + A)（ガンマ・ポアソンの経験ベイズ。A は見込みの乗車 A 件分の事前の重み）。
// 1回（1日）だけの記録では変えない：記録が MIN_DAYS 日以上あるエリアだけ調整し、少ないうちは A の重みで1倍に近く保つ。
// 倍率は 0.5〜2 の範囲に収める。答え合わせは日ごとに1回だけ（同じ日報を何度読み込んでも数え直さない）
import { serviceDay } from './calendar.js?v=101';

export const CALIB = { A: 3, MIN_DAYS: 2, LO: 0.5, HI: 2, TOL_MS: 3 * 60e3, R_M: 350, GAP_MS: 3 * 60e3, KEEP_DAYS: 45 };

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110540);

export const emptyLog = () => ({ days: {}, stats: {}, done: [] });

// 巡回中（空車）の記録を足す。t：時刻（ms）、key：エリア、p：位置、lam：見込み（1分あたり。調整前）、dtMin：いた時間（分）
export function recordExposure(log, t, key, p, lam, dtMin) {
  if (!(dtMin > 0) || !(lam >= 0)) return;
  const day = ymd(serviceDay(new Date(t)));
  if (log.done.includes(day)) return; // 答え合わせが済んだ日には足さない
  const D = log.days[day] || (log.days[day] = {});
  const c = D[key] || (D[key] = { c: [+p[0].toFixed(5), +p[1].toFixed(5)], E: 0, min: 0, w: [] });
  c.E += lam * dtMin;
  c.min += dtMin;
  const s = t - dtMin * 60e3, w = c.w[c.w.length - 1];
  if (w && s - w[1] <= CALIB.GAP_MS) w[1] = t; else c.w.push([Math.round(s), t]);
}

// 古い記録（答え合わせができないまま KEEP_DAYS 日たったもの）を消す
export function pruneLog(log, now = Date.now()) {
  const lim = ymd(new Date(now - CALIB.KEEP_DAYS * 864e5));
  for (const d of Object.keys(log.days)) if (d < lim) delete log.days[d];
  log.done = log.done.filter((d) => d >= lim);
}

// 日報の乗車 rides（{t, lng, lat}）で答え合わせする。日報が記録の最後の時刻より後まであれば、その日は答え合わせできる
// 戻り値：{ days：答え合わせした日の数, E, O }
export function evaluate(log, rides) {
  const res = { days: 0, E: 0, O: 0 };
  if (!rides.length) return res;
  const last = Math.max(...rides.map((r) => r.t));
  const used = new Set();
  for (const [day, D] of Object.entries(log.days)) {
    const end = Math.max(...Object.values(D).flatMap((c) => c.w.map((w) => w[1])), 0);
    if (!end || last < end) continue; // まだ日報に入っていない日
    // 乗車1件は、時間（前後3分）が合うエリアのうち一番近い所に1回だけ数える
    const hit = {};
    for (let i = 0; i < rides.length; i++) {
      if (used.has(i)) continue;
      const r = rides[i];
      let best = null, bd = Infinity;
      for (const [k, c] of Object.entries(D)) {
        if (!c.w.some((w) => r.t >= w[0] - CALIB.TOL_MS && r.t <= w[1] + CALIB.TOL_MS)) continue;
        const d = dist([r.lng, r.lat], c.c);
        if (d <= CALIB.R_M && d < bd) { bd = d; best = k; }
      }
      if (best) { hit[best] = (hit[best] || 0) + 1; used.add(i); }
    }
    for (const [k, c] of Object.entries(D)) {
      const st = log.stats[k] || (log.stats[k] = { E: 0, O: 0, days: 0, c: c.c });
      st.E += c.E; st.O += hit[k] || 0; st.days += 1;
      res.E += c.E; res.O += hit[k] || 0;
    }
    delete log.days[day];
    log.done.push(day);
    res.days++;
  }
  return res;
}

// エリアの調整の倍率（記録が足りなければ1）
export function calibFactor(stats, key) {
  const st = stats && stats[key];
  if (!st || st.days < CALIB.MIN_DAYS) return 1;
  return Math.min(CALIB.HI, Math.max(CALIB.LO, (st.O + CALIB.A) / (st.E + CALIB.A)));
}
