// お客様の1日（着く → 滞在 → 次の移動でタクシーを呼ぶ）を確率で再現して、降ろした場所の「次の需要」を見込む
//
// 営業ログで、流し・アプリ配車で施設から乗せた49件のうち29件（59%）は、以前にお客様を降ろした場所だった（2026年10〜12月）。
// 降ろしてすぐ（次のお客様が待っている）、決まった滞在のあと（買い物・会場・通院など）、ホテルは翌朝のチェックアウトに、
// 同じ場所から次のお客様が乗る。場所の種類ごとの「着いた時刻」と「乗った時刻」の分布（営業ログ）から、滞在時間を次のように置く
//   ホテル：着いた時刻 14〜17時 → 乗る時刻 翌朝（平日は出張・通勤の早いチェックアウト 8時半ごろ、休日は観光のゆっくりしたチェックアウト 10時ごろ）・17時ごろ（夕食の外出）
//   商業施設：着いて 1〜3時間後、会場：3〜5時間後（イベントの長さ）、観光地：2〜3時間後、病院：1〜2時間後
// 降ろした場所で「すぐ次のお客様が乗る」分も入れる（ホテル・百貨店の玄関、駅など）
// この見込みは、需要の混合モデルの1つ（重みは交差検証で選ぶ。0 なら使わない）

// 降車した施設の名前 → 場所の種類
export function dropCategory(name) {
  const s = String(name || '');
  if (!s) return null;
  if (/駅|ターミナル|空港/.test(s)) return 'station';
  if (/ホテル|HOTEL|Hotel|旅館|イン(?:\s|$|神戸|三宮|元町)|オリエンタル|オリエント|ポートピア|オークラ|ロイネット|クラウンプラザ|カンデオ|ルミナス|リッチモンド|ヴィラ/.test(s)) return 'hotel';
  if (/病院|クリニック|医療|医院|血液センター/.test(s)) return 'hospital';
  if (/大丸|阪急|そごう|umie|モザイク|モール|ハーバーランド|オーパ|百貨店|アウトレット|ショッピング|店$/.test(s)) return 'shop';
  if (/ARENA|アリーナ|ホール|会館|展示場|会議場|スタジアム|球場/.test(s)) return 'venue';
  if (/神社|寺|ハーブ園|動物|博物館|美術館|タワー|異人館|公園|王国|水族/.test(s)) return 'sight';
  return 'other';
}
export const LIFE_JA = { station: '駅', hotel: 'ホテル', hospital: '病院', shop: '商業施設', venue: '会場', sight: '観光地', other: '施設' };

// 滞在のしかた：[平均の分（null＝翌朝のチェックアウト）, 幅の分, 重み]。重みの合計は1
// 翌朝のチェックアウト：乗る日が平日なら 8時半ごろ（出張・通勤・通院の朝）、休日なら 10時ごろ（観光の朝）。乗務員の経験から
export const NEXT_MORNING = { on: 8 * 60 + 30, off: 10 * 60 };
export const DWELL = {
  hotel: [[0, 20, 0.2], [null, 70, 0.55], [180, 60, 0.25]],
  shop: [[0, 20, 0.3], [120, 50, 0.7]],
  venue: [[0, 20, 0.2], [240, 70, 0.8]],
  sight: [[0, 20, 0.2], [150, 60, 0.8]],
  hospital: [[0, 20, 0.3], [100, 45, 0.7]],
  station: [[0, 30, 1]],
  other: [[0, 20, 0.4], [120, 60, 0.6]],
};
const cdist = (a, b) => { const d = Math.abs(a - b) % 1440; return Math.min(d, 1440 - d); };

// 降ろした時刻（0時からの分）・場所の種類 → 今の時刻 nowTod に、そこで次のお客様が乗る見込み（重み。1日で合計1になるように）
// off：今日（乗る日）が休日か（翌朝のチェックアウトの時刻が変わる）
export function returnWeight(dropTod, cat, nowTod, off = false) {
  const parts = DWELL[cat] || DWELL.other;
  const morning = off ? NEXT_MORNING.off : NEXT_MORNING.on;
  let v = 0;
  for (const [mu, sd, w] of parts) {
    const target = mu == null ? morning : (dropTod + mu) % 1440;
    const d = cdist(nowTod, target);
    v += (w * Math.exp(-(d * d) / (2 * sd * sd))) / (sd * Math.sqrt(2 * Math.PI));
  }
  return v * 60; // 1時間あたり
}

// 確率で再現する（モンテカルロ）：降ろしたお客様それぞれの滞在をくじで決め、次に乗る時刻を30分ごとに数える。
// returnWeight の式が、くじで再現した分布と合うかを確かめるのに使う（test/demand.test.mjs）
export function simulateReturns(drops, n = 2000, rnd = Math.random) {
  const bins = new Float64Array(48);
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (const d of drops) {
    const parts = DWELL[d.cat] || DWELL.other;
    for (let k = 0; k < n; k++) {
      let x = rnd(), part = parts[parts.length - 1];
      for (const p of parts) { if (x < p[2]) { part = p; break; } x -= p[2]; }
      const base = part[0] == null ? (d.off ? NEXT_MORNING.off : NEXT_MORNING.on) : d.tod + part[0];
      const t = (((base + gauss() * part[1]) % 1440) + 1440) % 1440;
      bins[Math.floor(t / 30)] += 1 / n;
    }
  }
  return bins;
}
