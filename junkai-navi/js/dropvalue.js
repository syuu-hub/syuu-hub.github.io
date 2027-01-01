// 降ろした先まで含めた乗車の価値（js/demand.js の運賃の見込みに足す）
//
// 考え方（タクシーの走り方をマルコフ決定過程で考える研究：Rong ほか「The rich and the poor」CIKM 2016、
// DiDi の配車の「その後の稼ぎ」Xu ほか KDD 2018 と同じ考え方の、1段先まで）：
//   乗車の価値 ＝ 運賃 − g ×（そのお客様を降ろした所から、次のお客様を乗せるまでの空車の時間 − その平均）
//   g：営業の1分あたりの売上（売上 ÷（空車の時間＋乗せていた時間））。空車が1分長いと、それだけ稼ぎ損ねる
// 降ろした所ごとの「次に乗せるまでの時間」は、営業ログの実際の記録（降ろした時刻 → 次の乗車の時刻）から、
// 近く（幅 H_M のガウス）・時刻が近い（±SIG_MIN 分）ものほど重くした平均。記録が少ない所は全体の平均に寄せる（K 件分）
// 郊外・空港・山の上などへの乗車は、運賃が高くても戻るまでが長いので価値が下がり、繁華街の近くへの乗車は上がる
export const DV = { H_M: 700, SIG_MIN: 120, K: 4, GAP_MAX: 90, RIDE_MAX: 150, MIN_GAPS: 20 };

const mx = (lng, lat0) => 111320 * Math.cos((lat0 * Math.PI) / 180);
const tod = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };

// 降ろした後、次に乗せるまでの空車の時間（分）。休憩・入庫（GAP_MAX 分を超える）は数えない
export function postDropGaps(rides) {
  const R = rides.filter((r) => r.t != null).slice().sort((a, b) => a.t - b.t), out = [];
  for (let i = 0; i < R.length - 1; i++) {
    const r = R[i];
    if (r.dlat == null || r.dlng == null || r.te == null) continue;
    const gap = (R[i + 1].t - r.te) / 60e3;
    if (gap >= 0 && gap <= DV.GAP_MAX) out.push({ lng: r.dlng, lat: r.dlat, tod: tod(r.te), gap, t: r.t });
  }
  return out;
}

// 営業の1分あたりの売上（円）。emptyMin：空車の時間の合計（分）
export function revenuePerMin(rides, emptyMin) {
  let fare = 0, ride = 0;
  for (const r of rides) {
    if (r.fare > 0) fare += r.fare;
    if (r.te != null && r.te > r.t) ride += Math.min(DV.RIDE_MAX, (r.te - r.t) / 60e3);
  }
  const min = (emptyMin || 0) + ride;
  return min > 0 ? fare / min : 0;
}

// 降ろした所 p（[lng, lat]）・時刻 tm（0〜1439分）から次に乗せるまでの見込み（分）。skip：数えない記録（自分自身）
export function waitAfterDrop(gaps, mean, p, tm, skip = null) {
  const kx = mx(p[0], p[1]);
  let sw = 0, s = 0;
  for (const g of gaps) {
    if (g === skip) continue;
    const dx = (g.lng - p[0]) * kx, dy = (g.lat - p[1]) * 110540, d2 = dx * dx + dy * dy;
    if (d2 > 9 * DV.H_M * DV.H_M) continue;
    const md = Math.abs(g.tod - tm) % 1440, dm = Math.min(md, 1440 - md);
    const w = Math.exp(-d2 / (2 * DV.H_M * DV.H_M)) * Math.exp(-(dm * dm) / (2 * DV.SIG_MIN * DV.SIG_MIN));
    sw += w; s += w * g.gap;
  }
  return (s + DV.K * mean) / (sw + DV.K);
}

// 乗車ごとの「降ろした先の価値」（円。運賃に足す）。use：価値を求める乗車（需要に使う乗車）、all：次の乗車を探す全部の乗車
// 戻り値：{ dv：use と同じ順の配列（降ろした所が分からない乗車は0）, g, mean（平均の空車の時間）, n（使った記録の数） }
export function dropValues(use, all, emptyMin) {
  const gaps = postDropGaps(all);
  const none = { dv: use.map(() => 0), g: 0, mean: 0, n: gaps.length };
  if (gaps.length < DV.MIN_GAPS) return none;
  const g = revenuePerMin(all, emptyMin);
  if (!(g > 0)) return none;
  const mean = gaps.reduce((a, x) => a + x.gap, 0) / gaps.length;
  const own = new Map(gaps.map((x) => [x.t, x]));
  const dv = use.map((r) => {
    if (r.dlat == null || r.dlng == null || r.te == null) return 0;
    const w = waitAfterDrop(gaps, mean, [r.dlng, r.dlat], tod(r.te), own.get(r.t) || null); // 自分の記録は数えない（答えを見ないように）
    return -g * (w - mean);
  });
  return { dv, g, mean, n: gaps.length };
}
