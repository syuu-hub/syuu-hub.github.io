#!/usr/bin/env python3
"""巡回ナビ：タクシー乗り場・バス停の位置を OpenStreetMap から取り出す（地図にアイコンで出す）

使い方：python3 tools/build_stops.py 入力(.osm.pbf/.osm または Overpass の JSON) 出力.json [西,南,東,北]

出力：{ bbox, taxi: [[経度, 緯度, 名前, 印, 営業時間]], bus: [[経度, 緯度, 名前]] }
  印：1 = 夜間の乗り場（名前・説明に「夜間・深夜」、または営業時間が夜だけ）
タクシー乗り場（amenity=taxi）は点・線・面、バス停は highway=bus_stop か、バスの乗り場（public_transport=platform かつ bus=yes）
"""
import json
import re
import sys

NIGHT_WORDS = re.compile(r'夜間|深夜|ナイト|night', re.I)

from zone import parse as parse_area


def is_night(t):
    """夜間の乗り場か：名前・説明に「夜間」など、または営業時間が夕方以降に始まる・日をまたぐ"""
    for k in ('name', 'name:ja', 'description', 'note', 'opening_hours'):
        if NIGHT_WORDS.search(t.get(k, '')):
            return True
    oh = t.get('opening_hours', '')
    for a, b in re.findall(r'(\d{1,2}):\d{2}\s*-\s*(\d{1,2}):\d{2}', oh):
        a, b = int(a), int(b)
        if a >= 18 or (b < a and b <= 8):  # 夕方以降に始まる、または日をまたいで朝に終わる
            return True
    return False


def kind(t):
    if t.get('amenity') == 'taxi':
        return 'taxi'
    if t.get('highway') == 'bus_stop':
        return 'bus'
    if t.get('public_transport') == 'platform' and t.get('bus') == 'yes':
        return 'bus'
    return None


def name_of(t):
    return t.get('name:ja') or t.get('name') or ''


def from_osm(path):
    import osmium
    out = []
    for o in osmium.FileProcessor(path).with_locations():
        t = dict(o.tags)
        k = kind(t) if t else None
        if not k:
            continue
        if o.is_node():
            if o.location.valid():
                out.append((k, o.location.lon, o.location.lat, t))
        elif o.is_way():
            xs = [(n.location.lon, n.location.lat) for n in o.nodes if n.location.valid()]
            if xs:
                out.append((k, sum(x for x, _ in xs) / len(xs), sum(y for _, y in xs) / len(xs), t))
    return out


def from_json(path):
    with open(path, encoding='utf-8') as f:
        j = json.load(f)
    out = []
    for el in j.get('elements', []):
        t = el.get('tags') or {}
        k = kind(t)
        lat = el.get('lat', (el.get('center') or {}).get('lat'))
        lon = el.get('lon', (el.get('center') or {}).get('lon'))
        if k and lat is not None:
            out.append((k, lon, lat, t))
    return out


def main():
    src, dst = sys.argv[1], sys.argv[2]
    bbox, zone = parse_area(sys.argv[3] if len(sys.argv) > 3 else None)
    items = from_json(src) if src.endswith('.json') else from_osm(src)
    if bbox:
        w, s, e, n = bbox
        items = [x for x in items if w <= x[1] <= e and s <= x[2] <= n]
    if zone:  # 営業区域の中だけ
        items = [x for x in items if zone.contains(x[1], x[2])]
    taxi, bus, seen = [], [], set()
    for k, lon, lat, t in items:
        p = (round(lon, 5), round(lat, 5))
        if (k, p) in seen:  # 同じ所の重なり（点と面の両方で書かれている等）
            continue
        seen.add((k, p))
        if k == 'taxi':
            taxi.append([p[0], p[1], name_of(t), 1 if is_night(t) else 0, t.get('opening_hours', '')])
        else:
            bus.append([p[0], p[1], name_of(t)])
    taxi.sort()
    bus.sort()
    if len(taxi) < 5 or len(bus) < 50:
        sys.exit(f'乗り場・バス停が少なすぎます（タクシー乗り場 {len(taxi)}・バス停 {len(bus)}）。地図データを確かめてください')
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump({'bbox': bbox, 'taxi': taxi, 'bus': bus}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'タクシー乗り場 {len(taxi)}（夜間 {sum(x[3] for x in taxi)}）・バス停 {len(bus)}', file=sys.stderr)


if __name__ == '__main__':
    main()
