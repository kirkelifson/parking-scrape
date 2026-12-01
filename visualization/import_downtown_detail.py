#!/usr/bin/env python3
"""Export the Downtown east wing from an OpenStreetMap XML extract."""
import argparse
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET

from import_campus_detail import area, bounds, quantize, simplify, tags

# Keep clear of the original Downtown campus and the separately drawn I-4/SR 408 extension.
CELLS = [(440, -410, 720, 410), (720, -410, 1680, 970)]
ROAD_WIDTH = {'primary': 11, 'secondary': 9.5, 'tertiary': 8, 'residential': 6.7,
              'unclassified': 6.7, 'living_street': 5.2, 'service': 4.2, 'pedestrian': 3.7}


def project(node):
    return ((float(node.get('lon')) + 81.3867) * 97740,
            (28.5493 - float(node.get('lat'))) * 111180)


def road_segments(points, cell):
    for a, b in zip(points, points[1:]):
        lo, hi = 0., 1.
        for i in (0, 1):
            d = b[i] - a[i]
            if abs(d) < 1e-8:
                if not cell[i] <= a[i] <= cell[i+2]:
                    lo = 2.
                continue
            p, q = sorted(((cell[i]-a[i])/d, (cell[i+2]-a[i])/d))
            lo, hi = max(lo, p), min(hi, q)
        if hi > lo:
            a1, b1 = (tuple(a[i]+(b[i]-a[i])*t for i in (0, 1)) for t in (lo, hi))
            if math.dist(a1, b1) >= 2:
                yield quantize([a1, b1])


def fits(points):
    (x0, z0), (x1, z1) = bounds(points)
    return any(l <= x0 < x1 <= r and t <= z0 < z1 <= b for l,t,r,b in CELLS)


def collect(root):
    nodes = {n.attrib['id']: project(n) for n in root.findall('node')}
    ways = {w.attrib['id']: w for w in root.findall('way')}

    def raw(w):
        ids = [n.attrib['ref'] for n in w.findall('nd')]
        return [nodes[r] for r in ids] if all(r in nodes for r in ids) else []

    def outline(id):
        return quantize(simplify(raw(ways[id]), 1.1)[:-1])

    result = {'lake': outline('67571410'), 'island': outline('584447112'),
              'park': outline('564831535'), 'pond': outline('827754797'),
              'pier': outline('564831526'), 'amphitheater': outline('1473263559'),
              'fountain': quantize([tuple((a+b)/2 for a,b in zip(*bounds(raw(ways['45775179']))))])[0],
              'roads': [], 'buildings': [], 'grounds': []}
    for id, way in ways.items():
        points = raw(way)
        if len(points) < 2:
            continue
        t = tags(way)
        high = t.get('highway')
        if high in ROAD_WIDTH and t.get('area') != 'yes':
            if high == 'service' and t.get('service') in ('driveway','parking_aisle'):
                continue
            for cell in CELLS:
                for a,b in road_segments(simplify(points, 1.5), cell):
                    result['roads'].append([a,b,ROAD_WIDTH[high]])
        if len(points) < 4 or points[0] != points[-1]:
            continue
        polygon = simplify(points, 1.1)[:-1]
        if len(polygon) < 3 or not fits(polygon) or area(polygon) < 65:
            continue
        building = t.get('building') not in (None, 'roof', 'pagoda') and id != '67571409'
        if building or (t.get('building:part') and t.get('height')):
            try:
                height = float(t.get('height') or float(t.get('building:levels', 3))*3.45)
            except ValueError:
                height = 10.5
            result['buildings'].append([quantize(polygon), round(max(4,min(height,147)),1), t.get('building') == 'parking'])
        elif t.get('leisure') in ('park','garden','playground') or (t.get('landuse') == 'grass'):
            result['grounds'].append(quantize(polygon))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('osm', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('downtown-detail.js'))
    args = parser.parse_args()
    detail = collect(ET.parse(args.osm).getroot())
    def dump(value):
        return json.dumps(value, separators=(',', ':'))

    data = ',\n'.join('  '+dump(k)+': '+('[\n    '+',\n    '.join(map(dump,v))+'\n  ]'
                     if k in ('roads','buildings','grounds') else dump(v)) for k,v in detail.items())
    args.output.write_text('/* Generated from OpenStreetMap; © OpenStreetMap contributors, ODbL. */\nconst UCFDowntownDetail = {\n'+data+'\n};\n'
                           "if (typeof module !== 'undefined') module.exports = UCFDowntownDetail;\n")
    print({k:len(v) for k,v in detail.items()})


if __name__ == '__main__':
    main()
