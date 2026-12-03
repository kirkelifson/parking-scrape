#!/usr/bin/env python3
"""Export Downtown building geometry and Lake Eola from overlapping OSM extracts."""
import argparse
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET

from import_campus_detail import area, bounds, building_ring, contains, quantize, simplify, tags

# The core and south are a single west rectangle. The east wing ends sooner.
# Buildings can cross the old boundaries inside that L-shaped board.
SPECIAL = {'49841136', '947393081', '67571409', '1473263559', '584447113'}
PROFILES = {
    '400479593': {'name': 'Kia Center', 'style': 'arena', 'height': 15},
    '44034950': {'name': 'Orange County Courthouse', 'style': 'civic', 'height': 23},
    '919054605': {'style': 'glass', 'height': 6},
    '947393085': {'name': 'Dr. Phillips Academic Commons', 'style': 'academic', 'levels': 4},
    '810278888': {'style': 'academic', 'levels': 3},
    '884973386': {'name': 'UnionWest at Creative Village', 'style': 'glass', 'levels': 15},
    '47026385': {'style': 'civic', 'levels': 5},
    '78597354': {'style': 'brick', 'height': 15},
}
# Only attach parts with a verified parent. The OSM parts above each podium are
# taller roofs or towers, not additional full buildings at ground level.
PARTS = {
    '400479593': ('1093493384', '1093493385', '1093493386', '1093493387'),
    '44034950': ('1096857806', '1096857807', '1096857808', '1096857809', '1096857810', '1096857811'),
    '919054605': ('1096856866', '1096856867', '1096856868'),
    '947393085': ('1385465330', '1385465331', '1385465332'),
}


def project(node):
    return ((float(node.get('lon')) + 81.3867) * 97740,
            (28.5493 - float(node.get('lat'))) * 111180)


def fits(points):
    (x0, z0), (x1, z1) = bounds(points)
    if not (-440 <= x0 < x1 <= 1680 and -410 <= z0 < z1 <= 1710):
        return False
    if x1 <= 720 or z1 <= 970:
        return True
    for (x, z), (u, v) in zip(points, points[1:] + points[:1]):
        if x > 720 and z > 970:
            return False
        if (x > 720) != (u > 720) and z + (v-z)*(720-x)/(u-x) > 970:
            return False
    return True


def raw_points(way, nodes):
    ids = [n.attrib['ref'] for n in way.findall('nd')]
    return [nodes[r] for r in ids] if all(r in nodes for r in ids) else []


def positive(value):
    try:
        number = float(value.removesuffix(' m'))
        return number if math.isfinite(number) and number > 0 else None
    except ValueError:
        return None


def building(oid, polygon, t, holes=()):
    profile = PROFILES.get(oid[1:], {}) if oid.startswith('w') else {}
    kind = t.get('building', 'yes')
    if kind in ('no', 'roof', 'pagoda', 'construction') or len(polygon) < 3 or area(polygon) < 22 or not fits(polygon):
        return None
    levels = profile.get('levels') or positive(t.get('building:levels', ''))
    height = profile.get('height') or positive(t.get('height', ''))
    if height is None:
        fallback = {'office': 14, 'hotel': 12, 'apartments': 9, 'warehouse': 7, 'garage': 3.5,
                    'house': 5, 'detached': 5, 'parking': 12, 'stadium': 15, 'university': 12}
        height = levels * 3.5 if levels else fallback.get(kind, 8 if area(polygon) >= 420 else 5.5)
    name = profile.get('name') or t.get('name')
    style = profile.get('style') or ('glass' if height >= 38 else 'brick' if kind in ('apartments','house','detached') else None)
    return {'id': oid, 'kind': kind, 'polygon': polygon, 'height': round(height, 1),
            **({'name': name} if name else {}), **({'levels': levels} if levels else {}),
            **({'style': style} if style else {}), **({'holes': holes} if holes else {})}


def collect_city(roots):
    nodes = {n.attrib['id']: project(n) for root in roots for n in root.findall('node')}
    ways = {w.attrib['id']: w for root in roots for w in root.findall('way')}
    relations = {r.attrib['id']: r for root in roots for r in root.findall('relation')}
    buildings, grounds, water = [], [], []
    members = set()
    for oid, relation in sorted(relations.items(), key=lambda item: int(item[0])):
        t = tags(relation)
        if t.get('type') != 'multipolygon' or 'building' not in t:
            continue
        rings = [(m.get('role'), m.get('ref'), building_ring(raw_points(ways[m.get('ref')], nodes)))
                 for m in relation.findall('member') if m.get('type') == 'way' and m.get('ref') in ways]
        if not rings or any(not ring for _,_,ring in rings):
            continue
        outers = [(i,ref,ring) for i,(role,ref,ring) in enumerate(rings) if role == 'outer']
        for i, ref, ring in outers:
            holes = [hole for role,_,hole in rings if role == 'inner' and contains(ring,hole[0])]
            plan = building(f'r{oid}' if len(outers) == 1 else f'r{oid}:{i}', ring, t, holes)
            if plan:
                buildings.append(plan)
                members.add(ref)
    for oid, way in sorted(ways.items(), key=lambda item: int(item[0])):
        t = tags(way)
        if not any(k in t for k in ('building','leisure','landuse','natural')):
            continue
        ring = building_ring(raw_points(way, nodes))
        if not ring or not fits(ring):
            continue
        if 'building' in t and oid not in members and oid not in SPECIAL:
            plan = building('w'+oid, ring, t)
            if not plan:
                continue
            parts = []
            for ref in PARTS.get(oid, ()):
                if ref not in ways:
                    continue
                part = building('w'+ref, building_ring(raw_points(ways[ref],nodes)), tags(ways[ref]))
                if part and part['height'] > plan['height']:
                    parts.append(part)
            if parts:
                plan['parts'] = parts
            buildings.append(plan)
        elif oid == '67472163':
            water.append({'name': t['name'], 'polygon': ring})
        elif oid != '564831535' and (t.get('leisure') in ('park','garden','playground') or t.get('landuse') == 'grass'):
            if area(ring) >= 120:
                grounds.append(ring)
    return {'buildings': sorted(buildings,key=lambda plan:plan['id']), 'grounds': grounds, 'water': water}


def collect_lake(root):
    nodes = {n.attrib['id']: project(n) for n in root.findall('node')}
    ways = {w.attrib['id']: w for w in root.findall('way')}

    def raw(w):
        return raw_points(w, nodes)

    def outline(id):
        return quantize(simplify(raw(ways[id]), 1.1)[:-1])

    return {'lake': outline('67571410'), 'island': outline('584447112'),
            'park': outline('564831535'), 'pond': outline('827754797'),
            'pier': outline('564831526'), 'amphitheater': outline('1473263559'),
            'fountain': quantize([tuple((a+b)/2 for a,b in zip(*bounds(raw(ways['45775179']))))])[0]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('osm', type=Path, help='Lake Eola OSM extract')
    parser.add_argument('--context', type=Path, nargs='*', default=[], help='Overlapping campus and south OSM extracts')
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('downtown-detail.js'))
    args = parser.parse_args()
    lake = ET.parse(args.osm).getroot()
    detail = {**collect_lake(lake), **collect_city([lake, *(ET.parse(path).getroot() for path in args.context)])}
    def dump(value):
        return json.dumps(value, separators=(',', ':'))

    data = ',\n'.join('  '+dump(k)+': '+('[\n    '+',\n    '.join(map(dump,v))+'\n  ]'
                     if k in ('buildings','grounds','water') else dump(v)) for k,v in detail.items())
    args.output.write_text('/* Generated from OpenStreetMap; © OpenStreetMap contributors, ODbL. */\nconst UCFDowntownDetail = {\n'+data+'\n};\n'
                           "if (typeof module !== 'undefined') module.exports = UCFDowntownDetail;\n")
    print({k:len(v) for k,v in detail.items()})


if __name__ == '__main__':
    main()
