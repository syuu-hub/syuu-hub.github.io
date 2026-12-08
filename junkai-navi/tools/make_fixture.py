#!/usr/bin/env python3
"""テスト用の小さな道路網（OSM XML）：神戸の中央区あたりに、約100m間隔の格子
  北通（y0）・中通（y1、東向きの一方通行）・南通（y2）、一丁目筋〜四丁目筋（x0〜x3）
  高速道路（入れない）・有料道路（入れない）・離れた私道（入れない）・孤立した道（つながりが無いので入れない）
  右左折禁止：三丁目筋を南へ来て、中通との交差点で中通（東）へは曲がれない（左折禁止）
"""
import sys
X = [135.1900, 135.1911, 135.1922, 135.1933]
Y = [34.6920, 34.6911, 34.6902]
nodes, ways, rels = {}, [], []
def node(i, lon, lat): nodes[i] = (lon, lat); return i
for j, y in enumerate(Y):
    for i, x in enumerate(X):
        node(100 + 10 * j + i, x, y)
# 中通の途中に曲がり点（形の点）
node(500, 135.19055, 34.69112)
def way(wid, refs, **tags): ways.append((wid, refs, tags))
way(1, [100, 101, 102, 103], highway='secondary', name='北通')
way(2, [110, 500, 111, 112, 113], highway='secondary', name='中通', oneway='yes')
way(3, [120, 121, 122, 123], highway='tertiary', name='南通')
for i in range(4):
    if i == 2:  # 右左折禁止の「来る道」は交差点で分ける（OSM の決まり）
        way(12, [102, 112], highway='residential', name='三丁目筋')
        way(14, [112, 122], highway='residential', name='三丁目筋')
    else:
        way(10 + i, [100 + i, 110 + i, 120 + i], highway='residential', name=f'{"一二三四"[i]}丁目筋')
node(900, 135.1900, 34.6906); node(901, 135.1933, 34.6906)
way(20, [900, 901], highway='motorway', name='阪神高速')
node(910, 135.1900, 34.6898); node(911, 135.1933, 34.6898)
way(21, [910, 911], highway='primary', name='有料道路', toll='yes')
node(940, 135.1900, 34.6894); way(24, [120, 940], highway='primary', name='六甲有料道路')  # toll の印が無い有料道路
node(920, 135.1940, 34.6920); way(22, [103, 920], highway='service', access='private')
# 駐車場の中を斜めに抜ける道（名前の無い service）：道路ではないので使わない。名前のある路地は使う
node(950, 135.19165, 34.69155); way(25, [101, 950, 112], highway='service')
way(26, [111, 121], highway='service', service='alley', name='小路')
node(930, 135.2000, 34.6800); node(931, 135.2010, 34.6800); way(23, [930, 931], highway='residential', name='離れ小道')
rels.append((1, [('way', 12, 'from'), ('node', 112, 'via'), ('way', 2, 'to')], {'type': 'restriction', 'restriction': 'no_left_turn'}))
out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="fixture">']
for i, (lon, lat) in nodes.items(): out.append(f'<node id="{i}" version="1" lat="{lat}" lon="{lon}"/>')
for wid, refs, tags in ways:
    out.append(f'<way id="{wid}" version="1">' + ''.join(f'<nd ref="{r}"/>' for r in refs) + ''.join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items()) + '</way>')
for rid, mem, tags in rels:
    out.append(f'<relation id="{rid}" version="1">' + ''.join(f'<member type="{t}" ref="{r}" role="{ro}"/>' for t, r, ro in mem) + ''.join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items()) + '</relation>')
out.append('</osm>')
open(sys.argv[1], 'w').write('\n'.join(out))
