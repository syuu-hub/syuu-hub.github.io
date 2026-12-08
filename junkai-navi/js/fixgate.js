// GPSの位置の選別：アプリをバックグラウンドから戻した時などに、古い位置・精度の悪い位置・跳んだ位置を使わない
//
// ・バックグラウンドの間に端末にたまった古い位置（時刻が戻した時より前）や、時刻が前と同じか古い位置は捨てる
// ・戻した直後は、基地局・Wi-Fi から求めた精度の悪い位置（数百m ずれる）が先に届くことがあるので、
//   10秒は精度50m以内、20秒までは150m以内の位置だけ使う（20秒たっても良い位置が来なければ、そのまま使う）
// ・ふだんの走行中に、前の位置から時速200km（55m/秒）を超えて跳んだ位置は1回だけの乱れとみなして捨てる
//   （同じ方へ3回続けば、本当に動いたとみなして使う）
// ・前の位置から10秒以上あいた位置は「間があいた」（gap）として返す：前の位置からの向き・速さを使わず、
//   ルートの上の位置も前の位置にとらわれずに合わせ直す
export const GATE = { STALE_MS: 1500, R1_MS: 10e3, R2_MS: 20e3, ACC1: 50, ACC2: 150, SPIKE_MPS: 55, SPIKE_N: 3, GAP_MS: 10e3 };

const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110540);

export class FixGate {
  constructor() { this.last = null; this.resumeAt = null; this.spikes = 0; }
  // アプリが前に戻った（画面が表示された）
  resume(now) { this.resumeAt = now; this.spikes = 0; }
  // fix：{ point, accuracy, t }。戻り値：{ ok, gap, why }
  accept(fix, now = Date.now()) {
    const t = fix.t || now, acc = fix.accuracy == null ? 10 : fix.accuracy;
    if (this.last && t <= this.last.t) return { ok: false, why: 'old' };
    if (this.resumeAt != null) {
      const since = now - this.resumeAt;
      if (since > GATE.R2_MS) this.resumeAt = null;
      else {
        if (t < this.resumeAt - GATE.STALE_MS) return { ok: false, why: 'stale' };
        if (acc > (since <= GATE.R1_MS ? GATE.ACC1 : GATE.ACC2)) return { ok: false, why: 'inaccurate' };
      }
    }
    let gap = !this.last || t - this.last.t > GATE.GAP_MS;
    if (!gap && this.last) {
      const v = dist(this.last.point, fix.point) / Math.max(0.5, (t - this.last.t) / 1000);
      if (v > GATE.SPIKE_MPS) {
        if (++this.spikes < GATE.SPIKE_N) return { ok: false, why: 'spike' };
        gap = true;
      }
    }
    this.spikes = 0;
    this.last = { point: fix.point, t };
    return { ok: true, gap };
  }
}
