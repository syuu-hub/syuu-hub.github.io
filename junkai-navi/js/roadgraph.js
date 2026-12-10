// スマホの中でルートを計算するための道路網（tools/build_graph.py が作るファイル）を読む
//
// ファイル（gzip で圧縮）の中身（すべてリトルエンディアン。4バイトごとにそろえる）
//   'JKRG'・版・点の数 nV・辺の数 nE・区間の数 nG・途中の点の数 nS・右左折禁止の数 nR・名前のバイト数・予備×2・範囲（西南東北、100万分の1度）
//   点の経度・緯度（100万分の1度）、点ごとの最初の辺（nV+1）、辺の行き先の点、辺の区間（最上位ビット＝区間を逆向きに通る）
//   区間の長さ（m）・名前の番号・途中の点の最初の番号（nG+1）・道の種類・印、途中の点（ひとつ前の点からの差）
//   右左折禁止（来る辺・行く辺・「〜へしか行けない」か）、名前（改行区切り）
export const F_LINK = 1, F_ROUNDABOUT = 2, F_SERVICE_MINOR = 4;
export const REV = 0x80000000;

export function parseGraph(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'JKRG') throw new Error('道路網のファイルではありません');
  const u = (i) => dv.getUint32(4 + i * 4, true);
  const version = u(0), nV = u(1), nE = u(2), nG = u(3), nS = u(4), nR = u(5), nameBytes = u(6);
  const bbox = [0, 1, 2, 3].map((i) => dv.getInt32(40 + i * 4, true) / 1e6);
  let off = 56;
  const take = (T, n) => { const a = new T(buf, off, n); off += n * T.BYTES_PER_ELEMENT; off += -off & 3; return a; };
  const G = {
    version, nV, nE, nG, nS, nR, bbox,
    vlon: take(Int32Array, nV), vlat: take(Int32Array, nV),
    first: take(Uint32Array, nV + 1),
    etarget: take(Uint32Array, nE), egeom: take(Uint32Array, nE),
    glen: take(Float32Array, nG), gname: take(Uint32Array, nG), gshape: take(Uint32Array, nG + 1),
    gclass: take(Uint8Array, nG), gflags: take(Uint8Array, nG),
    shape: take(Int32Array, 2 * nS),
    rfrom: take(Uint32Array, nR), rto: take(Uint32Array, nR), ronly: take(Uint8Array, nR),
  };
  G.names = new TextDecoder().decode(new Uint8Array(buf, off, nameBytes)).split('\n');
  return prepare(G);
}

// 読み込んだあとに1回だけ作る表：辺の始点、区間ごとの順向き・逆向きの辺、辺の向き（始め・終わり）、右左折禁止、近くの道を探す格子
export function prepare(G) {
  const { nV, nE, nG, first, egeom } = G;
  G.esource = new Uint32Array(nE);
  for (let v = 0; v < nV; v++) for (let e = first[v]; e < first[v + 1]; e++) G.esource[e] = v;
  G.gfwd = new Int32Array(nG).fill(-1);
  G.grev = new Int32Array(nG).fill(-1);
  for (let e = 0; e < nE; e++) { const g = egeom[e] & ~REV; if (egeom[e] & REV) G.grev[g] = e; else G.gfwd[g] = e; }
  // 区間の点（始点・途中・終点）を、度で1つの配列に（区間 g の点は gpt[2*gp0[g]] から gpn[g] 個）
  G.gp0 = new Uint32Array(nG + 1);
  let tot = 0;
  for (let g = 0; g < nG; g++) { G.gp0[g] = tot; tot += 2 + G.gshape[g + 1] - G.gshape[g]; }
  G.gp0[nG] = tot;
  G.gpt = new Float64Array(2 * tot);
  for (let g = 0; g < nG; g++) {
    const e = G.gfwd[g] >= 0 ? G.gfwd[g] : G.grev[g];
    const rev = (egeom[e] & REV) !== 0;
    const a = rev ? G.etarget[e] : G.esource[e], b = rev ? G.esource[e] : G.etarget[e];
    let x = G.vlon[a], y = G.vlat[a], k = 2 * G.gp0[g];
    G.gpt[k++] = x / 1e6; G.gpt[k++] = y / 1e6;
    for (let s = G.gshape[g]; s < G.gshape[g + 1]; s++) { x += G.shape[2 * s]; y += G.shape[2 * s + 1]; G.gpt[k++] = x / 1e6; G.gpt[k++] = y / 1e6; }
    G.gpt[k++] = G.vlon[b] / 1e6; G.gpt[k++] = G.vlat[b] / 1e6;
  }
  // 辺の向き（度）：出だしと終わり
  G.eb0 = new Float32Array(nE); G.eb1 = new Float32Array(nE);
  for (let e = 0; e < nE; e++) {
    const g = egeom[e] & ~REV, rev = (egeom[e] & REV) !== 0, p0 = G.gp0[g], n = G.gp0[g + 1] - p0;
    const P = (i) => [G.gpt[2 * (p0 + i)], G.gpt[2 * (p0 + i) + 1]];
    const s0 = rev ? n - 1 : 0, s1 = rev ? n - 2 : 1, t0 = rev ? 1 : n - 2, t1 = rev ? 0 : n - 1;
    G.eb0[e] = brg(P(s0), P(s1)); G.eb1[e] = brg(P(t0), P(t1));
  }
  // 右左折禁止：来る辺 → [{ to, only }]
  G.restr = new Map();
  for (let i = 0; i < G.nR; i++) {
    const a = G.restr.get(G.rfrom[i]) || [];
    a.push({ to: G.rto[i], only: !!G.ronly[i] });
    G.restr.set(G.rfrom[i], a);
  }
  // 近くの道を探す格子（約170m四方）。区間の線分が通るマスに、区間の番号を入れる
  G.cellX = 0.0018; G.cellY = 0.0015;
  const cells = new Map();
  const key = (cx, cy) => cx * 65536 + cy;
  for (let g = 0; g < nG; g++) {
    const p0 = G.gp0[g], n = G.gp0[g + 1] - p0;
    let last = -1;
    for (let i = 0; i + 1 < n; i++) {
      const ax = G.gpt[2 * (p0 + i)], ay = G.gpt[2 * (p0 + i) + 1], bx = G.gpt[2 * (p0 + i + 1)], by = G.gpt[2 * (p0 + i + 1) + 1];
      const x0 = Math.floor(Math.min(ax, bx) / G.cellX), x1 = Math.floor(Math.max(ax, bx) / G.cellX);
      const y0 = Math.floor(Math.min(ay, by) / G.cellY), y1 = Math.floor(Math.max(ay, by) / G.cellY);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy);
        if (k === last) continue;
        const arr = cells.get(k);
        if (!arr) cells.set(k, [g]); else if (arr[arr.length - 1] !== g) arr.push(g);
        last = k;
      }
    }
  }
  G.cells = cells;
  G.cellKey = key;
  return G;
}

const RAD = Math.PI / 180;
export function brg(a, b) {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return ((Math.atan2(y, x) / RAD) + 360) % 360;
}

// gzip のファイルを読んで道路網にする。サーバーが圧縮をほどいて送る場合もあるので、先頭の2バイト（1f 8b）で見分ける
export async function loadGraph(url, fetchFn = fetch, gunzip = null) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`道路網を読み込めません (${res.status})`);
  let buf = await res.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] === 0x1f && b[1] === 0x8b) {
    if (gunzip) buf = await gunzip(buf);
    else buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return parseGraph(buf);
}
