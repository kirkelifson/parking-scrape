#!/usr/bin/env python3
"""Project a saved OpenStreetMap main-campus extract into the existing replay board."""
import argparse
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET

BOARD = 910
LANDMARKS = {'arena': '157938230', 'union': '154245264', 'library': '154245274',
             'millican': '154740107', 'alumni': '159918660', 'recreation': '154739908'}


def tags(element):
    return {t.attrib['k']: t.attrib['v'] for t in element.findall('tag')}


def project(node):
    # Match the board's existing origin and equirectangular meter scale.
    return ((float(node.attrib['lon']) + 81.2006) * 97740,
            (28.6027 - float(node.attrib['lat'])) * 111180)


def simplify(points, tolerance):
    if len(points) < 3:
        return points
    a, b = points[0], points[-1]
    dx, dz = b[0] - a[0], b[1] - a[1]
    length = dx*dx + dz*dz
    def gap(p):
        t = max(0, min(1, ((p[0]-a[0])*dx + (p[1]-a[1])*dz) / length)) if length else 0
        return math.hypot(p[0]-a[0]-t*dx, p[1]-a[1]-t*dz)
    split = max(range(1, len(points)-1), key=lambda i: gap(points[i]))
    if gap(points[split]) <= tolerance:
        return [a, b]
    return simplify(points[:split+1], tolerance)[:-1] + simplify(points[split:], tolerance)


def bounds(points):
    return [min(a) for a in zip(*points)], [max(a) for a in zip(*points)]


def area(points):
    return abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(points, points[1:]+points[:1]))) / 2


def quantize(points):
    return [[round(x, 1), round(z, 1)] for x,z in points]


def clip(points):
    for i, side in ((0, -1), (0, 1), (1, -1), (1, 1)):
        out = []
        for a,b in zip(points, points[1:]+points[:1]):
            ia, ib = a[i] * side <= BOARD, b[i] * side <= BOARD
            if ia:
                out.append(a)
            if ia != ib:
                j, edge = 1-i, BOARD * side
                t = (edge - a[i]) / (b[i]-a[i])
                p = [0., 0.]
                p[i], p[j] = edge, a[j] + t*(b[j]-a[j])
                out.append(tuple(p))
        points = out
    return points


def collect(root):
    nodes = {n.attrib['id']: project(n) for n in root.findall('node')}
    ways = {w.attrib['id']: w for w in root.findall('way')}
    def points(w):
        refs = [n.attrib['ref'] for n in w.findall('nd')]
        return [nodes[r] for r in refs] if all(r in nodes for r in refs) else []

    mall = root.find("relation[@id='4118731']")
    if mall is None:
        raise ValueError('Missing Memory Mall multipolygon 4118731')
    lawns = [points(ways[m.attrib['ref']])[:-1] for m in mall.findall('member') if m.attrib['role'] == 'outer']
    details: dict = {k: [] for k in ('paths', 'water', 'parking', 'fields', 'woods', 'smallBuildings', 'plazas')}
    details['mall'] = [quantize(p) for p in sorted(lawns, key=lambda p: bounds(p)[0][1])]
    details['memorial'] = quantize([nodes['7783490103']])[0]
    details['reflecting'] = quantize(points(ways['272718812'])[:-1])
    details['landmarks'] = {}
    details['footprints'] = {}
    for key, oid in LANDMARKS.items():
        raw = points(ways[oid])
        (left, top), (right, bottom) = bounds(raw)
        details['landmarks'][key] = [round(v, 1) for v in ((left+right)/2, (top+bottom)/2, right-left, bottom-top)]
        details['footprints'][key] = quantize(simplify(raw, .65)[:-1])
    details['footprints']['stadium'] = quantize(simplify(points(ways['157938268']), .65)[:-1])
    for oid, w in ways.items():
        raw = points(w)
        if len(raw) < 2:
            continue
        (left, top), (right, bottom) = bounds(raw)
        if left > BOARD or right < -BOARD or top > BOARD or bottom < -BOARD:
            continue
        t = tags(w)
        closed = raw[0] == raw[-1]
        if t.get('highway') in ('footway', 'path', 'pedestrian', 'cycleway', 'steps') and t.get('footway') != 'crossing':
            if t.get('area') != 'yes' and sum(math.dist(a,b) for a,b in zip(raw,raw[1:])) >= 11:
                kind = 'boardwalk' if t.get('bridge') in ('yes', 'boardwalk') or t.get('surface') == 'wood' else 'walk'
                details['paths'].append([kind, quantize(simplify(raw, 1.1))])
        if not closed or len(raw) < 4:
            continue
        polygon = clip(simplify(raw, .8)[:-1])
        if len(polygon) < 3 or area(polygon) < 40:
            continue
        p = quantize(polygon)
        leisure = t.get('leisure')
        if leisure == 'swimming_pool' or (oid != '272718812' and (t.get('natural') == 'water' or t.get('landuse') == 'reservoir')):
            details['water'].append(['pool' if leisure == 'swimming_pool' else 'lake', p])
        elif t.get('natural') in ('wood','wetland') or t.get('landuse') == 'forest':
            details['woods'].append([t.get('natural','wood'), p])
        elif t.get('amenity') == 'parking' and t.get('parking') not in ('multi-storey','underground') and area(polygon) >= 230:
            details['parking'].append(p)
        elif leisure in ('pitch','track') and oid != '157938236':
            details['fields'].append([t.get('sport') or leisure, p])
        elif t.get('area') == 'yes' and t.get('highway') == 'pedestrian':
            details['plazas'].append(p)
        elif t.get('building') not in (None, 'roof', 'parking') and -BOARD < left < right < BOARD and -BOARD < top < bottom < BOARD:
            width, depth = right-left, bottom-top
            if 6 <= min(width,depth) and 65 <= width*depth <= 2000 and area(polygon) > width*depth*.4:
                height = 11 if t.get('building') in ('residential','apartments','dormitory') else 6
                try:
                    height = min(22, max(4, float(t.get('building:levels', '')) * 3.1))
                except (TypeError, ValueError):
                    pass
                details['smallBuildings'].append([round(v, 1) for v in ((left+right)/2,(top+bottom)/2,width,depth,height)])
    return details


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('osm', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('campus-detail.js'))
    args = parser.parse_args()
    detail = collect(ET.parse(args.osm).getroot())
    js = '/* Generated by import_campus_detail.py. © OpenStreetMap contributors, ODbL. */\n'
    js += 'const UCFCampusDetail = {\n' + ',\n'.join(
        '  ' + json.dumps(k) + ': ' + ('[\n    ' + ',\n    '.join(json.dumps(x,separators=(',',':')) for x in v) + '\n  ]' if isinstance(v,list) and v and isinstance(v[0],list) else json.dumps(v,separators=(',',':')))
        for k,v in detail.items()) + '\n};\n'
    js += "if (typeof module !== 'undefined') module.exports = UCFCampusDetail;\n"
    args.output.write_text(js)
    print({key: len(values) for key,values in detail.items()})


if __name__ == '__main__':
    main()
