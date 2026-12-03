import unittest
from xml.etree import ElementTree as ET

from import_downtown_detail import collect_city


def extract(*ways):
    root = ET.Element('osm')
    for ident, points, data in ways:
        way = ET.SubElement(root, 'way', id=ident)
        for x, z in [*points, points[0]]:
            ref = f'{x}_{z}'
            ET.SubElement(root, 'node', id=ref, lon=str(x/97740-81.3867), lat=str(28.5493-z/111180))
            ET.SubElement(way, 'nd', ref=ref)
        for key, value in data.items():
            ET.SubElement(way, 'tag', k=key, v=value)
    return root


def rectangle(x, z, w=30, d=20):
    return [(x, z), (x+w, z), (x+w, z+d), (x, z+d)]


class DowntownBuildings(unittest.TestCase):
    def test_one_deduplicated_outline_can_cross_old_district_seams(self):
        block = ('1', rectangle(710, 495), {'building': 'office', 'height': '42 m'})
        outside = ('2', rectangle(735, 995), {'building': 'house'})
        overlap = ('3', rectangle(100, 400), {'building': 'apartments', 'building:levels': '4'})
        result = collect_city([extract(block, outside, overlap), extract(block)])
        buildings = result['buildings']
        self.assertEqual([p['id'] for p in buildings], ['w1', 'w3'])
        self.assertEqual(buildings[0]['polygon'], list(map(list, block[1])))
        self.assertEqual(buildings[0]['height'], 42)
        self.assertEqual(buildings[1]['levels'], 4)

    def test_multipolygon_building_keeps_courtyard_without_duplicate_outer(self):
        out = rectangle(-30, 80, 45, 50)
        hole = rectangle(-23, 87, 10, 13)
        root = extract(('10', out, {'building': 'apartments'}), ('11', hole, {}))
        rel = ET.SubElement(root, 'relation', id='5')
        ET.SubElement(rel, 'member', type='way', ref='10', role='outer')
        ET.SubElement(rel, 'member', type='way', ref='11', role='inner')
        ET.SubElement(rel, 'tag', k='type', v='multipolygon')
        ET.SubElement(rel, 'tag', k='building', v='apartments')
        ET.SubElement(rel, 'tag', k='height', v='26')
        self.assertEqual([(p['id'], p['height'], p['holes']) for p in collect_city([root])['buildings']],
                         [('r5', 26, [list(map(list, hole))])])

    def test_courthouse_uses_the_mapped_podium_and_tower_separately(self):
        root = extract(('44034950', rectangle(850, 82, 60, 70), {'building': 'yes', 'height': '127'}),
                       ('1096857811', rectangle(870, 101), {'building:part': 'yes', 'height': '130'}))
        plan, = collect_city([root])['buildings']
        self.assertEqual(plan['name'], 'Orange County Courthouse')
        self.assertEqual(plan['height'], 23)
        self.assertEqual([(p['id'], p['height']) for p in plan['parts']], [('w1096857811', 130)])

    def test_water_keeps_a_polygon_and_does_not_create_a_building(self):
        dot = ('67472163', [(-80, -285), (-55, -360), (17, -370), (87, -305), (69, -245)],
               {'natural': 'water', 'name': 'Lake Dot'})
        result = collect_city([extract(dot)])
        self.assertEqual(result['water'], [{'name': 'Lake Dot', 'polygon': list(map(list, dot[1]))}])
        self.assertFalse(result['buildings'])
