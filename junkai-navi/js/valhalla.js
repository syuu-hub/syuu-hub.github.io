// Valhalla ルーティング API クライアント
import { decodePolyline, cumulative } from './geo.js?v=101';

// Valhalla maneuver type → 日本語と矢印種別
export const MANEUVER = {
  7: { kind: 'straight', ja: '道なり', action: false },
  8: { kind: 'straight', ja: '直進', action: false },
  9: { kind: 'slight-right', ja: '右方向', action: true, right: true },
  10: { kind: 'right', ja: '右折', action: true, right: true },
  11: { kind: 'sharp-right', ja: '大きく右折', action: true, right: true },
  12: { kind: 'uturn', ja: 'Uターン', action: true, uturn: true },
  13: { kind: 'uturn', ja: 'Uターン', action: true, uturn: true },
  14: { kind: 'sharp-left', ja: '大きく左折', action: true },
  15: { kind: 'left', ja: '左折', action: true },
  16: { kind: 'slight-left', ja: '左方向', action: true },
  17: { kind: 'straight', ja: '直進してランプへ', action: true },
  18: { kind: 'slight-right', ja: '右側のランプへ', action: true, right: true },
  19: { kind: 'slight-left', ja: '左側のランプへ', action: true },
  20: { kind: 'slight-right', ja: '右側の出口へ', action: true, right: true },
  21: { kind: 'slight-left', ja: '左側の出口へ', action: true },
  22: { kind: 'straight', ja: '分岐を直進', action: true },
  23: { kind: 'slight-right', ja: '分岐を右方向', action: true, right: true },
  24: { kind: 'slight-left', ja: '分岐を左方向', action: true },
  25: { kind: 'straight', ja: '合流', action: false },
  26: { kind: 'roundabout', ja: 'ロータリーに進入', action: true },
  27: { kind: 'roundabout', ja: 'ロータリーから出る', action: true },
  37: { kind: 'straight', ja: '右から合流', action: false },
  38: { kind: 'straight', ja: '左から合流', action: false },
};

export class RouterError extends Error {}

export class ValhallaClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.lastCall = 0;
  }

  // 公開サーバーは毎秒1リクエストまで。最低1.5秒空ける
  async throttle() {
    const wait = this.lastCall + 1500 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastCall = Date.now();
  }

  // 今いる所から各地点までの道のりの距離（m）。from: {point, heading?}, targets: [[lng,lat], …]
  async matrix(from, targets) {
    const src = { lat: from.point[1], lon: from.point[0] };
    if (from.heading != null) { src.heading = Math.round(from.heading); src.heading_tolerance = 45; }
    // 道に合わせる時は、高速道路の上の点に合わせない（高架の下の道の点が高速道路に合うと、道が見つからない）
    src.search_filter = ON_ROAD_FILTER;
    const body = { sources: [src], targets: targets.map((p) => ({ lat: p[1], lon: p[0], search_filter: { ...ON_ROAD_FILTER, ...ROAD_ONLY } })), costing: 'auto', units: 'kilometers',
      costing_options: { auto: { ...AVOID_EXPRESSWAY, ...NOT_ROAD } } };
    await this.throttle();
    const url = `${this.baseUrl}/sources_to_targets?json=${encodeURIComponent(JSON.stringify(body))}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    let json;
    try { const res = await fetch(url, { cache: 'no-store', signal: ctl.signal }); json = await res.json(); if (!res.ok) throw new Error(); }
    catch { throw new RouterError('距離の計算に失敗'); }
    finally { clearTimeout(timer); }
    const row = (json.sources_to_targets && json.sources_to_targets[0]) || [];
    return targets.map((_, i) => (row[i] && row[i].distance != null ? row[i].distance * 1000 : null));
  }

  // from: {point:[lng,lat], heading?}, to: [lng,lat]
  // via: 途中で通り抜けるエリアの中心 [[lng,lat], …]（止まらずに通過する 'through' 地点。別ルート案は出ない）
  // 道が見つからない時は、条件を少しずつゆるめて頼み直す（ROUTE_STEPS）。高速道路・有料道路を通る案は、どの段でも navcore の pickBest で使わない
  async route(from, to, { alternates = 2, via = [] } = {}) {
    let lastErr = null;
    for (const step of ROUTE_STEPS) {
      try { return await this.routeOnce(from, to, alternates, via, step); }
      catch (e) {
        lastErr = e;
        if (e.offline || !NO_PATH_CODES.includes(e.code)) throw e; // 通信の問題・ほかの理由は頼み直さない
      }
    }
    throw lastErr;
  }

  async routeOnce(from, to, alternates, via, step) {
    // 出発・行き先は、敷地の中の道（駐車場・構内・車寄せ）や農道ではなく、ふつうの道路に合わせる
    const loc = (p, extra = {}) => ({ lat: p[1], lon: p[0], ...extra, search_filter: step.filter ? { ...ON_ROAD_FILTER, ...ROAD_ONLY } : ROAD_ONLY });
    const start = loc(from.point, { type: 'break' });
    if (from.heading != null) { start.heading = Math.round(from.heading); start.heading_tolerance = 45; }
    const mids = via.map((p) => loc(p, { type: 'through', radius: 150 }));
    const body = {
      locations: [start, ...mids, loc(to, { type: 'break' })],
      costing: 'auto',
      costing_options: {
        auto: {
          maneuver_penalty: 15, // 曲がる回数を減らす
          ...(step.exclude ? NO_EXPRESSWAY : AVOID_EXPRESSWAY), // 高速道路・有料道路は使わない
          ...NOT_ROAD, // 敷地の中の道・私道・農道・未舗装の道を通らない
        },
      },
      alternates: mids.length ? 0 : alternates,
      units: 'kilometers',
      directions_type: 'maneuvers',
    };
    await this.throttle();
    // GET にしてCORSのプリフライトを避ける
    const url = `${this.baseUrl}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
    let res;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      try { res = await fetch(url, { cache: 'no-store', signal: ctl.signal }); } finally { clearTimeout(timer); }
    } catch (e) {
      const err = new RouterError('ルートサーバーに接続できません');
      err.offline = true; // 通信の問題（行き先のせいではない）
      throw err;
    }
    let json = null;
    try { json = await res.json(); } catch { /* noop */ }
    if (!res.ok || !json || !json.trip) throw routerError(json, res.status);
    const trips = [json.trip, ...((json.alternates || []).map((a) => a.trip).filter(Boolean))];
    return trips.map(parseTrip);
  }
}

// 「1」「15」のような路線番号だけの名前は避け、通り名を優先
function pickName(names) {
  if (!names || !names.length) return '';
  return names.find((n) => !/^[\d\-\s]+$/.test(n)) || '';
}

// 高速道路（自動車専用の道）・有料道路は使わない（流し営業なので乗れない道。料金もかかる）
// exclude_*：ルートから外す（対応していないサーバーでは無視される）。use_*：0 ＝ できるだけ使わない。
// どちらでも防げない時のため、返ってきたルートも調べる（parseTrip の hwyM・tollM、navcore の pickBest）
export const AVOID_EXPRESSWAY = { use_highways: 0, use_tolls: 0, toll_booth_penalty: 3600, use_ferry: 0 };
export const NO_EXPRESSWAY = { ...AVOID_EXPRESSWAY, exclude_highways: true, exclude_tolls: true, exclude_ferries: true };
// 地点を道に合わせる時、高速道路（自動車専用の道）・ランプには合わせない。神戸では阪神高速が国道2号・43号などの真上を
// 高架で通るので、下の道の点が高速道路に合ってしまい、高速道路を外すと「道が見つからない」になるため
// 道路ではない所を通らない：敷地の中の道（service）は入るのも通るのも重く、私道・行き止まりの私有地・農道・未舗装は使わない
export const NOT_ROAD = { service_penalty: 120, service_factor: 4, private_access_penalty: 3600, destination_only_penalty: 300, use_tracks: 0, exclude_unpaved: true, use_living_streets: 0.3 };
// 位置を合わせる道：住宅街の道より細いもの（敷地の中の道・農道）には合わせない
export const ROAD_ONLY = { min_road_class: 'residential' };
export const ON_ROAD_FILTER = { max_road_class: 'trunk', exclude_ramp: true };
// 道が見つからない時の頼み直し：①高速道路・有料道路を外す＋下の道に合わせる → ②外す代わりに「使わない」（ルートは pickBest で調べる）
// → ③道に合わせる条件も外す
export const ROUTE_STEPS = [{ exclude: true, filter: true }, { exclude: false, filter: true }, { exclude: false, filter: false }];
// ルートサーバーの「道が見つからない」の番号（442 道が無い・443 一致しない・171/170 近くに道が無い）
export const NO_PATH_CODES = [442, 443, 171, 170];
const ERR_JA = { 442: 'この場所からは道が見つかりませんでした', 443: 'この場所からは道が見つかりませんでした', 171: '近くに通れる道が見つかりませんでした', 170: '近くに通れる道が見つかりませんでした' };
function routerError(json, status) {
  const code = json && json.error_code;
  const e = new RouterError(ERR_JA[code] || (json && (json.error || json.status_message)) || `ルート計算失敗 (${status})`);
  e.code = code;
  return e;
}

export function parseTrip(trip) {
  // 通過地点（through）だけなら区間は1つ。念のため複数の区間もつなげる
  let coords = [];
  const raw = [];
  for (const leg of trip.legs) {
    const pts = decodePolyline(leg.shape, 6);
    const off = coords.length ? coords.length - 1 : 0;
    coords = coords.length ? coords.concat(pts.slice(1)) : pts;
    for (const m of leg.maneuvers) raw.push({ m, idx: m.begin_shape_index + off });
  }
  const cum = cumulative(coords);
  // 高速道路・有料道路を走る長さ（m）と、出発点がすでに高速道路・有料道路の上か
  let hwyM = 0, tollM = 0, startOn = false;
  raw.forEach(({ m }, i) => {
    const len = (m.length || 0) * 1000;
    if (m.highway) hwyM += len;
    if (m.toll) tollM += len;
    if (i === 0 && (m.highway || m.toll)) startOn = true;
  });
  const sum = trip.summary || {};
  if (sum.has_highway && !hwyM) hwyM = 1;
  if (sum.has_toll && !tollM) tollM = 1;
  const maneuvers = [];
  for (const { m, idx } of raw) {
    const def = MANEUVER[m.type];
    if (!def) continue; // 出発・到着など
    maneuvers.push({
      at: cum[Math.min(idx, cum.length - 1)],
      type: m.type,
      kind: def.kind,
      ja: def.ja,
      action: def.action,
      right: !!def.right,
      uturn: !!def.uturn,
      street: pickName(m.street_names) || pickName(m.begin_street_names),
      announced: null,
    });
  }
  return {
    coords,
    cum,
    length: cum[cum.length - 1],
    time: trip.summary ? trip.summary.time : trip.legs.reduce((t, l) => t + l.summary.time, 0),
    maneuvers,
    hwyM, tollM, startOn,
  };
}
