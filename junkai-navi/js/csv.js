// タクシーアナライザの「営業ログCSV」から乗車地点を読み込む
// 列：日時, 営業日, 種別, …, 運賃合計, …, 乗車種別, 配車アプリ, 乗車時刻, 乗車施設, 乗車住所, 乗車住所の入力, 乗車緯度, 乗車経度, …

import { isOffDay, serviceDay } from './calendar.js?v=101';

// UTF-8（BOM付き含む）で読めなければ Shift_JIS として読む（Excelで保存し直した場合など）
export function decodeCsv(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('shift_jis').decode(buf);
  }
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}

const parseStamp = (v) => {
  const m = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(v || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : null;
};

// 「〇〇駅（駅）」→「〇〇駅」
const placeName = (v) => (v ? v.replace(/（[^（）]*）$/, '').trim() : '');
// 住所は番地を落として短く
const shortAddr = (v) => (v ? v.replace(/^日本[、,\s]*/, '').replace(/〒?\d{3}-?\d{4}\s*/, '').replace(/^(東京都|北海道|京都府|大阪府|.{2,3}県)/, '').replace(/[0-9０-９].*$/, '').replace(/[、,\s\-－]+$/, '').slice(0, 14) : '');

// ステータスの記録から、空車で走っていた時間（分）の合計。次の記録まで4時間を超える区間（入庫の記録漏れなど）は数えない
export function emptyMinutes(stamps) {
  const list = stamps.filter((x) => x.t != null).sort((a, b) => a.t - b.t);
  let min = 0;
  for (let i = 0; i < list.length - 1; i++) {
    const dt = list[i + 1].t - list[i].t;
    if (list[i].status === '空車' && dt < 4 * 3600e3) min += dt / 60e3;
  }
  return Math.round(min);
}

// 戻り値：{ rides: [{lng,lat,t,name,fac,addr,fare,kind,app}], total, skipped, emptyMin }
// 施設や手入力で記録した乗車は緯度・経度が空なので lat/lng は null（施設名・住所から位置を調べて使う）
// 時間帯ごとの、空車で走っていた時間（分）：{ on: 平日の0〜23時, off: 休日の0〜23時 }。乗車の起きやすさを「乗車数 ÷ 走った時間」で
// 時間帯ごとに求めるため（乗車の数だけでは、その時間帯に長く走っていたのか、乗せやすかったのかが分からない）
export function emptyHours(stamps) {
  const list = stamps.filter((x) => x.t != null).sort((a, b) => a.t - b.t);
  const out = { on: new Array(24).fill(0), off: new Array(24).fill(0) };
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i].t, b = list[i + 1].t;
    if (list[i].status !== '空車' || b - a >= 4 * 3600e3) continue;
    for (let t = a; t < b;) {
      const d = new Date(t), end = Math.min(b, new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime());
      out[isOffDay(d) ? 'off' : 'on'][d.getHours()] += (end - t) / 60e3;
      t = end;
    }
  }
  for (const k of ['on', 'off']) out[k] = out[k].map((v) => Math.round(v));
  return out;
}

// 日ごと（営業日。朝5時で区切る）の、空車で走っていた時間（分）：{ 'YYYY-MM-DD': 分 }
export function emptyDaysOf(stamps) {
  const list = stamps.filter((x) => x.t != null).sort((a, b) => a.t - b.t), out = {};
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i].t, b = list[i + 1].t;
    if (list[i].status !== '空車' || b - a >= 4 * 3600e3) continue;
    const d = serviceDay(new Date(a)), k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out[k] = (out[k] || 0) + (b - a) / 60e3;
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k]);
  return out;
}

export function importAnalyzerCsv(text) {
  const rows = parseCsv(text);
  const head = (rows.shift() || []).map((h) => h.trim());
  const ci = (name) => head.indexOf(name);
  if (ci('種別') < 0 || ci('乗車緯度') < 0 || ci('乗車経度') < 0) {
    throw new Error('タクシーアナライザの「営業ログ」CSVではありません（乗車緯度・乗車経度の列がありません）');
  }
  const get = (r, name) => { const i = ci(name); return i < 0 ? '' : (r[i] || '').trim(); };
  const rides = [], stamps = [];
  let total = 0, skipped = 0;
  for (const r of rows) {
    const type = get(r, '種別');
    if (type === 'ステータス') { stamps.push({ t: parseStamp(get(r, '日時')), status: get(r, 'ステータス') }); continue; }
    if (type !== '乗車記録') continue;
    total++;
    const lat = parseFloat(get(r, '乗車緯度')), lng = parseFloat(get(r, '乗車経度'));
    const t = parseStamp(get(r, '乗車時刻')) ?? parseStamp(get(r, '日時'));
    // 日本付近の座標だけ使う
    const hasPos = Number.isFinite(lat) && Number.isFinite(lng) && lat > 20 && lat < 46 && lng > 122 && lng < 154;
    const fac = placeName(get(r, '乗車施設')), addr = get(r, '乗車住所');
    if (t == null || (!hasPos && !fac && !addr)) { skipped++; continue; }
    rides.push({
      lng: hasPos ? lng : null, lat: hasPos ? lat : null, t, fac, addr,
      name: fac || shortAddr(addr) || null,
      fare: +get(r, '運賃合計') || 0,
      kind: get(r, '乗車種別'),
      app: get(r, '配車アプリ'),
      dropFac: placeName(get(r, '降車施設')), dropAddr: get(r, '降車住所'), // 降車地（イベント会場へ向かった乗車・お客様の1日に使う）
      te: parseStamp(get(r, '日時')) ?? t, // 降ろした時刻（乗車記録の日時）
      dlat: Number.isFinite(parseFloat(get(r, '降車緯度'))) ? parseFloat(get(r, '降車緯度')) : null,
      dlng: Number.isFinite(parseFloat(get(r, '降車経度'))) ? parseFloat(get(r, '降車経度')) : null,
    });
  }
  rides.sort((a, b) => a.t - b.t);
  return { rides, total, skipped, emptyMin: emptyMinutes(stamps), emptyHours: emptyHours(stamps), emptyDays: emptyDaysOf(stamps) };
}

// 流し・乗り場（その場で拾えた需要）だけに絞る。アプリ・無線・予約は呼ばれた場所なので除く
// 乗車地点ごとにまとめるキー（施設名、なければ住所）
export const placeKey = (r) => r.fac || r.addr || '';

export const isStreetRide = (r) => !r.app && (r.kind === '流し' || r.kind === '乗り場' || r.kind === '');

// 乗車の種類：street＝流し、stand＝乗り場、app＝アプリ配車・無線・予約（呼ばれた場所）
export const rideType = (r) => (r.app || !(r.kind === '流し' || r.kind === '乗り場' || r.kind === '') ? 'app' : r.kind === '乗り場' ? 'stand' : 'street');
// 使う種類だけ通すフィルター。kinds = { street, stand, app }（初期は流しとアプリ配車・無線・予約。乗り場は待てば乗れる場所なので巡回先にしない）
export const DEFAULT_KINDS = { street: true, stand: false, app: true };
export const rideFilter = (kinds = DEFAULT_KINDS) => (r) => !!kinds[rideType(r)];
export const kindsLabel = (kinds = DEFAULT_KINDS) => {
  const on = [kinds.street && '流し', kinds.stand && '乗り場', kinds.app && 'アプリ配車・無線・予約'].filter(Boolean);
  return on.length === 3 ? 'すべての乗車' : on.length ? on.join('・') : '使う乗車なし';
};
