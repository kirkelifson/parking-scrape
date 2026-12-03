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
# These have dedicated replay geometry (garages, stadium, and the reflecting pond).
SPECIAL_WAYS = {*LANDMARKS.values(), '157938268', '157938262', '272718812',
                '154740094', '154739900', '827224008', '154245218', '154245317', '154739922', '271290852'}
# Grassed portions of the stadium grounds, excluding paved plazas and pitches.
TAILGATE_LAWNS = ('1467842804', '1467842812', '1467842863', '1467842865')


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


def building_ring(raw):
    if len(raw) < 4 or raw[0] != raw[-1]:
        return []
    points = quantize(simplify(raw, .35)[:-1])
    return [p for i, p in enumerate(points) if p != points[i-1]]


def contains(ring, point):
    x, z = point
    return sum((a[1] > z) != (b[1] > z) and x < a[0]+(b[0]-a[0])*(z-a[1])/(b[1]-a[1])
               for a,b in zip(ring, ring[1:]+ring[:1])) % 2


def building(oid, raw, t, holes=()):
    if t.get('building') in (None, 'no', 'roof', 'terrace'):
        return None
    polygon = building_ring(raw)
    if len(polygon) < 3 or area(polygon) < 65:
        return None
    (left, top), (right, bottom) = bounds(raw)
    if not (-BOARD <= left < right <= BOARD and -BOARD <= top < bottom <= BOARD):
        return None

    def positive(value):
        try:
            v = float(value)
            return v if math.isfinite(v) and v > 0 else None
        except ValueError:
            return None

    levels = positive(t.get('building:levels', ''))
    height = positive(t.get('height', '').removesuffix(' m'))
    if height is None and levels is not None:
        height = levels * 3.1
    return {'id': oid, 'kind': t['building'], **({'name': t['name']} if 'name' in t else {}),
            **({'levels': levels} if levels else {}),
            **({'height': round(height, 1)} if height else {}),
            'bounds': [round(v, 2) for v in ((left+right)/2, (top+bottom)/2, right-left, bottom-top)],
            'polygon': polygon, **({'holes': holes} if holes else {})}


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
    details: dict = {k: [] for k in ('paths', 'water', 'parking', 'fields', 'woods', 'plazas', 'buildings')}
    details['mall'] = [quantize(p) for p in sorted(lawns, key=lambda p: bounds(p)[0][1])]
    details['memorial'] = quantize([nodes['7783490103']])[0]
    details['reflecting'] = quantize(points(ways['272718812'])[:-1])
    details['tailgateLawns'] = [quantize(clip(simplify(points(ways[oid]), .8)[:-1]))
                                for oid in TAILGATE_LAWNS if oid in ways]
    details['landmarks'] = {}
    details['footprints'] = {}
    for key, oid in LANDMARKS.items():
        raw = points(ways[oid])
        (left, top), (right, bottom) = bounds(raw)
        details['landmarks'][key] = [round(v, 1) for v in ((left+right)/2, (top+bottom)/2, right-left, bottom-top)]
        details['footprints'][key] = quantize(simplify(raw, .65)[:-1])
    details['footprints']['stadium'] = quantize(simplify(points(ways['157938268']), .65)[:-1])
    members = set()
    for relation in root.findall('relation'):
        t = tags(relation)
        if t.get('type') != 'multipolygon' or 'building' not in t:
            continue
        outers, inners = [], []
        for member in relation.findall('member'):
            oid = member.attrib['ref']
            role = member.attrib['role']
            if member.attrib.get('type') != 'way' or role not in ('inner', 'outer'):
                continue
            raw = points(ways[oid]) if oid in ways else []
            (outers if role == 'outer' else inners).append((oid, raw))
        # For this extract all building members are full closed ways. Don't turn an
        # incomplete relation into a solid building if the extract lacks a courtyard.
        if not outers or any(not building_ring(raw) for _, raw in [*outers, *inners]):
            continue
        members.update(oid for oid, _ in [*outers, *inners])
        for oid, raw in outers:
            if oid in SPECIAL_WAYS:
                continue
            rid = 'r' + relation.attrib['id'] + (f':w{oid}' if len(outers) > 1 else '')
            holes = [building_ring(inner) for _, inner in inners if contains(raw, inner[0])]
            feature = building(rid, raw, t, holes)
            if feature:
                details['buildings'].append(feature)
    for oid, w in ways.items():
        raw = points(w)
        if len(raw) < 2:
            continue
        (left, top), (right, bottom) = bounds(raw)
        if left > BOARD or right < -BOARD or top > BOARD or bottom < -BOARD:
            continue
        t = tags(w)
        if oid not in SPECIAL_WAYS and oid not in members:
            feature = building('w' + oid, raw, t)
            if feature:
                details['buildings'].append(feature)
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

    return details


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('osm', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('campus-detail.js'))
    args = parser.parse_args()
    detail = collect(ET.parse(args.osm).getroot())
    js = '/* Generated by import_campus_detail.py. © OpenStreetMap contributors, ODbL. */\n'
    js += 'const UCFCampusDetail = {\n' + ',\n'.join(
        '  ' + json.dumps(k) + ': ' + ('[\n    ' + ',\n    '.join(json.dumps(x,separators=(',',':')) for x in v) + '\n  ]' if isinstance(v,list) and v and isinstance(v[0],(list,dict)) else json.dumps(v,separators=(',',':')))
        for k,v in detail.items()) + '\n};\n'
    js += "if (typeof module !== 'undefined') module.exports = UCFCampusDetail;\n"
    args.output.write_text(js)
    print({key: len(values) for key,values in detail.items()})


if __name__ == '__main__':
    main()
