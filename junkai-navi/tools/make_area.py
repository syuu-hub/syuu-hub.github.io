#!/usr/bin/env python3
"""巡回ナビ：営業区域（神戸市域交通圏・A地域）と、拠点エリアに選べる市区町の形を作る → data/kobe-area.json

  pip install shapely
  python3 tools/make_area.py 作業用フォルダ data/kobe-area.json

・境界は OpenStreetMap（Nominatim で取る。作業用フォルダに保存し、あれば使う。1秒に1回まで）
・営業区域：神戸市・尼崎市・西宮市・芦屋市・伊丹市・宝塚市・川西市・明石市（魚住町瀬戸川以東）・川辺郡（猪名川町）・大阪国際空港
  明石市は瀬戸川（OpenStreetMap の川の線を南北にまっすぐ延ばした線）より西を除く（境い目の近くはおおよそ）
・境界はめったに変わらないので、作った物をリポジトリに入れておく（GitHub Actions では作らない）
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

from shapely.geometry import Polygon, shape
from shapely.ops import unary_union

UA = 'junkai-navi-build'
CITIES = ['神戸市', '尼崎市', '西宮市', '芦屋市', '伊丹市', '宝塚市', '川西市', '明石市', '猪名川町']
WARDS = ['東灘区', '灘区', '中央区', '兵庫区', '北区', '長田区', '須磨区', '垂水区', '西区']
IDS = {'西宮市': 'R900312', '大阪国際空港': 'R18159861', '瀬戸川': 'R19000751'}  # 名前で探すと別の所が出る物


def get(cache, key, url):
    p = os.path.join(cache, key + '.json')
    if not os.path.exists(p):
        for i in range(5):
            time.sleep(2 + 10 * i)
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60) as r:
                    body = r.read()
                json.loads(body)
                break
            except Exception as e:  # 混雑（429・629）の時は待って試し直す
                print('retry', key, e, file=sys.stderr)
        with open(p, 'wb') as f:
            f.write(body)
    with open(p, encoding='utf-8') as f:
        return json.load(f)[0]['geojson']


def search(cache, key, q):
    if key in IDS:
        return get(cache, key, 'https://nominatim.openstreetmap.org/lookup?' + urllib.parse.urlencode({'osm_ids': IDS[key], 'format': 'json', 'polygon_geojson': 1, 'polygon_threshold': 0.0002}))
    return get(cache, key, 'https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode({'q': q, 'format': 'json', 'polygon_geojson': 1, 'polygon_threshold': 0.0004, 'limit': 1}))


def rings(g):
    out = []
    for p in getattr(g, 'geoms', [g]):
        if p.area < 1e-6:
            continue
        out.append([[[round(x, 5), round(y, 5)] for x, y in p.exterior.coords]] + [[[round(x, 5), round(y, 5)] for x, y in r.coords] for r in p.interiors])
    return out


def main():
    cache, dst = sys.argv[1], sys.argv[2]
    os.makedirs(cache, exist_ok=True)
    g = {c: shape(search(cache, c, f'{c}, 兵庫県')).buffer(0) for c in CITIES}
    river = shape(search(cache, '瀬戸川', ''))
    cs = list(river.coords)
    if cs[0][1] > cs[-1][1]:
        cs = cs[::-1]
    west = Polygon([(cs[0][0], 34.5)] + cs + [(cs[-1][0], 35.0), (134.7, 35.0), (134.7, 34.5)]).buffer(0)
    g['明石市'] = g['明石市'].difference(west)
    air = shape(search(cache, '大阪国際空港', '')).buffer(0)
    zone = unary_union(list(g.values()) + [air]).buffer(0.0003).buffer(-0.0003).simplify(0.0004)
    clean = lambda x: x.intersection(zone).buffer(0).simplify(0.0005)
    areas = [{'name': '神戸市', 'polygons': rings(clean(g['神戸市']))}]
    for w in WARDS:
        areas.append({'name': '神戸市' + w, 'polygons': rings(clean(shape(search(cache, 'w_' + w, f'{w}, 神戸市, 兵庫県')).buffer(0)))})
    for c in CITIES[1:]:
        areas.append({'name': '明石市（瀬戸川以東）' if c == '明石市' else '猪名川町（川辺郡）' if c == '猪名川町' else c, 'polygons': rings(clean(g[c]))})
    out = {
        'name': '神戸市域交通圏（A地域）',
        'note': '神戸市・尼崎市・西宮市・芦屋市・伊丹市・宝塚市・川西市・明石市（魚住町瀬戸川以東）・川辺郡（猪名川町）・大阪国際空港。境界は OpenStreetMap（Nominatim）。瀬戸川の近くはおおよそ',
        'bbox': [round(v, 4) for v in zone.bounds],
        'polygons': rings(zone),
        'areas': areas,
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f"区域 {len(out['polygons'])} 個・頂点 {sum(len(r) for p in out['polygons'] for r in p)}・拠点エリア {len(areas)}・{os.path.getsize(dst) // 1024}KB", file=sys.stderr)


if __name__ == '__main__':
    main()
