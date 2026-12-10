"""営業区域（神戸市域交通圏・A地域）の形：data/kobe-area.json（tools/make_area.py で作る）

build_graph.py・build_spots.py・build_stops.py の3つ目の引数に、範囲 西,南,東,北 の代わりに
このファイルの場所を渡すと、区域の形で絞る（道路網は区域から BUFFER_M の外まで残す。境い目の近くの道を通れるように）
"""
import json
import math

BUFFER_M = 1500
CELL = 0.0025  # 道路網を残す範囲を調べる升目（度。約250m）


def _inside(rings, x, y):
    # 偶奇の規則（穴は外の輪と同じように数えれば抜ける）
    c = False
    for ring in rings:
        n = len(ring)
        j = n - 1
        for i in range(n):
            xi, yi = ring[i]
            xj, yj = ring[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                c = not c
            j = i
    return c


class Zone:
    def __init__(self, path, buffer_m=BUFFER_M):
        with open(path, encoding='utf-8') as f:
            j = json.load(f)
        self.name = j.get('name', '')
        self.polys = j['polygons']
        w, s, e, n = j['bbox']
        self.area_bbox = [w, s, e, n]
        dlat = buffer_m / 111320
        dlng = buffer_m / (111320 * math.cos(math.radians((s + n) / 2)))
        self.bbox = [w - dlng, s - dlat, e + dlng, n + dlat]  # 道路網の範囲（区域＋まわり）
        # 升目ごとに区域の中か調べ、BUFFER_M だけ広げる
        self.w0, self.s0 = self.bbox[0], self.bbox[1]
        self.nx = int((self.bbox[2] - self.w0) / CELL) + 1
        self.ny = int((self.bbox[3] - self.s0) / CELL) + 1
        inside = set()
        for iy in range(self.ny):
            y = self.s0 + (iy + 0.5) * CELL
            if not (s <= y <= n):
                continue
            for ix in range(self.nx):
                x = self.w0 + (ix + 0.5) * CELL
                if w <= x <= e and self.contains(x, y):
                    inside.add((ix, iy))
        # 区域の線（頂点）がかかる升目も入れる（細い所を取りこぼさない）
        for poly in self.polys:
            for ring in poly:
                for x, y in ring:
                    inside.add(self._cell(x, y))
        kx = int(math.ceil(dlng / CELL)) + 1
        ky = int(math.ceil(dlat / CELL)) + 1
        near = set()
        for ix, iy in inside:
            for dx in range(-kx, kx + 1):
                for dy in range(-ky, ky + 1):
                    near.add((ix + dx, iy + dy))
        self.near_cells = near

    def _cell(self, x, y):
        return (int((x - self.w0) / CELL), int((y - self.s0) / CELL))

    def contains(self, x, y):
        w, s, e, n = self.area_bbox
        if not (w <= x <= e and s <= y <= n):
            return False
        return any(_inside(poly, x, y) for poly in self.polys)

    def near(self, x, y):
        return self._cell(x, y) in self.near_cells


def parse(arg):
    """3つ目の引数：'西,南,東,北' なら (範囲, None)、ファイルの場所なら (区域のまわりの範囲, Zone)"""
    if not arg:
        return None, None
    if arg.endswith('.json'):
        z = Zone(arg)
        return [round(v, 5) for v in z.bbox], z
    return [float(x) for x in arg.split(',')], None
