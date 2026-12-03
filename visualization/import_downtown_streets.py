#!/usr/bin/env python3
"""Compile Orlando surface streets from overlapping OpenStreetMap XML extracts."""
import argparse
import hashlib
import json
from pathlib import Path
from xml.etree import ElementTree as ET

# x east, z south, both in meters. Only the original board feeds garage routing.
CELLS = {
    'core': (-440, -410, 440, 410),
    'south': (-440, 410, 720, 1710),
    'eastConnector': (440, -410, 720, 410),
    'east': (720, -410, 1680, 970),
}
LANE_WIDTH = {
    'primary': 3.5, 'secondary': 3.4, 'tertiary': 3.3,
    'residential': 3.1, 'unclassified': 3.1, 'living_street': 3.0, 'service': 3.0,
}


def tags(element):
    return {t.attrib['k']: t.attrib['v'] for t in element.findall('tag')}


def project(node):
    return ((float(node.attrib['lon']) + 81.3867) * 97740,
            (28.5493 - float(node.attrib['lat'])) * 111180)


def candidate_key(element):
    # Resolve same-version ties independently of input-file order.
    return (int(element.get('version', 0)), ET.tostring(element, encoding='utf-8').strip())


def collect(roots):
    nodes, variants, relations = {}, {}, {}
    for root in roots:
        for node in root.findall('node'):
            id = node.attrib['id']
            if id not in nodes or candidate_key(node) > candidate_key(nodes[id]):
                nodes[id] = node
        for way in root.findall('way'):
            id = way.attrib['id']
            refs = tuple(n.attrib['ref'] for n in way.findall('nd'))
            options = variants.setdefault(id, {})
            if refs not in options or candidate_key(way) > candidate_key(options[refs]):
                options[refs] = way
        for relation in root.findall('relation'):
            id = relation.attrib['id']
            if tags(relation).get('type') == 'restriction' and (
                id not in relations or candidate_key(relation) > candidate_key(relations[id])
            ):
                relations[id] = relation
    points = {id: project(node) for id, node in nodes.items()}
    asset = {
        zone: {'size': [r - l, b - t], 'center': [(l + r) // 2, (t + b) // 2], 'roads': [], 'roadMeta': []}
        for zone, (l, t, r, b) in CELLS.items()
    }
    for id, options in sorted(variants.items(), key=lambda item: int(item[0])):
        # Larger XML extracts can supply missing nodes for a fully listed way. Do
        # not splice partial sequences together or invent a segment over a gap.
        complete = [(refs, way) for refs, way in options.items() if len(refs) >= 2 and all(n in points for n in refs)]
        if not complete:
            continue
        refs, way = max(complete, key=lambda pair: (len(pair[0]), candidate_key(pair[1])))
        meta = road_metadata(id, tags(way))
        if meta is None:
            continue
        for zone, cell in CELLS.items():
            for line, ids in clipped_runs(id, refs, points, cell):
                asset[zone]['roads'].append(line)
                asset[zone]['roadMeta'].append({**meta, 'nodeIds': ids})
    add_turn_restrictions(asset['core']['roadMeta'], relations)
    return asset


def positive_int(value, default):
    return int(value) if value and value.isdecimal() and int(value) > 0 else default


def road_metadata(id, t):
    highway = t.get('highway', '')
    kind = highway.removesuffix('_link')
    if kind not in LANE_WIDTH or t.get('area') == 'yes' or t.get('construction') or any(
        t.get(key) not in (None, 'no', '0') for key in ('bridge', 'tunnel', 'layer')
    ):
        return None
    access = next((t[k] for k in ('motorcar', 'motor_vehicle', 'vehicle', 'access') if k in t), None)
    if (access not in (None, 'yes', 'permissive', 'designated', 'destination') or
            t.get('service', '').lower() not in ('', 'alley') or t.get('indoor') == 'yes' or t.get('level') not in (None, '0')):
        return None
    direction = next((t[k] for k in ('oneway:motorcar', 'oneway:motor_vehicle', 'oneway:vehicle', 'oneway') if k in t), None)
    if direction is None and t.get('junction') in ('roundabout', 'circular'):
        direction = 'yes'
    oneway = -1 if direction == '-1' else int(direction in ('yes', '1', 'true'))
    forward = positive_int(t.get('lanes:forward'), None)
    backward = positive_int(t.get('lanes:backward'), None)
    lanes = positive_int(t.get('lanes'), (forward or 1) + (backward or 1) if not oneway and kind != 'service' else 1)
    width = parse_width(t.get('width')) or (4.2 if kind == 'service' and lanes == 1 else LANE_WIDTH[kind] * lanes)
    meta = {'osm': id, 'highway': highway, 'lanes': lanes, 'width': round(width, 2), 'oneway': oneway}
    if 'name' in t:
        meta['name'] = t['name']
    if kind == 'service' and lanes == 1 and not oneway:
        meta['access'] = True  # Shared, unstriped alley; not a simulated garage approach.
    if forward is not None:
        meta['forwardLanes'] = forward
    if backward is not None:
        meta['backwardLanes'] = backward
    if access == 'destination':
        meta['restricted'] = True  # Display, but do not use as a through route.
    return meta


def parse_width(value):
    if not value:
        return None
    value = value.strip()
    scale = 1.0
    if value.endswith(('ft', "'")):
        value = value.removesuffix('ft').removesuffix("'")
        scale = .3048
    try:
        meters = float(value.removesuffix('m')) * scale
    except ValueError:
        return None
    return meters if 0 < meters < float('inf') else None


def clipped_runs(way, refs, points, cell):
    """Preserve every original in-cell vertex; synthetic cuts are not junctions."""
    line, ids = [], []
    for index, (a, b) in enumerate(zip(refs, refs[1:])):
        p, q = points[a], points[b]
        lo, hi = 0.0, 1.0
        for i in (0, 1):
            delta = q[i] - p[i]
            if not delta:
                if not cell[i] <= p[i] <= cell[i + 2]:
                    hi = -1
                continue
            lower, upper = sorted(((cell[i] - p[i]) / delta, (cell[i + 2] - p[i]) / delta))
            lo, hi = max(lo, lower), min(hi, upper)
        if hi - lo <= 1e-8:
            if line:
                yield line, ids
                line, ids = [], []
            continue
        start, end = (a if lo <= 1e-8 else f'{way}:{index}:in',
                      b if hi >= 1 - 1e-8 else f'{way}:{index}:out')
        pa, pb = ([round(x + (y - x) * t, 3) + 0.0 for x, y in zip(p, q)] for t in (lo, hi))
        if pa == pb:
            continue
        if not line or ids[-1] != start:
            if line:
                yield line, ids
            line, ids = [pa], [start]
        line.append(pb)
        ids.append(end)
    if line:
        yield line, ids


def add_turn_restrictions(meta, relations):
    # Vehicle turn restrictions via one actual intersection node. Via-way and
    # time/vehicle-conditional relations are outside this static replay model.
    for id, relation in sorted(relations.items(), key=lambda item: int(item[0])):
        t = tags(relation)
        kind = t.get('restriction:motorcar', t.get('restriction:motor_vehicle', t.get('restriction', '')))
        if not kind.startswith(('no_', 'only_')) or set(t.get('except', '').split(';')) & {'motorcar', 'motor_vehicle', 'vehicle'}:
            continue
        members = {role: [m for m in relation.findall('member') if m.get('role') == role] for role in ('from', 'to', 'via')}
        if len(members['via']) != 1 or members['via'][0].get('type') != 'node':
            continue
        via = members['via'][0].attrib['ref']
        sources = {m.attrib['ref'] for m in members['from'] if m.get('type') == 'way'}
        targets = sorted(m.attrib['ref'] for m in members['to'] if m.get('type') == 'way')
        if not targets:
            continue
        for road in meta:
            if road['osm'] in sources and via in road['nodeIds']:
                road.setdefault('turnRestrictions', []).append({'via': via, 'to': targets, 'kind': kind})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('osm', type=Path, nargs='+', help='overlapping OSM XML extracts')
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('downtown-streets.js'))
    args = parser.parse_args()
    asset = collect([ET.parse(f).getroot() for f in args.osm])
    compact = lambda value: json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    entries = []
    for zone, data in asset.items():
        fields = ',\n'.join(f'    {key}: ' + ('[\n      ' + ',\n      '.join(map(compact, value)) + '\n    ]'
                                               if key in ('roads', 'roadMeta') else compact(value))
                            for key, value in data.items())
        entries.append(f'  {zone}: {{\n{fields}\n  }}')
    checksums = '\n'.join(f' * {checksum}  {name}' for name, checksum in sorted(
        (f.name, hashlib.sha256(f.read_bytes()).hexdigest()) for f in args.osm))
    text = ('/* Generated by import_downtown_streets.py from OpenStreetMap; © OpenStreetMap contributors, ODbL.\n'
            ' * Source SHA-256:\n' + checksums + '\n */\nconst UCFDowntownStreets = {\n' + ',\n'.join(entries) +
            '\n};\nif (typeof module !== \'undefined\') module.exports = UCFDowntownStreets;\n')
    args.output.write_text(text, encoding='utf-8')
    print({zone: len(data['roads']) for zone, data in asset.items()})


if __name__ == '__main__':
    main()
