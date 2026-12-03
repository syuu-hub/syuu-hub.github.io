// 神戸ナビ道場：神戸市のタクシードライバー向け地理トレーニング
//
// 学習の仕組み（根拠は「学び方の根拠」画面に記載）
//  1. 想起練習 … 地図を眺めるのではなく、すべて「思い出して答える」問題
//  2. 間隔反復 … 正解するほど次の出題を先へ（1日 → 2〜3日 → 1週 → …）。まちがえたら翌日に戻す
//  3. 交互練習 … 並べ替え・方角・地図・乗車をまぜて出す。同じ種類を続けない
//  4. 即時フィードバック … 毎問その場で正解の位置・方角・距離を地図で示す
//  5. 確信度 … 「確実」でまちがえた問題（思い込み）は同じ回のうちにもう一度出し、記録して重点復習
//  6. 骨格 → 点 → 俯瞰 … 区の並び・幹線・路線の骨格から始め、場所は優先度の高い順に少しずつ追加
//  7. 自動化 … 速く正解できた日が2日以上あれば「即答できる」と判定（スピード認定）
import { PLACES, ORIGINS, DECKS, ORDER_CHUNK, FACTS, DIRS, BANDS } from './data.js?v=1';

// ---------------------------------------------------------------- 保存データ
const KEY = 'kobe-chiri-v1';
const DEFAULT_SETTINGS = { newPerDay: 12, sessionSize: 20, confidence: true, gps: false };
const S = (() => {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { s = {}; }
  return {
    cards: s.cards || {}, days: s.days || {}, fixes: s.fixes || {}, custom: s.custom || [],
    priority: s.priority || [], settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
  };
})();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 容量不足など */ } };

// ---------------------------------------------------------------- 日付（夜勤があるので1日の区切りは朝4時）
const H4 = 4 * 3600e3;
const dayKey = (ts = Date.now()) => { const d = new Date(ts - H4); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayStartPlus = (n) => { const d = new Date(Date.now() - H4); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime() + H4; };
const today = () => (S.days[dayKey()] ||= { n: 0, ok: 0, hiN: 0, hiOk: 0, loN: 0, loOk: 0, neu: 0 });
function streak() {
  let n = 0; const d = new Date(Date.now() - H4);
  if (!S.days[dayKey()]?.n) d.setDate(d.getDate() - 1); // 今日まだなら昨日から数える
  for (;;) { const k = dayKey(d.getTime() + H4); if (!S.days[k]?.n) break; n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------------------------------------------------------------- 地理計算
const R = 6371000, rad = (x) => x * Math.PI / 180;
const dist = (a, b) => { const dLa = rad(b[0] - a[0]), dLo = rad(b[1] - a[1]); const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const bearing = (a, b) => { const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0])); const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1])); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; };
const D16 = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
const dir16 = (b) => D16[Math.round(b / 22.5) % 16];
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
// 座標は数百mの誤差があり得るので、8方位の境目付近（±10°）は隣の方位も正解にする
const dirOk = (i, b) => angDiff(i * 45, b) <= 22.5 + 10;
const bandOk = (i, d) => d >= BANDS[i].min * 0.85 && d <= BANDS[i].max * 1.15;
const km = (m) => m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`;
const KOBE = { s: 34.56, n: 34.92, w: 134.93, e: 135.36 };
const inKobe = (ll) => ll && ll[0] > KOBE.s && ll[0] < KOBE.n && ll[1] > KOBE.w && ll[1] < KOBE.e;

// ---------------------------------------------------------------- 場所・カード
function places() {
  return [...PLACES, ...S.custom].map((p) => (S.fixes[p.id] ? { ...p, ll: S.fixes[p.id].ll, base: p.ll } : p));
}
const placeMap = () => Object.fromEntries(places().map((p) => [p.id, p]));
// 乗車モードで使う呼び方：他の場所と重ならない呼び方だけ
function uniqueAliases() {
  const cnt = {};
  for (const p of places()) for (const a of p.alias || []) cnt[a] = (cnt[a] || 0) + 1;
  return (p) => (p.alias || []).filter((a) => cnt[a] === 1);
}
function orderChunks(deck) {
  const L = deck.order.length;
  if (L <= ORDER_CHUNK + 1) return [0];
  const st = [];
  for (let s = 0; s < L; s += ORDER_CHUNK - 1) { const x = Math.min(s, L - ORDER_CHUNK); st.push(x); if (x + ORDER_CHUNK >= L) break; }
  return st;
}
function chunkOf(deck, start) { const L = deck.order.length; return L <= ORDER_CHUNK + 1 ? deck.order : deck.order.slice(start, start + ORDER_CHUNK); }

const TYPE_NAME = { o: '並べ替え', f: '道路・ルート', d: '方角と距離', t: '地図タップ', r: '乗車' };
function allCardIds() {
  const ua = uniqueAliases();
  const ids = [];
  for (const d of DECKS) for (const s of orderChunks(d)) ids.push(`o:${d.id}:${s}`);
  for (const f of FACTS) ids.push(`f:${f.id}`);
  for (const p of places()) {
    ids.push(`d:${p.id}`, `t:${p.id}`);
    if (p.st && ua(p).length) ids.push(`r:${p.id}`);
  }
  return ids;
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
// 新しく学ぶ順：骨格（並べ替え・道路）と場所を交互に。場所は優先度 → 駅（アンカー）を先に
function newQueue() {
  const skel = [];
  const ord = []; for (const d of DECKS) for (const s of orderChunks(d)) ord.push(`o:${d.id}:${s}`);
  const fac = FACTS.map((f) => `f:${f.id}`);
  while (ord.length || fac.length) { if (ord.length) skel.push(ord.shift()); if (fac.length) skel.push(fac.shift()); }
  const pl = places().filter((p) => !S.cards[`d:${p.id}`])
    .sort((a, b) => (b.id === 's_sannomiya') - (a.id === 's_sannomiya') || (a.tier || 2) - (b.tier || 2) || (a.cat === '駅' ? 0 : 1) - (b.cat === '駅' ? 0 : 1) || hash(a.id) - hash(b.id))
    .map((p) => `P:${p.id}`);
  const pri = S.priority.filter((id) => pl.includes(`P:${id}`)).map((id) => `P:${id}`);
  const rest = pl.filter((x) => !pri.includes(x));
  const sk = skel.filter((id) => !S.cards[id]);
  const out = [...pri];
  while (sk.length || rest.length) { if (sk.length) out.push(sk.shift()); if (rest.length) out.push(rest.shift()); }
  return out;
}
function cardLabel(id) {
  const [t, a, b] = id.split(':');
  if (t === 'o') { const d = DECKS.find((x) => x.id === a); return d ? `${d.q}${orderChunks(d).length > 1 ? '（一部）' : ''}` : id; }
  if (t === 'f') return FACTS.find((x) => x.id === a)?.q || id;
  return `${placeMap()[a]?.name || a}（${TYPE_NAME[t]}）`;
}
const status = (c) => !c ? '未学習' : c.ivl >= 21 ? '定着' : '学習中';
const isAuto = (c) => c && c.ivl > 0 && (c.fastDays || []).length >= 2;

// ---------------------------------------------------------------- 間隔反復（採点）
function grade(id, { ok, fast, conf }, { speedOnly = false } = {}) {
  const now = Date.now();
  const c = S.cards[id] || { reps: 0, ivl: 0, lapses: 0, fastDays: [], created: now };
  const t = today();
  t.n++; if (ok) t.ok++;
  if (conf === 'hi') { t.hiN++; if (ok) t.hiOk++; } else if (conf === 'lo') { t.loN++; if (ok) t.loOk++; }
  if (ok && fast && !c.fastDays.includes(dayKey())) c.fastDays = [...c.fastDays, dayKey()].slice(-5);
  if (speedOnly) { // スピード認定：まちがえたら早めに復習へ回すだけ
    if (!ok) c.due = Math.min(c.due || now, now);
    S.cards[id] = c; save(); return;
  }
  if (ok) {
    let ivl;
    if (!c.ivl) ivl = fast && conf !== 'lo' ? 2 : 1;
    else ivl = Math.max(c.ivl + 1, Math.round(c.ivl * (fast ? 2.5 : 1.6) * (conf === 'lo' ? 0.8 : 1)));
    c.ivl = Math.min(ivl, 180); c.reps++;
  } else {
    c.lapses++; c.ivl = 0;
    if (conf === 'hi') { c.over = (c.over || 0) + 1; c.lastOver = now; }
  }
  c.due = dayStartPlus(Math.max(c.ivl, 1)); c.last = now;
  S.cards[id] = c; save();
}

// ---------------------------------------------------------------- 地図（MapLibre + OpenFreeMap。読めない時は地図なしで動く）
const M = { map: null, div: null, ready: null, ok: false, markers: [], click: null };
function loadMap() {
  if (M.ready) return M.ready;
  M.ready = new Promise((resolve) => {
    const fail = () => { M.ok = false; M.failed = true; resolve(false); };
    const timer = setTimeout(fail, 15000);
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css'; document.head.append(css);
    const js = document.createElement('script'); js.src = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js'; js.crossOrigin = 'anonymous';
    js.onerror = () => { clearTimeout(timer); fail(); };
    js.onload = () => {
      try {
        M.div = document.createElement('div'); M.div.className = 'map';
        document.getElementById('maphost').append(M.div);
        M.map = new maplibregl.Map({
          container: M.div, style: 'https://tiles.openfreemap.org/styles/liberty',
          center: [135.17, 34.70], zoom: 10.5, minZoom: 9, maxZoom: 17, attributionControl: { compact: true },
          maxBounds: [[134.7, 34.45], [135.6, 35.05]], pitchWithRotate: false, dragRotate: false,
        });
        M.map.touchZoomRotate.disableRotation();
        M.map.on('load', () => {
          clearTimeout(timer);
          M.map.addSource('fb', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          M.map.addLayer({ id: 'fb-line', type: 'line', source: 'fb', paint: { 'line-color': '#ff6a3d', 'line-width': 3, 'line-dasharray': [2, 1.5] } });
          M.map.on('click', (e) => M.click && M.click([e.lngLat.lat, e.lngLat.lng]));
          M.ok = true; resolve(true);
        });
        M.map.on('error', () => {});
      } catch { clearTimeout(timer); fail(); }
    };
    document.head.append(js);
  });
  return M.ready;
}
// 地図を container に表示。labels=false で地名・道路名・施設名を消す（地図タップ問題用）
function showMap(container, { labels = true, pins = [], line = null, fit = null, center = null, zoom = null } = {}) {
  if (!M.ok) { container.innerHTML = '<div class="nomap">地図を読み込めませんでした（通信を確認）</div>'; return false; }
  container.append(M.div);
  M.map.resize();
  for (const l of M.map.getStyle().layers) if (l.type === 'symbol') M.map.setLayoutProperty(l.id, 'visibility', labels ? 'visible' : 'none');
  clearPins();
  for (const p of pins) addPin(p.ll, p.cls, p.label);
  M.map.getSource('fb').setData({ type: 'FeatureCollection', features: line ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: line.map((x) => [x[1], x[0]]) } }] : [] });
  if (fit && fit.length > 1) {
    const lats = fit.map((x) => x[0]), lngs = fit.map((x) => x[1]);
    M.map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 50, maxZoom: 15, duration: 0 });
  } else if (center) M.map.jumpTo({ center: [center[1], center[0]], zoom: zoom || 14 });
  else M.map.jumpTo({ center: [135.17, 34.70], zoom: 10.3 });
  M.click = null;
  return true;
}
function addPin(ll, cls = 'target', label = '') {
  const el = document.createElement('div'); el.className = `pin pin-${cls}`;
  if (label) { const s = document.createElement('span'); s.textContent = label; el.append(s); }
  const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([ll[1], ll[0]]).addTo(M.map);
  M.markers.push(m); return m;
}
function clearPins() { for (const m of M.markers) m.remove(); M.markers = []; }
function parkMap() { if (M.div) document.getElementById('maphost').append(M.div); M.click = null; }

// ---------------------------------------------------------------- 現在地（設定で有効な時だけ）
const GPS = { ll: null };
function startGps() {
  if (!S.settings.gps || !navigator.geolocation || GPS.watching) return;
  GPS.watching = navigator.geolocation.watchPosition((p) => { GPS.ll = [p.coords.latitude, p.coords.longitude]; }, () => {}, { enableHighAccuracy: false, maximumAge: 60000 });
}

// ---------------------------------------------------------------- 画面の部品
const $app = () => document.getElementById('app');
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
function screen(title, onBack, ...body) {
  parkMap();
  const a = $app(); a.innerHTML = ''; a.dataset.scr = title;
  a.append(el('header', {}, onBack ? el('button', { class: 'back', onclick: onBack, 'aria-label': '戻る' }, '‹') : el('span', { class: 'logo' }, '🚕'), el('h1', {}, title)));
  const main = el('main', {}, ...body); a.append(main); window.scrollTo(0, 0); return main;
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------------------------------------------------------- ホーム
function home() {
  const ids = allCardIds();
  const now = Date.now();
  const due = ids.filter((id) => S.cards[id] && S.cards[id].due <= now && (M.ok || !id.startsWith('t:'))).length;
  const t = today();
  const newLeft = Math.max(0, S.settings.newPerDay - t.neu);
  const nq = newQueue().length;
  const planned = Math.min(S.settings.sessionSize, due + Math.min(newLeft, nq));
  const pl = places();
  const intro = pl.filter((p) => S.cards[`d:${p.id}`]).length;
  const skelIds = ids.filter((id) => id[0] === 'o' || id[0] === 'f');
  const skelDone = skelIds.filter((id) => S.cards[id]?.ivl > 0).length;
  const fixed = ids.filter((id) => S.cards[id]?.ivl >= 21).length;
  const auto = ids.filter((id) => isAuto(S.cards[id])).length;
  const bar = (v, max) => el('div', { class: 'bar' }, el('i', { style: `width:${max ? Math.round(v / max * 100) : 0}%` }));
  const sk = streak();
  screen('神戸ナビ道場', null,
    el('section', { class: 'hero' },
      el('div', { class: 'stats3' },
        el('div', {}, el('b', {}, sk), el('small', {}, '連続日数')),
        el('div', {}, el('b', {}, t.n), el('small', {}, '今日の解答')),
        el('div', {}, el('b', {}, due), el('small', {}, '復習待ち'))),
      el('button', { class: 'primary big', onclick: () => startSession('daily'), disabled: planned === 0 },
        planned ? `今日のトレーニング（${planned}問・約${Math.max(3, Math.round(planned * 0.4))}分）` : '今日の分は完了！ また明日'),
      planned === 0 ? el('p', { class: 'muted center' }, '間隔をあけるほど記憶は長持ちします。追加で練習するなら下の「種類を選んで練習」へ') : null,
    ),
    el('section', { class: 'card' },
      el('h2', {}, '進み具合'),
      el('div', { class: 'prog' }, el('span', {}, `骨格（区・幹線・路線）`), el('span', {}, `${skelDone}/${skelIds.length}`)), bar(skelDone, skelIds.length),
      el('div', { class: 'prog' }, el('span', {}, '覚え始めた場所'), el('span', {}, `${intro}/${pl.length}`)), bar(intro, pl.length),
      el('div', { class: 'prog' }, el('span', {}, '定着（3週間以上あけても正解）'), el('span', {}, `${fixed}/${ids.length}`)), bar(fixed, ids.length),
      el('div', { class: 'prog' }, el('span', {}, '即答できる（速く正解した日が2日以上）'), el('span', {}, `${auto}`)),
    ),
    el('section', { class: 'grid2' },
      el('button', { class: 'tile', onclick: () => startSession('speed') }, el('b', {}, '⚡ スピード認定'), el('small', {}, '60秒で即答の練習')),
      el('button', { class: 'tile', onclick: practiceMenu }, el('b', {}, '🎯 種類を選んで練習'), el('small', {}, '方角・地図・乗車など')),
      el('button', { class: 'tile', onclick: placesScreen }, el('b', {}, '📍 迷った行き先'), el('small', {}, '登録して優先的に復習')),
      el('button', { class: 'tile', onclick: statsScreen }, el('b', {}, '📊 成績'), el('small', {}, '思い込み・正答率')),
      el('button', { class: 'tile', onclick: evidenceScreen }, el('b', {}, '📖 学び方の根拠'), el('small', {}, 'なぜこの方法か')),
      el('button', { class: 'tile', onclick: settingsScreen }, el('b', {}, '⚙ 設定'), el('small', {}, '1日の量・現在地・位置補正')),
    ),
    M.failed ? el('p', { class: 'muted center' }, '※ 地図を読み込めないため、地図タップ問題はお休みしています') : null,
  );
}

// ---------------------------------------------------------------- セッションの組み立て
// task: { k:'intro', id:'P:place' | 'o:..' } / { k:'test', id }
function buildDaily() {
  const now = Date.now();
  const size = S.settings.sessionSize;
  const ids = allCardIds();
  const pri = new Set(S.priority.flatMap((p) => [`d:${p}`, `t:${p}`, `r:${p}`]));
  const due = ids.filter((id) => S.cards[id] && S.cards[id].due <= now && (M.ok || !id.startsWith('t:')))
    .sort((a, b) => (pri.has(b) - pri.has(a)) || (S.cards[b].over || 0) - (S.cards[a].over || 0) || S.cards[a].due - S.cards[b].due)
    .slice(0, size);
  const newBudget = Math.min(size - due.length, Math.max(0, S.settings.newPerDay - today().neu));
  const news = newQueue().slice(0, Math.max(0, newBudget));
  return interleave(shuffle(due).map((id) => ({ k: 'test', id })), news);
}
// 復習の間に新しい項目を均等に差し込む。同じ種類が続かないように並べ直す
function interleave(tests, news) {
  const out = [];
  const step = news.length ? Math.max(1, Math.floor(tests.length / (news.length + 1))) : 0;
  let ti = 0;
  for (const n of news) {
    for (let i = 0; i < step && ti < tests.length; i++) out.push(tests[ti++]);
    out.push({ k: n.startsWith('f:') ? 'test' : 'intro', id: n, isNew: true });
  }
  while (ti < tests.length) out.push(tests[ti++]);
  for (let i = 1; i < out.length - 1; i++) {
    if (out[i].k === 'test' && out[i - 1].k === 'test' && out[i].id[0] === out[i - 1].id[0]) {
      const j = out.findIndex((x, k) => k > i && x.k === 'test' && x.id[0] !== out[i].id[0]);
      if (j > 0) [out[i], out[j]] = [out[j], out[i]];
    }
  }
  return out;
}
function buildPractice(type) {
  const ids = allCardIds().filter((id) => id[0] === type);
  const now = Date.now();
  const known = ids.filter((id) => S.cards[id]).sort((a, b) => (S.cards[a].due <= now ? 0 : 1) - (S.cards[b].due <= now ? 0 : 1) || S.cards[a].ivl - S.cards[b].ivl);
  let tasks = shuffle(known.slice(0, 15)).map((id) => ({ k: 'test', id }));
  if (tasks.length < 10 && (type === 'o' || type === 'f')) {
    const fresh = ids.filter((id) => !S.cards[id]).slice(0, 10 - tasks.length);
    tasks = interleave(tasks, fresh);
  }
  return tasks;
}
function buildSpeed() {
  const ids = allCardIds().filter((id) => S.cards[id]?.reps > 0 && /^[dfr]/.test(id));
  return shuffle(ids).map((id) => ({ k: 'test', id }));
}

// ---------------------------------------------------------------- セッションの実行
let SES = null;
async function startSession(mode, type) {
  if (mode !== 'speed' && !M.ready) loadMap();
  if (M.ready && !M.ok) await Promise.race([M.ready, new Promise((r) => setTimeout(r, 1500))]);
  startGps();
  const tasks = mode === 'daily' ? buildDaily() : mode === 'speed' ? buildSpeed() : buildPractice(type);
  if (!tasks.length || (mode === 'speed' && tasks.length < 5)) {
    screen(mode === 'speed' ? 'スピード認定' : '練習', home, el('section', { class: 'card' },
      el('p', {}, mode === 'speed' ? '即答練習には、正解したことのある問題が5問以上必要です。先に「今日のトレーニング」で覚えましょう。' : 'この種類で出せる問題がまだありません。先に「今日のトレーニング」で覚え始めましょう。'),
      el('button', { class: 'primary', onclick: home }, 'ホームへ')));
    return;
  }
  SES = { mode, tasks, base: tasks.length, i: 0, graded: new Set(), retries: {}, res: [], start: Date.now(), speedEnd: mode === 'speed' ? Date.now() + 60000 : 0 };
  next();
}
function insertLater(task, gap = 3) { SES.tasks.splice(Math.min(SES.i + 1 + gap, SES.tasks.length), 0, task); }
function next() {
  if (!SES) return home();
  if (SES.mode === 'speed' && Date.now() > SES.speedEnd) return finish();
  if (SES.i >= SES.tasks.length) {
    if (SES.mode !== 'speed') return finish();
    SES.tasks.push(...shuffle(SES.tasks.slice(0, SES.base))); // 60秒たつまで繰り返す
  }
  const task = SES.tasks[SES.i];
  if (task.k === 'intro') return renderIntro(task);
  return renderTest(task);
}
function advance() { SES.i++; next(); }
function quitSession() { if (confirm('途中でやめますか？（ここまでの記録は保存されています）')) { SES = null; home(); } }

function frame(typeLabel, ...body) {
  const total = SES.mode === 'speed' ? null : SES.tasks.length;
  const main = screen(typeLabel, quitSession);
  const top = el('div', { class: 'qtop' },
    total ? el('div', { class: 'bar thin' }, el('i', { style: `width:${Math.round(SES.i / total * 100)}%` })) : null,
    el('small', { class: 'muted' }, total ? `${SES.i + 1} / ${total}` : `残り ${Math.max(0, Math.ceil((SES.speedEnd - Date.now()) / 1000))}秒 ・ 正解 ${SES.res.filter((r) => r.ok).length}`));
  main.append(top, ...body);
  return main;
}

// 新しい項目の紹介（見て覚える → 3問後にテスト）
function renderIntro(task) {
  const id = task.id;
  if (id.startsWith('o:')) {
    const [, deckId, st] = id.split(':'); const d = DECKS.find((x) => x.id === deckId); const ch = chunkOf(d, +st);
    frame('新しく覚える：並び順',
      el('section', { class: 'card' }, el('p', { class: 'q' }, d.q),
        el('ol', { class: 'olist' }, ch.map((x) => el('li', {}, x))),
        d.note ? el('p', { class: 'note' }, '💡 ', d.note) : null,
        el('p', { class: 'muted' }, '声に出して1回なぞったら次へ。少しあとで並べ替えで出題します。'),
        el('button', { class: 'primary', onclick: () => { today().neu++; save(); insertLater({ k: 'test', id }); advance(); } }, '覚えた → 次へ')));
    return;
  }
  const pid = id.slice(2); const p = placeMap()[pid];
  if (!p) return advance();
  const sanno = placeMap().s_sannomiya;
  const rel = pid === 's_sannomiya' ? '' : `三宮から ${dir16(bearing(sanno.ll, p.ll))}・約${km(dist(sanno.ll, p.ll))}`;
  const mapBox = el('div', { class: 'mapbox' });
  frame('新しい場所',
    el('section', { class: 'card' },
      el('div', { class: 'tag' }, `${p.cat}・${p.ward || ''}`),
      el('p', { class: 'q' }, p.name),
      (p.alias || []).length ? el('p', {}, 'お客さまの呼び方：', el('b', {}, p.alias.map((a) => `「${a}」`).join(' '))) : null,
      p.st ? el('p', {}, '最寄り：', el('b', {}, p.st)) : null,
      rel ? el('p', {}, '🧭 ', el('b', {}, rel)) : null,
      p.hint ? el('p', { class: 'note' }, '💡 ', p.hint) : null),
    mapBox,
    el('button', { class: 'primary', onclick: () => {
      today().neu++;
      // 地図タップ・乗車は翌日から（同じ場所を続けて出さず、間隔をあける）
      for (const t of ['t', 'r']) if (!S.cards[`${t}:${pid}`]) S.cards[`${t}:${pid}`] = { reps: 0, ivl: 0, lapses: 0, fastDays: [], created: Date.now(), due: dayStartPlus(1) };
      S.priority = S.priority.filter((x) => x !== pid);
      save(); insertLater({ k: 'test', id: `d:${pid}` }); advance();
    } }, '覚えた → 次へ'));
  showMap(mapBox, { labels: true, pins: [{ ll: p.ll, cls: 'target', label: p.name }, ...(rel ? [{ ll: sanno.ll, cls: 'origin', label: '三宮' }] : [])], fit: rel ? [p.ll, sanno.ll] : null, center: p.ll });
}

function renderTest(task) {
  const id = task.id; const t = id[0];
  const ctx = { started: Date.now(), speed: SES.mode === 'speed', fastMs: SES.mode === 'speed' ? 3500 : 0 };
  const done = (r) => onAnswered(task, r);
  if (t === 'o') return qOrder(id, ctx, done);
  if (t === 'f') return qFact(id, ctx, done);
  const p = placeMap()[id.slice(2)];
  if (!p) return advance();
  if (t === 'd') return qDir(p, ctx, done);
  if (t === 't') return M.ok ? qTap(p, ctx, done) : advance();
  if (t === 'r') return qRide(p, ctx, done);
  advance();
}

// 回答後：採点 → 記録。まちがい（特に「確実」でのまちがい）は同じ回で3問後にもう一度
function onAnswered(task, r) {
  if (task.isNew) { today().neu++; save(); }
  const first = !SES.graded.has(task.id);
  if (first) { SES.graded.add(task.id); grade(task.id, r, { speedOnly: SES.mode === 'speed' }); }
  SES.res.push({ id: task.id, ok: r.ok, conf: r.conf, first });
  if (!r.ok && SES.mode !== 'speed') {
    const n = (SES.retries[task.id] || 0);
    if (n < 2) { SES.retries[task.id] = n + 1; insertLater({ k: 'test', id: task.id }, r.conf === 'hi' ? 2 : 3); }
  }
}

// 確信度 → コールバック。スピード認定・設定オフの時は聞かない
function askConf(host, ctx, cb, { okLabel = '決定' } = {}) {
  if (ctx.speed) return cb(null);
  if (!S.settings.confidence) { host.append(el('div', { class: 'confrow' }, el('button', { class: 'primary', onclick: () => cb(null) }, okLabel))); return; }
  host.append(el('div', { class: 'confrow' },
    el('p', { class: 'muted' }, '自信は？'),
    el('button', { class: 'conf hi', onclick: () => cb('hi') }, '確実'),
    el('button', { class: 'conf lo', onclick: () => cb('lo') }, '自信なし')));
}
function feedback(host, ok, conf, lines, mapOpts, { nextLabel = '次へ' } = {}) {
  const over = !ok && conf === 'hi';
  const box = el('section', { class: `fb ${ok ? 'good' : 'bad'}` },
    el('p', { class: 'verdict' }, ok ? '⭕ 正解' : '❌ ちがいます'),
    ...lines.map((l) => el('p', { html: l })),
    over ? el('p', { class: 'over' }, '⚠ 「確実」でのまちがい＝思い込み。ここは記憶に残りやすいチャンスです。少しあとでもう一度出します') : null);
  host.append(box);
  if (mapOpts) { const mb = el('div', { class: 'mapbox' }); host.append(mb); showMap(mb, mapOpts); }
  const btn = el('button', { class: 'primary', onclick: advance }, nextLabel);
  host.append(btn);
  btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
const FAST = { o: 2500, f: 5000, d: 7000, t: 8000, r: 8000 };

// ---- 並べ替え
function qOrder(id, ctx, done) {
  const [, deckId, st] = id.split(':'); const d = DECKS.find((x) => x.id === deckId); const ch = chunkOf(d, +st);
  let pool = shuffle(ch); if (pool.join() === ch.join()) pool = pool.reverse();
  const ans = [];
  const ansBox = el('div', { class: 'chips ans' }), poolBox = el('div', { class: 'chips' });
  const host = el('div');
  const draw = () => {
    ansBox.innerHTML = ''; poolBox.innerHTML = '';
    ans.forEach((x, i) => ansBox.append(el('button', { class: 'chip on', onclick: () => { ans.splice(i, 1); pool.push(x); draw(); } }, `${i + 1}. ${x}`)));
    if (!ans.length) ansBox.append(el('span', { class: 'muted' }, '下から順にタップ'));
    pool.forEach((x, i) => poolBox.append(el('button', { class: 'chip', onclick: () => { pool.splice(i, 1); ans.push(x); draw(); if (!pool.length) ready(); } }, x)));
  };
  let asked = false;
  const ready = () => {
    if (asked) return; asked = true;
    const ms = Date.now() - ctx.started;
    askConf(host, ctx, (conf) => {
      host.innerHTML = ''; poolBox.remove();
      ansBox.querySelectorAll('button').forEach((b) => (b.disabled = true));
      const ok = ans.every((x, i) => x === ch[i]);
      done({ ok, fast: ms < FAST.o * ch.length, conf });
      feedback(host, ok, conf, [
        ok ? '全部正しい順番です。' : `正しい順：<br><b>${ch.map((x, i) => ans[i] === x ? esc(x) : `<u>${esc(x)}</u>`).join(' → ')}</b>`,
        d.note ? `💡 ${esc(d.note)}` : '',
      ].filter(Boolean));
    }, { okLabel: '答え合わせ' });
  };
  frame(TYPE_NAME.o, el('section', { class: 'card' }, el('p', { class: 'q' }, d.q), orderChunks(d).length > 1 ? el('p', { class: 'muted' }, `（路線の一部・${ch.length}駅）`) : null, ansBox, poolBox), host);
  draw();
}

// ---- 4択（道路・ルート）
function choiceQ(label, qText, options, correct, ctx, done, { extraFb = [], mapOpts = null, sub = null } = {}) {
  const host = el('div');
  let chosen = null;
  const btns = options.map((o) => el('button', { class: 'opt', onclick: () => {
    if (chosen !== null) return;
    chosen = o; const ms = Date.now() - ctx.started;
    btns.forEach((b) => { b.disabled = true; if (b.textContent === o) b.classList.add('sel'); });
    askConf(host, ctx, (conf) => {
      host.innerHTML = '';
      const ok = o === correct;
      btns.forEach((b) => { if (b.textContent === correct) b.classList.add('right'); else if (b.textContent === o) b.classList.add('wrong'); });
      done({ ok, fast: ms < (ctx.fastMs || FAST.f), conf });
      if (ctx.speed) return speedNext(ok, host);
      feedback(host, ok, conf, [ok ? '' : `正解：<b>${esc(correct)}</b>`, ...extraFb].filter(Boolean), mapOpts);
    });
  } }, o));
  frame(label, el('section', { class: 'card' }, sub, el('p', { class: 'q' }, qText), el('div', { class: 'opts' }, btns)), host);
  if (ctx.speed) speedTimer(host, () => { if (chosen === null) { chosen = '__'; btns.forEach((b) => (b.disabled = true)); done({ ok: false, fast: false, conf: null }); speedNext(false, host, `正解：${correct}`); } });
}
function qFact(id, ctx, done) {
  const f = FACTS.find((x) => x.id === id.slice(2));
  choiceQ(TYPE_NAME.f, f.q, shuffle([f.a, ...f.d]), f.a, ctx, done);
}

// ---- 方角と距離
function qDir(p, ctx, done) {
  const pm = placeMap();
  let origin;
  if (S.settings.gps && GPS.ll && inKobe(GPS.ll) && dist(GPS.ll, p.ll) > 800 && Math.random() < 0.4) origin = { name: 'いまいる場所', ll: GPS.ll };
  else {
    const cands = ORIGINS.map((o) => pm[o]).filter((o) => o && o.id !== p.id && dist(o.ll, p.ll) > 800);
    origin = pick(cands.length ? cands : [pm.s_sannomiya]);
  }
  const b = bearing(origin.ll, p.ll), dm = dist(origin.ll, p.ll);
  const host = el('div');
  let di = null, bi = null;
  const grid = el('div', { class: 'compass' });
  const order = [7, 0, 1, 6, -1, 2, 5, 4, 3];
  const dirBtns = [];
  for (const k of order) {
    if (k < 0) { grid.append(el('div', { class: 'cc' }, el('small', {}, '起点'), el('b', {}, origin.name.replace(/（.*）/, '')))); continue; }
    const lbl = DIRS[k] + (k === 0 ? '\n(山側)' : k === 4 ? '\n(海側)' : '');
    const btn = el('button', { class: 'dir', onclick: () => { if (di !== null) return; di = k; btn.classList.add('sel'); dirBtns.forEach((x) => (x.disabled = true)); afterDir(); } }, lbl);
    dirBtns[k] = btn; grid.append(btn);
  }
  const bandRow = el('div', { class: 'bands hidden' });
  const bandBtns = BANDS.map((bd, i) => el('button', { class: 'opt', onclick: () => { if (bi !== null) return; bi = i; bandBtns[i].classList.add('sel'); bandBtns.forEach((x) => (x.disabled = true)); afterBand(); } }, bd.label));
  bandRow.append(el('p', { class: 'muted' }, '距離（直線）は？'), el('div', { class: 'opts four' }, bandBtns));
  const afterDir = () => {
    if (ctx.speed) return finishDir(null, true);
    bandRow.classList.remove('hidden'); bandRow.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  let ms = 0;
  const afterBand = () => { ms = Date.now() - ctx.started; askConf(host, ctx, (conf) => finishDir(conf, false)); };
  const finishDir = (conf, speed) => {
    if (speed) ms = Date.now() - ctx.started;
    host.innerHTML = '';
    const okD = dirOk(di, b), okB = speed ? true : bandOk(bi, dm);
    const ok = okD && okB;
    const right = Math.round(b / 45) % 8;
    dirBtns[right]?.classList.add('right'); if (!okD) dirBtns[di]?.classList.add('wrong');
    done({ ok, fast: ms < (speed ? 3500 : FAST.d), conf });
    if (ctx.speed) return speedNext(ok, host, `正解：${dir16(b)}`);
    const rb = BANDS.findIndex((x) => dm >= x.min && dm < x.max);
    bandBtns[rb]?.classList.add('right'); if (!okB) bandBtns[bi]?.classList.add('wrong');
    feedback(host, ok, conf, [
      `${esc(origin.name)} → ${esc(p.name)}：<b>${dir16(b)}・約${km(dm)}</b>`,
      !okD ? `方角がちがいます（あなた：${DIRS[di]}）` : '', !okB ? `距離がちがいます（あなた：${BANDS[bi].label}）` : '',
      p.hint ? `💡 ${esc(p.hint)}` : '',
    ].filter(Boolean), { labels: true, pins: [{ ll: origin.ll, cls: 'origin', label: origin.name.replace(/（.*）/, '') }, { ll: p.ll, cls: 'target', label: p.name }], line: [origin.ll, p.ll], fit: [origin.ll, p.ll] });
  };
  frame(TYPE_NAME.d, el('section', { class: 'card' },
    el('p', { class: 'q' }, el('span', { class: 'muted' }, `${origin.name} から見て`), el('br'), p.name, el('span', { class: 'muted' }, ' はどっち？')),
    grid, bandRow), host);
  if (ctx.speed) speedTimer(host, () => { if (di === null) { di = -1; dirBtns.forEach((x) => (x.disabled = true)); done({ ok: false, fast: false, conf: null }); speedNext(false, host, `正解：${dir16(b)}`); } });
}

// ---- 地図タップ（地名を消した地図に位置を置く）
function qTap(p, ctx, done) {
  const host = el('div');
  const mapBox = el('div', { class: 'mapbox tall' });
  let tapLL = null, pin = null, locked = false;
  frame(TYPE_NAME.t, el('section', { class: 'card' },
    el('p', { class: 'q' }, p.name, el('span', { class: 'muted' }, ' はどこ？')),
    el('p', { class: 'muted' }, '地名を消した地図です。拡大して位置をタップ → 自信を選んで決定')), mapBox, host);
  showMap(mapBox, { labels: false });
  let confShown = false;
  M.click = (ll) => {
    if (locked) return;
    tapLL = ll; if (pin) pin.remove(); pin = addPin(ll, 'guess', 'あなた');
    if (confShown) return; confShown = true;
    askConf(host, ctx, (conf) => {
      if (locked) return; locked = true; M.click = null;
      const ms = Date.now() - ctx.started;
      const dm = dist(tapLL, p.ll);
      // 600m以内なら正解、1.2km以内は「惜しい」（正解扱いだが次回を早める）
      const ok = dm <= 1200, close = dm > 600;
      done({ ok, fast: ok && !close && ms < FAST.t, conf });
      host.innerHTML = '';
      mapBox.remove();
      feedback(host, ok, conf, [
        `ずれ：<b>${km(dm)}</b>${dm <= 300 ? '（ぴったり！）' : close && ok ? '（惜しい）' : ''}`,
        p.hint ? `💡 ${esc(p.hint)}` : '',
      ].filter(Boolean), { labels: true, pins: [{ ll: tapLL, cls: 'guess', label: 'あなた' }, { ll: p.ll, cls: 'target', label: p.name }], line: [tapLL, p.ll], fit: [tapLL, p.ll] });
    }, { okLabel: '決定' });
  };
}

// ---- 乗車（お客さまの呼び方 → 正式名 → 最寄り駅）
function qRide(p, ctx, done) {
  const alias = pick(uniqueAliases()(p).length ? uniqueAliases()(p) : [p.name]);
  const all = places().filter((x) => x.id !== p.id && x.st);
  const same = shuffle(all.filter((x) => x.cat === p.cat)), other = shuffle(all.filter((x) => x.cat !== p.cat));
  const names = shuffle([p.name, ...[...same, ...other].slice(0, 3).map((x) => x.name)]);
  const sts = shuffle([p.st, ...shuffle([...new Set(all.map((x) => x.st).filter((s) => s !== p.st))]).slice(0, 3)]);
  const host = el('div');
  const say = el('div', { class: 'say' }, '🧑 「', el('b', {}, alias), ' まで」');
  let step = 0, ok1 = false, ms = 0;
  const box = el('section', { class: 'card' }, say);
  const mk = (q, opts, correct, onPick) => {
    const wrap = el('div', {}, el('p', { class: 'q small' }, q));
    const bs = opts.map((o) => el('button', { class: 'opt', onclick: () => { bs.forEach((b) => { b.disabled = true; if (b.textContent === o) b.classList.add('sel'); }); onPick(o, bs); } }, o));
    wrap.append(el('div', { class: 'opts' }, bs)); box.append(wrap); wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return bs;
  };
  const mark = (bs, o, correct) => bs.forEach((b) => { if (b.textContent === correct) b.classList.add('right'); else if (b.textContent === o) b.classList.add('wrong'); });
  const b1 = mk('どこのこと？', names, p.name, (o) => {
    ok1 = o === p.name; mark(b1, o, p.name);
    if (ctx.speed) { done({ ok: ok1, fast: Date.now() - ctx.started < 3500, conf: null }); return speedNext(ok1, host, `正解：${p.name}`); }
    step = 1;
    const b2 = mk('最寄りの駅は？', sts, p.st, (o2) => {
      ms = Date.now() - ctx.started; const ok2 = o2 === p.st;
      askConf(host, ctx, (conf) => {
        mark(b2, o2, p.st); host.innerHTML = '';
        const ok = ok1 && ok2;
        done({ ok, fast: ms < FAST.r, conf });
        const sanno = placeMap().s_sannomiya;
        feedback(host, ok, conf, [
          `「${esc(alias)}」＝<b>${esc(p.name)}</b>（${esc(p.ward || '')}）`, `最寄り：<b>${esc(p.st)}</b>`,
          `三宮から ${dir16(bearing(sanno.ll, p.ll))}・約${km(dist(sanno.ll, p.ll))}`, p.hint ? `💡 ${esc(p.hint)}` : '',
        ], { labels: true, pins: [{ ll: p.ll, cls: 'target', label: p.name }], center: p.ll, zoom: 13.5 });
      });
    });
  });
  frame(TYPE_NAME.r, box, host);
  if (ctx.speed) speedTimer(host, () => { if (step === 0 && !b1[0].disabled) { b1.forEach((b) => (b.disabled = true)); done({ ok: false, fast: false, conf: null }); speedNext(false, host, `正解：${p.name}`); } });
}

// ---- スピード認定用
function speedTimer(host, onTimeout) {
  const bar = el('div', { class: 'bar timer' }, el('i'));
  host.before(bar);
  requestAnimationFrame(() => { bar.firstChild.style.transition = 'width 4s linear'; bar.firstChild.style.width = '100%'; });
  SES.timer = setTimeout(onTimeout, 4000);
}
function speedNext(ok, host, msg = '') {
  clearTimeout(SES.timer);
  host.append(el('p', { class: `flash ${ok ? 'good' : 'bad'}` }, ok ? '⭕' : `❌ ${msg}`));
  setTimeout(advance, ok ? 350 : 1300);
}

// ---------------------------------------------------------------- 結果
function finish() {
  const r = SES.mode === 'speed' ? SES.res : SES.res.filter((x) => x.first);
  const ok = r.filter((x) => x.ok).length;
  const over = r.filter((x) => !x.ok && x.conf === 'hi');
  const mins = Math.max(1, Math.round((Date.now() - SES.start) / 60000));
  const speed = SES.mode === 'speed';
  SES = null;
  screen('おつかれさまでした', home,
    el('section', { class: 'hero' },
      el('div', { class: 'stats3' },
        el('div', {}, el('b', {}, `${ok}/${r.length}`), el('small', {}, speed ? '正解' : '正解（初回）')),
        el('div', {}, el('b', {}, r.length ? `${Math.round(ok / r.length * 100)}%` : '-'), el('small', {}, '正答率')),
        el('div', {}, el('b', {}, speed ? '60秒' : `${mins}分`), el('small', {}, '時間'))),
      el('p', { class: 'muted center' }, r.length && ok / r.length > 0.95 ? '正答率が高すぎる時は、設定で1日の新しい項目を増やすと効率が上がります' : '正答率85%前後が、いちばん身につく難しさです')),
    over.length ? el('section', { class: 'card' }, el('h2', {}, '⚠ 思い込みだった問題'), el('ul', {}, over.map((x) => el('li', {}, cardLabel(x.id)))), el('p', { class: 'muted' }, '明日の復習で優先して出します')) : null,
    el('button', { class: 'primary', onclick: home }, 'ホームへ'));
}

// ---------------------------------------------------------------- 練習メニュー
function practiceMenu() {
  const items = [['d', '🧭 方角と距離', '起点から見た方角・距離'], ['t', '🗺 地図タップ', '地名なしの地図に位置を置く'], ['r', '🚕 乗車', 'お客さまの呼び方 → 場所・最寄り駅'], ['o', '🔢 並べ替え', '区・幹線・路線の順番'], ['f', '🛣 道路・ルート', '橋・トンネル・高速']];
  screen('種類を選んで練習', home,
    el('p', { class: 'muted' }, '覚え始めた項目の中から、次の復習が近いもの・苦手なものを出します。'),
    ...items.map(([t, a, b]) => el('button', { class: 'tile wide', onclick: () => startSession('practice', t), disabled: t === 't' && M.failed }, el('b', {}, a), el('small', {}, b))));
}

// ---------------------------------------------------------------- 迷った行き先・地点一覧
function placesScreen() {
  const list = el('div', { class: 'plist' });
  const input = el('input', { type: 'search', placeholder: '名前・呼び方で探す（例：中央市民）' });
  const draw = () => {
    const q = input.value.trim();
    list.innerHTML = '';
    for (const p of places().filter((x) => !q || x.name.includes(q) || (x.alias || []).some((a) => a.includes(q)) || (x.ward || '').includes(q))) {
      const c = S.cards[`d:${p.id}`];
      const pri = S.priority.includes(p.id);
      list.append(el('div', { class: 'pitem' },
        el('button', { class: 'pname', onclick: () => placeDetail(p.id) }, el('b', {}, p.name), el('small', {}, `${p.cat}・${p.ward || ''}・${status(c)}`)),
        el('button', { class: `flag ${pri ? 'on' : ''}`, onclick: () => { togglePriority(p.id); draw(); } }, pri ? '優先中' : '迷った')));
    }
  };
  input.addEventListener('input', draw);
  screen('迷った行き先', home,
    el('p', { class: 'muted' }, '乗務中に迷った行き先は「迷った」を押してください。次のトレーニングで最優先に出します（実際に困った場所ほど覚える価値が高い）。'),
    el('button', { class: 'tile wide', onclick: addCustomScreen }, el('b', {}, '＋ リストにない行き先を追加'), el('small', {}, '住所（地理院で検索）または地図で指定')),
    input, list);
  draw();
}
function togglePriority(pid) {
  if (S.priority.includes(pid)) S.priority = S.priority.filter((x) => x !== pid);
  else {
    S.priority.push(pid);
    for (const t of ['d', 't', 'r']) if (S.cards[`${t}:${pid}`]) S.cards[`${t}:${pid}`].due = Date.now(); // すでに学習中なら今すぐ復習へ
  }
  save();
}
function placeDetail(pid) {
  const p = placeMap()[pid];
  const mapBox = el('div', { class: 'mapbox tall' });
  const info = el('div');
  let editing = false;
  const editBtn = el('button', { class: 'ghost', onclick: () => {
    editing = !editing; editBtn.textContent = editing ? '地図をタップして新しい位置を指定…（取消）' : '位置を修正する';
    M.click = editing ? (ll) => {
      if (!confirm(`位置を ${km(dist(p.base || p.ll, ll))} 動かして保存しますか？`)) return;
      S.fixes[pid] = { ll, src: 'manual' }; save(); placeDetail(pid);
    } : null;
  } }, '位置を修正する');
  const cards = ['d', 't', 'r'].map((t) => [t, S.cards[`${t}:${pid}`]]).filter(([, c]) => c);
  screen(p.name, placesScreen,
    el('section', { class: 'card' },
      el('div', { class: 'tag' }, `${p.cat}・${p.ward || ''}`),
      (p.alias || []).length ? el('p', {}, '呼び方：', p.alias.map((a) => `「${a}」`).join(' ')) : null,
      p.st ? el('p', {}, '最寄り：', p.st) : null,
      p.hint ? el('p', { class: 'note' }, '💡 ', p.hint) : null,
      cards.length ? el('p', { class: 'muted' }, cards.map(([t, c]) => `${TYPE_NAME[t]}：${status(c)}${c.ivl ? `（次は${c.ivl}日後）` : ''}`).join(' ／ ')) : el('p', { class: 'muted' }, 'まだ学習していません'),
      S.fixes[pid] ? el('p', { class: 'muted' }, `位置は${S.fixes[pid].src === 'gsi' ? '地理院の住所検索で' : '手動で'}補正済み`) : null),
    mapBox, info,
    el('div', { class: 'row' }, editBtn,
      S.fixes[pid] ? el('button', { class: 'ghost', onclick: () => { delete S.fixes[pid]; save(); placeDetail(pid); } }, '元の位置に戻す') : null,
      p.custom ? el('button', { class: 'ghost danger', onclick: () => { if (!confirm('この行き先を削除しますか？')) return; S.custom = S.custom.filter((x) => x.id !== pid); for (const t of ['d', 't', 'r']) delete S.cards[`${t}:${pid}`]; S.priority = S.priority.filter((x) => x !== pid); save(); placesScreen(); } }, '削除') : null));
  showMap(mapBox, { labels: true, pins: [{ ll: p.ll, cls: 'target', label: p.name }], center: p.ll, zoom: 15 });
  if (!M.ok) loadMap().then((ok) => ok && placeDetail(pid));
}
async function gsiSearch(q) {
  const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error('http');
  const list = await res.json();
  return (Array.isArray(list) ? list : []).filter((f) => f?.geometry?.coordinates).map((f) => ({ ll: [+f.geometry.coordinates[1], +f.geometry.coordinates[0]], title: f.properties?.title || q }));
}
function addCustomScreen() {
  const name = el('input', { placeholder: '名前（例：〇〇整形外科）' });
  const alias = el('input', { placeholder: 'お客さまの呼び方（任意・読点区切り）' });
  const addr = el('input', { placeholder: '住所（例：神戸市中央区港島南町2丁目1）' });
  const msg = el('p', { class: 'muted' });
  const mapBox = el('div', { class: 'mapbox' });
  let ll = null, pin = null;
  const setLL = (x) => { ll = x; if (M.ok) { if (pin) pin.remove(); pin = addPin(x, 'target', name.value || '新しい行き先'); M.map.jumpTo({ center: [x[1], x[0]], zoom: 15 }); } };
  screen('行き先を追加', placesScreen,
    el('section', { class: 'card form' }, name, alias, addr,
      el('div', { class: 'row' },
        el('button', { class: 'ghost', onclick: async () => {
          if (!addr.value.trim()) { msg.textContent = '住所を入れてください'; return; }
          msg.textContent = '地理院で検索中…';
          try {
            const hit = (await gsiSearch(addr.value.trim())).find((h) => inKobe(h.ll));
            if (!hit) { msg.textContent = '神戸市内で見つかりませんでした。地図をタップして指定できます'; return; }
            setLL(hit.ll); msg.textContent = `見つかりました：${hit.title}（違えば地図をタップで修正）`;
          } catch { msg.textContent = '検索できませんでした（通信を確認）。地図をタップして指定できます'; }
        } }, '住所で位置を検索')),
      msg),
    mapBox,
    el('button', { class: 'primary', onclick: () => {
      if (!name.value.trim()) { msg.textContent = '名前を入れてください'; return; }
      if (!ll) { msg.textContent = '位置が決まっていません（住所検索か地図タップ）'; return; }
      const id = `c_${Date.now().toString(36)}`;
      S.custom.push({ id, custom: true, cat: '自分の行き先', tier: 1, name: name.value.trim(), ward: '', ll, alias: alias.value.split(/[、,，\s]+/).map((s) => s.trim()).filter(Boolean) });
      S.priority.push(id); save(); placesScreen();
    } }, '追加して優先的に覚える'));
  showMap(mapBox, { labels: true });
  M.click = (x) => setLL(x);
}

// ---------------------------------------------------------------- 成績
function statsScreen() {
  const ids = allCardIds();
  const rows = Object.keys(TYPE_NAME).map((t) => {
    const xs = ids.filter((id) => id[0] === t);
    const c = (f) => xs.filter((id) => f(S.cards[id])).length;
    return el('tr', {}, el('td', {}, TYPE_NAME[t]), el('td', {}, c((x) => x && x.ivl >= 21)), el('td', {}, c((x) => x && x.ivl < 21)), el('td', {}, c((x) => !x)), el('td', {}, c(isAuto)));
  });
  const tot = Object.values(S.days).reduce((a, d) => ({ hiN: a.hiN + d.hiN, hiOk: a.hiOk + d.hiOk, loN: a.loN + d.loN, loOk: a.loOk + d.loOk }), { hiN: 0, hiOk: 0, loN: 0, loOk: 0 });
  const pct = (a, b) => b ? `${Math.round(a / b * 100)}%（${b}問）` : '-';
  const over = ids.filter((id) => S.cards[id]?.over).sort((a, b) => S.cards[b].lastOver - S.cards[a].lastOver).slice(0, 12);
  const weak = ids.filter((id) => S.cards[id]?.lapses >= 2).sort((a, b) => S.cards[b].lapses - S.cards[a].lapses).slice(0, 12);
  const days = []; for (let i = 13; i >= 0; i--) { const k = dayKey(Date.now() - i * 864e5); days.push([k.slice(5), S.days[k]?.n || 0]); }
  const mx = Math.max(10, ...days.map((d) => d[1]));
  screen('成績', home,
    el('section', { class: 'card' }, el('h2', {}, '種類別'),
      el('table', {}, el('tr', {}, ...['種類', '定着', '学習中', '未', '即答'].map((h) => el('th', {}, h))), rows)),
    el('section', { class: 'card' }, el('h2', {}, '直近14日'),
      el('div', { class: 'chart' }, days.map(([k, n]) => el('div', { class: 'col', title: `${k}: ${n}問` }, el('i', { style: `height:${Math.round(n / mx * 100)}%` }), el('small', {}, k.slice(3)))))),
    el('section', { class: 'card' }, el('h2', {}, '自信と正答率（メタ認知）'),
      el('p', {}, '「確実」の正答率：', el('b', {}, pct(tot.hiOk, tot.hiN))),
      el('p', {}, '「自信なし」の正答率：', el('b', {}, pct(tot.loOk, tot.loN))),
      el('p', { class: 'muted' }, '「確実」が95%以上なら自分の知識を正しく把握できています。低い場合は思い込みが多いサイン。')),
    over.length ? el('section', { class: 'card' }, el('h2', {}, '⚠ 思い込みがあった問題'), el('ul', {}, over.map((id) => el('li', {}, cardLabel(id))))) : null,
    weak.length ? el('section', { class: 'card' }, el('h2', {}, '苦手（2回以上まちがえた）'), el('ul', {}, weak.map((id) => el('li', {}, `${cardLabel(id)} ×${S.cards[id].lapses}`)))) : null);
}

// ---------------------------------------------------------------- 学び方の根拠
function evidenceScreen() {
  const E = [
    ['思い出す練習（テスト効果）', '地図や資料を読み返すより、思い出そうとする方が長く覚えていられる。1週間後の記憶で大きな差が出る。', 'Roediger & Karpicke (2006) Psychological Science / Dunlosky et al. (2013) で「効果が高い」と評価'],
    ['間隔をあけた復習', '同じ回数でも、日をあけて復習した方が忘れにくい。正解するたびに間隔を広げる（1日→2〜3日→1週…）。', 'Cepeda et al. (2006, 2008) のメタ分析・大規模実験'],
    ['まぜて出す（交互練習）', '同じ種類を続けて解くより、種類をまぜる方が「どの知識を使うか」を見分ける力がつく。', 'Rohrer & Taylor (2007) / Brunmair & Richter (2019) メタ分析'],
    ['その場で答え合わせ', 'まちがいはすぐに正解と「どれだけずれたか」を示すと修正されやすい。', 'Hattie & Timperley (2007) / Butler & Roediger (2008)'],
    ['自信ありの誤り（超修正効果）', '「確実」と思ってまちがえた問題は、正解を見ると特によく覚え直せる。だから確信度を聞き、思い込みを重点的に出し直す。', 'Butterfield & Metcalfe (2001) / Metcalfe (2017)'],
    ['骨格 → 場所 → 俯瞰', '道の知識は「目印 → ルート → 地図として俯瞰」の順に育つ。区の並び・幹線・路線を先に入れ、場所をそこに結びつける。方角当ては空間認知研究の「指差し課題」そのもの。', 'Siegel & White (1975) / Ishikawa & Montello (2006)'],
    ['ナビに頼らない', 'GPSナビに頼るほど空間の記憶が育ちにくい。答えは自分で方角や位置を作る形にしている。', 'Dahmani & Bohbot (2020) Scientific Reports / Ishikawa et al. (2008)'],
    ['ロンドンのタクシー運転手', '長期間ルートを覚えた運転手は空間記憶に関わる脳（海馬）が大きくなる。地理は練習で身につく技能。', 'Maguire et al. (2000) PNAS / Woollett & Maguire (2011)'],
    ['ちょうどよい難しさ', '正答率が85%前後のとき学習効率が最大になりやすい。新しい項目の量は設定で調整できる。', 'Wilson et al. (2019) Nature Communications / Bjork (1994)「望ましい困難」'],
    ['言葉で結びつける', '「ポーアイ南部、医療センター駅前」のように位置関係を言葉で添えると記憶の手がかりが増える。', 'Paivio (1971) 二重符号化 / Pressley et al. (1987) 精緻化質問'],
    ['短く毎日', '1回5〜10分を毎日。客待ちの間に1回分。長時間まとめてやるより効果が高い。', '分散効果（Cepeda et al. 2006）'],
  ];
  screen('学び方の根拠', home,
    el('p', { class: 'muted' }, 'このアプリは、効果が実証されている学習法だけを組み合わせています。'),
    ...E.map(([h, b, s]) => el('section', { class: 'card' }, el('h2', {}, h), el('p', {}, b), el('p', { class: 'muted small' }, s))),
    el('section', { class: 'card' }, el('h2', {}, 'おすすめの使い方'),
      el('ol', {},
        el('li', {}, '毎日「今日のトレーニング」を1回（客待ちの間に）'),
        el('li', {}, '乗務中に迷った場所は、降ろした後すぐ「迷った」に登録'),
        el('li', {}, '慣れてきたら「スピード認定」で即答できるまで'),
        el('li', {}, '設定で「現在地を起点にする」をオンにすると、実際に走っている場所から方角を考える問題が出ます'))),
    el('section', { class: 'card' }, el('h2', {}, 'データについて'),
      el('p', { class: 'muted' }, '場所の座標はおおよその位置です（数百mずれることがあります）。設定の「位置を地理院で補正」で国土地理院の住所検索を使って補正できます。違っている場所は地点の画面で手直しできます。地図：© OpenStreetMap contributors / OpenFreeMap')));
}

// ---------------------------------------------------------------- 設定
function settingsScreen() {
  const st = S.settings;
  const sel = (key, opts, label) => el('label', { class: 'set' }, el('span', {}, label),
    el('select', { onchange: (e) => { st[key] = +e.target.value; save(); } }, opts.map((o) => el('option', { value: o, selected: st[key] === o }, o))));
  const chk = (key, label, sub, after) => el('label', { class: 'set' }, el('span', {}, label, el('br'), el('small', { class: 'muted' }, sub)),
    el('input', { type: 'checkbox', checked: st[key], onchange: (e) => { st[key] = e.target.checked; save(); after && after(); } }));
  const msg = el('p', { class: 'muted' });
  screen('設定', home,
    el('section', { class: 'card' },
      sel('newPerDay', [5, 8, 12, 16, 20, 30], '1日に新しく覚える数'),
      sel('sessionSize', [10, 15, 20, 30, 40], '1回の問題数'),
      chk('confidence', '確信度を聞く', '「確実/自信なし」で思い込みを見つける（おすすめ）'),
      chk('gps', '現在地を起点にする', '方角の問題で「いまいる場所から」も出す', startGps)),
    el('section', { class: 'card' }, el('h2', {}, '位置を地理院で補正'),
      el('p', { class: 'muted' }, '住所がわかっている場所を、国土地理院の住所検索で調べ直して位置を補正します（元の位置から1.5km以内の結果だけ採用。手で直した場所はそのまま）。'),
      el('button', { class: 'ghost', onclick: async (e) => {
        e.target.disabled = true;
        const ps = PLACES.filter((p) => p.addr && S.fixes[p.id]?.src !== 'manual');
        let n = 0, moved = 0, sum = 0, fail = 0;
        for (const p of ps) {
          msg.textContent = `確認中… ${++n}/${ps.length}`;
          try {
            const h = (await gsiSearch(p.addr)).find((x) => dist(x.ll, p.ll) <= 1500);
            if (h) { const d = dist(h.ll, p.ll); if (d > 30) { S.fixes[p.id] = { ll: h.ll, src: 'gsi' }; moved++; sum += d; } else delete S.fixes[p.id]; }
          } catch { fail++; }
          await new Promise((r) => setTimeout(r, 250));
        }
        save();
        msg.textContent = fail === ps.length ? '通信できませんでした' : `完了：${moved}か所を補正（平均 ${moved ? km(sum / moved) : '0m'} 移動）${fail ? `・${fail}件は失敗` : ''}`;
        e.target.disabled = false;
      } }, '補正する'), msg),
    el('section', { class: 'card' }, el('h2', {}, 'データ'),
      el('button', { class: 'ghost danger', onclick: () => { if (confirm('学習の記録をすべて消しますか？（追加した行き先と位置の補正は残ります）')) { S.cards = {}; S.days = {}; S.priority = []; save(); home(); } } }, '学習記録をリセット')));
}

// ---------------------------------------------------------------- 起動
home();
loadMap().then(() => { if (!SES && $app().dataset.scr === '神戸ナビ道場') home(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// テスト用（ブラウザのコンソールから確認できるように）
window.__kobe = { S, allCardIds, newQueue, buildDaily, places, dirOk, bandOk, bearing, dist };
