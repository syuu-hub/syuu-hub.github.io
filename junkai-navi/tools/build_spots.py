#!/usr/bin/env python3
"""巡回ナビ：需要スポット（駅・ホテル・病院・繁華街・商業施設・観光地）を OpenStreetMap から取り出す

使い方：python3 tools/build_spots.py 入力(.osm.pbf/.osm または Overpass の JSON) 出力.json [西,南,東,北]

公開の Overpass サーバーは混雑・故障で止まることがあるので、GitHub Actions で週1回作って
サイトに置き、アプリはまずそれを使う（範囲の外だけ Overpass に問い合わせる）。
出力は Overpass の JSON と同じ形（elements: type・id・lat・lon・tags）なので、アプリの読み方は1つで済む。
"""
import json
import re
import sys

KEEP = ('railway', 'tourism', 'amenity', 'shop', 'name', 'name:ja')

from zone import parse as parse_area


def wanted(t):
    """アプリ（js/sources.js の SPOT_LINES）と同じ条件"""
    if t.get('railway') == 'station':
        return True
    if t.get('railway') == 'halt' and t.get('name'):
        return True
    if t.get('tourism') == 'hotel' or t.get('amenity') == 'hospital':
        return True
    if re.fullmatch(r'bar|pub|nightclub|karaoke_box', t.get('amenity', '')):
        return True
    if re.fullmatch(r'mall|department_store', t.get('shop', '')):
        return True
    if re.fullmatch(r'attraction|museum|zoo|aquarium|theme_park', t.get('tourism', '')) and t.get('name'):
        return True
    return False


def elem(typ, oid, lon, lat, tags):
    return {'type': typ, 'id': oid, 'lat': round(lat, 6), 'lon': round(lon, 6),
            'tags': {k: tags[k] for k in KEEP if k in tags}}


def from_osm(path):
    import osmium
    out = []
    # 点はそのまま、線・面（建物など）は点の平均を中心にする
    for o in osmium.FileProcessor(path).with_locations():
        t = dict(o.tags)
        if not t or not wanted(t):
            continue
        if o.is_node():
            if o.location.valid():
                out.append(elem('node', o.id, o.location.lon, o.location.lat, t))
        elif o.is_way():
            xs = [(n.location.lon, n.location.lat) for n in o.nodes if n.location.valid()]
            if xs:
                out.append(elem('way', o.id, sum(x for x, _ in xs) / len(xs), sum(y for _, y in xs) / len(xs), t))
    return out


def from_json(path):
    with open(path, encoding='utf-8') as f:
        j = json.load(f)
    out = []
    for el in j.get('elements', []):
        t = el.get('tags') or {}
        lat = el.get('lat', (el.get('center') or {}).get('lat'))
        lon = el.get('lon', (el.get('center') or {}).get('lon'))
        if lat is None or not wanted(t):
            continue
        out.append(elem(el['type'], el['id'], lon, lat, t))
    return out


def main():
    src, dst = sys.argv[1], sys.argv[2]
    bbox, zone = parse_area(sys.argv[3] if len(sys.argv) > 3 else None)
    els = from_json(src) if src.endswith('.json') else from_osm(src)
    if bbox:
        w, s, e, n = bbox
        els = [x for x in els if w <= x['lon'] <= e and s <= x['lat'] <= n]
    if zone:  # 営業区域の中だけ
        els = [x for x in els if zone.contains(x['lon'], x['lat'])]
    els.sort(key=lambda x: (x['type'], x['id']))
    if len(els) < 50:
        sys.exit(f'需要スポットが少なすぎます（{len(els)}件）。地図データを確かめてください')
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump({'bbox': bbox, 'elements': els}, f, ensure_ascii=False, separators=(',', ':'))
    cats = {}
    for x in els:
        t = x['tags']
        k = t.get('railway') or t.get('tourism') or t.get('amenity') or t.get('shop')
        cats[k] = cats.get(k, 0) + 1
    print(f'需要スポット {len(els)}件 ' + '・'.join(f'{k} {v}' for k, v in sorted(cats.items(), key=lambda kv: -kv[1])), file=sys.stderr)


if __name__ == '__main__':
    main()
