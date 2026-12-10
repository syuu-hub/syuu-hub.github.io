#!/usr/bin/env python3
"""巡回ナビ：スマホの中でルートを計算するための道路網を作る（GitHub Actions で週1回）

  python3 tools/build_graph.py 入力.osm.pbf（または .osm） 出力.bin.gz [西,南,東,北 または data/kobe-area.json]
  （区域のファイルを渡すと、営業区域から1.5km外までの道を残す。tools/zone.py）

・OpenStreetMap の道路のうち、タクシーが流しで走れる道だけを使う
  （高速道路・有料道路・車の通れない道・私道・駐車場の中の通路は入れない）
・一方通行、ロータリー、右左折禁止（「〜へは曲がれない」「〜へしか行けない」）を入れる
・一番大きな「どこからでもどこへでも行ける」つながり（強連結成分）だけを残す
  （孤立した道に合わせて「道が見つからない」になるのを防ぐ）
・ファイルの形は js/roadgraph.js の読み込みと対になっている（下の write 関数）
"""
import gzip
import math
import struct
import sys

import osmium

from zone import parse as parse_area

# 道の種類（0 が一番太い）。速さ・曲がりにくさは js/localrouter.js で決める
CLASSES = {
    'trunk': 0, 'trunk_link': 0, 'primary': 1, 'primary_link': 1, 'secondary': 2, 'secondary_link': 2,
    'tertiary': 3, 'tertiary_link': 3, 'unclassified': 4, 'residential': 5, 'living_street': 6, 'service': 7,
}
NO_ACCESS = {'no', 'private', 'agricultural', 'forestry', 'delivery', 'destination_only', 'customers', 'permit', 'military'}
F_LINK, F_ROUNDABOUT, F_SERVICE_MINOR = 1, 2, 4
MAX_SEG_M = 6000.0
VERSION = 1
# 2: 敷地の中の道（名前の無い service）を外した


def hav(a, b):
    R = 6371008.8
    la1, la2 = math.radians(a[1]), math.radians(b[1])
    dla, dlo = la2 - la1, math.radians(b[0] - a[0])
    h = math.sin(dla / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dlo / 2) ** 2
    return 2 * R * math.asin(min(1.0, math.sqrt(h)))


def drivable(t):
    hw = t.get('highway')
    if hw not in CLASSES:
        return None
    if t.get('area') == 'yes' or t.get('toll') == 'yes':
        return None
    # 有料なのに toll の印が無い道がある（六甲有料道路など）。名前でも外す
    if any('有料道路' in (t.get(k) or '') for k in ('name', 'name:ja', 'official_name', 'alt_name')):
        return None
    # 敷地の中の道（駐車場・ガソリンスタンド・病院やホテルの構内・車寄せ・ドライブスルー）は道路ではないので使わない。
    # 名前の無い「service」の道はほとんどが敷地の中の道。路地（alley）と、名前のある service の道（通りとして使われている）だけ残す
    if hw == 'service':
        sv = t.get('service')
        if sv in ('parking_aisle', 'parking', 'driveway', 'drive-through', 'emergency_access', 'bus', 'yes'):
            return None
        if sv != 'alley' and not (t.get('name') or t.get('name:ja')):
            return None
    # 工事中・使われていない・地下の駐車場への道など
    if t.get('construction') or t.get('disused') == 'yes' or t.get('abandoned') == 'yes':
        return None
    if t.get('parking') or t.get('amenity') == 'parking':
        return None
    for k in ('motor_vehicle', 'motorcar', 'vehicle'):
        v = t.get(k)
        if v in NO_ACCESS or v == 'no':
            return None
        if v in ('yes', 'designated', 'permissive'):
            return hw  # 車は通れると書いてある
    if t.get('access') in NO_ACCESS:
        return None
    return hw


class Reader(osmium.SimpleHandler):
    def __init__(self, bbox, zone=None):
        super().__init__()
        self.bbox = bbox
        self.zone = zone
        self.ways = []  # (way id, [(node id, lon, lat)], class, oneway(1/-1/0), name, flags)
        self.restr = []  # (from way, via node, to way, only)
        self.rstat = {'relations': 0, 'via_way': 0, 'other': 0}

    def way(self, w):
        t = {tag.k: tag.v for tag in w.tags}
        hw = drivable(t)
        if not hw:
            return
        pts = []
        for n in w.nodes:
            if not n.location.valid():
                continue
            pts.append((n.ref, n.location.lon, n.location.lat))
        if len(pts) < 2:
            return
        if self.bbox:
            w0, s0, e0, n0 = self.bbox
            if not any(w0 <= p[1] <= e0 and s0 <= p[2] <= n0 for p in pts):
                return
        if self.zone and not any(self.zone.near(p[1], p[2]) for p in pts):
            return
        ow = t.get('oneway', '')
        if ow in ('yes', 'true', '1'):
            one = 1
        elif ow in ('-1', 'reverse'):
            one = -1
        elif ow == 'no':
            one = 0
        else:
            one = 1 if t.get('junction') in ('roundabout', 'circular') else 0
        flags = 0
        if hw.endswith('_link'):
            flags |= F_LINK
        if t.get('junction') in ('roundabout', 'circular'):
            flags |= F_ROUNDABOUT
        if hw == 'service' and t.get('service') == 'driveway':
            flags |= F_SERVICE_MINOR
        name = t.get('name:ja') or t.get('name') or ''
        self.ways.append((w.id, pts, CLASSES[hw], one, name, flags))

    def relation(self, r):
        t = {tag.k: tag.v for tag in r.tags}
        if t.get('type') != 'restriction':
            return
        self.rstat['relations'] += 1
        kind = t.get('restriction') or t.get('restriction:motorcar') or ''
        if not (kind.startswith('no_') or kind.startswith('only_')):
            return
        if t.get('except') and any(x in t['except'] for x in ('motorcar', 'taxi')):
            return
        fw = vw = tw = None
        for m in r.members:
            if m.role == 'from' and m.type == 'w':
                fw = m.ref
            elif m.role == 'to' and m.type == 'w':
                tw = m.ref
            elif m.role == 'via' and m.type == 'n':
                vw = m.ref
        if fw and tw and vw:
            self.restr.append((fw, vw, tw, kind.startswith('only_')))
        elif any(m.role == 'via' and m.type == 'w' for m in r.members):
            self.rstat['via_way'] += 1  # 道を経由する禁止（Uターン禁止など）は、まだ入れない
        else:
            self.rstat['other'] += 1


def build(src, bbox=None, zone=None):
    rd = Reader(bbox, zone)
    rd.apply_file(src, locations=True)
    # 交差点（2本以上の道が出会う点）・道の端・右左折禁止の交差点を、道路網の点にする
    use = {}
    for _, pts, *_ in rd.ways:
        for i, p in enumerate(pts):
            use[p[0]] = use.get(p[0], 0) + (2 if i in (0, len(pts) - 1) else 1)
    for _, v, _, _ in rd.restr:
        use[v] = use.get(v, 0) + 2
    vid, vpos = {}, []

    def vertex(p):
        if p[0] not in vid:
            vid[p[0]] = len(vpos)
            vpos.append((p[1], p[2]))
        return vid[p[0]]

    # 区間（交差点から交差点まで）：[始点, 終点, 途中の点, 長さ, 種類, 一方通行, 名前, 印, 元の道]
    segs = []
    for wid, pts, cls, one, name, flags in rd.ways:
        start = 0
        acc = 0.0
        for i in range(1, len(pts)):
            acc += hav(pts[i - 1][1:], pts[i][1:])
            last = i == len(pts) - 1
            if last or use.get(pts[i][0], 0) >= 2 or acc > MAX_SEG_M:
                if pts[start][0] == pts[i][0]:  # 輪になった道：途中の点で分ける
                    if i - start >= 2:
                        mid = (start + i) // 2
                        use[pts[mid][0]] = 2
                        for a, b in ((start, mid), (mid, i)):
                            segs.append([vertex(pts[a]), vertex(pts[b]), [(q[1], q[2]) for q in pts[a + 1:b]],
                                         sum(hav(pts[k - 1][1:], pts[k][1:]) for k in range(a + 1, b + 1)), cls, one, name, flags, wid])
                else:
                    segs.append([vertex(pts[start]), vertex(pts[i]), [(q[1], q[2]) for q in pts[start + 1:i]], acc, cls, one, name, flags, wid])
                start, acc = i, 0.0
    # 向きのある辺
    nV = len(vpos)
    out = [[] for _ in range(nV)]
    for g, s in enumerate(segs):
        if s[5] >= 0:
            out[s[0]].append(s[1])
        if s[5] <= 0:
            out[s[1]].append(s[0])
    keep = largest_scc(nV, out)
    remap = [-1] * nV
    order = [v for v in range(nV) if keep[v]]
    for i, v in enumerate(order):
        remap[v] = i
    segs = [s for s in segs if keep[s[0]] and keep[s[1]]]
    names, name_id = [''], {'': 0}
    for s in segs:
        if s[6] not in name_id:
            name_id[s[6]] = len(names)
            names.append(s[6])
    edges = []  # (始点, 終点, 区間, 逆向き)
    for g, s in enumerate(segs):
        a, b = remap[s[0]], remap[s[1]]
        if s[5] >= 0:
            edges.append((a, b, g, 0))
        if s[5] <= 0:
            edges.append((b, a, g, 1))
    edges.sort(key=lambda e: (e[0], e[1]))
    nV2 = len(order)
    first = [0] * (nV2 + 1)
    for e in edges:
        first[e[0] + 1] += 1
    for i in range(nV2):
        first[i + 1] += first[i]
    # 右左折禁止：元の道 → 区間 → 辺
    by_way_end = {}  # (元の道, 交差点) → 交差点に入る辺
    by_way_start = {}  # (元の道, 交差点) → 交差点から出る辺
    rev_vid = {}
    for osm_id, v in vid.items():
        if remap[v] >= 0:
            rev_vid[remap[v]] = osm_id
    for ei, (a, b, g, r) in enumerate(edges):
        wid = segs[g][8]
        by_way_end.setdefault((wid, rev_vid[b]), []).append(ei)
        by_way_start.setdefault((wid, rev_vid[a]), []).append(ei)
    restr, matched = [], 0
    ways_in = {s[8] for s in segs}
    why = {'from_way_missing': 0, 'to_way_missing': 0, 'via_not_vertex': 0, 'from_not_into_via': 0, 'to_not_from_via': 0}
    for fw, via, tw, only in rd.restr:
        if fw not in ways_in: why['from_way_missing'] += 1
        elif tw not in ways_in: why['to_way_missing'] += 1
        elif via not in vid or remap[vid[via]] < 0: why['via_not_vertex'] += 1
        elif not by_way_end.get((fw, via)): why['from_not_into_via'] += 1
        elif not by_way_start.get((tw, via)): why['to_not_from_via'] += 1
    rd.rstat['unmatched'] = why
    for fw, via, tw, only in rd.restr:
        hit = False
        for fe in by_way_end.get((fw, via), []):
            for te in by_way_start.get((tw, via), []):
                restr.append((fe, te, 1 if only else 0))
                hit = True
        matched += hit
    rd.rstat.update({'node_via': len(rd.restr), 'matched': matched})
    print('右左折禁止：', rd.rstat, file=sys.stderr)
    return {
        'vpos': [vpos[v] for v in order], 'first': first, 'edges': edges, 'segs': segs,
        'names': names, 'name_id': name_id, 'restr': restr,
        'seg_start': [vpos[s[0]] for s in segs],  # 区間の途中の点は、区間の始点からの差で書く
    }


def largest_scc(n, out):
    """強連結成分（反復版の Tarjan 法）。一番大きい成分の点だけ True"""
    index = [-1] * n
    low = [0] * n
    on = [False] * n
    comp = [-1] * n
    stack, idx, nc, sizes = [], 0, 0, []
    for root in range(n):
        if index[root] >= 0:
            continue
        work = [(root, 0)]
        index[root] = low[root] = idx
        idx += 1
        stack.append(root)
        on[root] = True
        while work:
            v, i = work[-1]
            if i < len(out[v]):
                work[-1] = (v, i + 1)
                w = out[v][i]
                if index[w] < 0:
                    index[w] = low[w] = idx
                    idx += 1
                    stack.append(w)
                    on[w] = True
                    work.append((w, 0))
                elif on[w]:
                    low[v] = min(low[v], index[w])
            else:
                work.pop()
                if work:
                    u = work[-1][0]
                    low[u] = min(low[u], low[v])
                if low[v] == index[v]:
                    size = 0
                    while True:
                        w = stack.pop()
                        on[w] = False
                        comp[w] = nc
                        size += 1
                        if w == v:
                            break
                    sizes.append(size)
                    nc += 1
    if not sizes:
        return [False] * n
    best = max(range(nc), key=lambda c: sizes[c])
    return [c == best for c in comp]


def write(G, path):
    q = lambda x: int(round(x * 1e6))
    vpos, first, edges, segs, names, restr = G['vpos'], G['first'], G['edges'], G['segs'], G['names'], G['restr']
    nV, nE, nG, nR = len(vpos), len(edges), len(segs), len(restr)
    shape_off, shape = [0], []
    for s, st in zip(segs, G['seg_start']):
        # 途中の点を、ひとつ前の点（はじめは区間の始点）からの差（100万分の1度）で
        prev = (q(st[0]), q(st[1]))
        for p in s[2]:
            cur = (q(p[0]), q(p[1]))
            shape.append((cur[0] - prev[0], cur[1] - prev[1]))
            prev = cur
        shape_off.append(len(shape))
    nS = len(shape)
    name_bytes = '\n'.join(names).encode('utf-8')
    xs = [p[0] for p in vpos] or [0]
    ys = [p[1] for p in vpos] or [0]
    parts = [b'JKRG', struct.pack('<9I', VERSION, nV, nE, nG, nS, nR, len(name_bytes), 0, 0),
             struct.pack('<4i', q(min(xs)), q(min(ys)), q(max(xs)), q(max(ys)))]
    pad = lambda b: b + b'\0' * (-len(b) % 4)
    parts.append(struct.pack(f'<{nV}i', *[q(p[0]) for p in vpos]))
    parts.append(struct.pack(f'<{nV}i', *[q(p[1]) for p in vpos]))
    parts.append(struct.pack(f'<{nV + 1}I', *first))
    parts.append(struct.pack(f'<{nE}I', *[e[1] for e in edges]))
    parts.append(struct.pack(f'<{nE}I', *[e[2] | (e[3] << 31) for e in edges]))
    parts.append(struct.pack(f'<{nG}f', *[s[3] for s in segs]))
    parts.append(struct.pack(f'<{nG}I', *[G['name_id'][s[6]] for s in segs]))
    parts.append(struct.pack(f'<{nG + 1}I', *shape_off))
    parts.append(pad(bytes([s[4] for s in segs])))
    parts.append(pad(bytes([s[7] for s in segs])))
    flat = [c for p in shape for c in p]
    parts.append(struct.pack(f'<{2 * nS}i', *flat))
    parts.append(struct.pack(f'<{nR}I', *[r[0] for r in restr]))
    parts.append(struct.pack(f'<{nR}I', *[r[1] for r in restr]))
    parts.append(pad(bytes([r[2] for r in restr])))
    parts.append(pad(name_bytes))
    with gzip.GzipFile(path, 'wb', compresslevel=9, mtime=0) as f:
        for p in parts:
            f.write(p)
    return {'vertices': nV, 'edges': nE, 'segments': nG, 'shape': nS, 'restrictions': nR, 'names': len(names)}


def main():
    src, dst = sys.argv[1], sys.argv[2]
    bbox, zone = parse_area(sys.argv[3] if len(sys.argv) > 3 else None)
    print(write(build(src, bbox, zone), dst))


if __name__ == '__main__':
    main()
