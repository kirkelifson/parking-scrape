"""Offline fixtures for projected Main Campus building footprints."""
import unittest
from xml.etree import ElementTree as ET

from import_campus_detail import collect, LANDMARKS


def make_extract():
    root = ET.Element('osm')

    def node(oid, x, z):
        ET.SubElement(root, 'node', id=str(oid), lon=str(x / 97740 - 81.2006), lat=str(28.6027 - z / 111180))

    def way(oid, first, vertices, **tags):
        element = ET.SubElement(root, 'way', id=str(oid))
        for index, (x, z) in enumerate(vertices, first):
            node(index, x, z)
            ET.SubElement(element, 'nd', ref=str(index))
        ET.SubElement(element, 'nd', ref=str(first))
        for key, value in tags.items():
            ET.SubElement(element, 'tag', k=key, v=value)

    diamond = [[0, -20], [20, 0], [0, 20], [-20, 0]]
    mall = ET.SubElement(root, 'relation', id='4118731')
    ET.SubElement(mall, 'member', type='way', ref='110', role='outer')
    way(110, 1000, [[x+200, z] for x, z in diamond])
    node(7783490103, 215, 0)
    for i, oid in enumerate([*LANDMARKS.values(), '157938268', '272718812']):
        way(oid, 1100 + i*10, [[x+240+i*50, z] for x, z in diamond], building='yes')

    outline = [[-40, -20], [0, -60], [50, -10], [15, 25], [4, 14], [-1, 19]]
    way(200, 2000, outline, building='university', name='Cross Hall', **{'building:levels': '4'})
    way(210, 2100, [[x+100, z] for x, z in diamond], building='yes')
    way(211, 2110, [[100+x/3, z/3] for x, z in diamond])
    relation = ET.SubElement(root, 'relation', id='220')
    for key, value in {'type': 'multipolygon', 'building': 'apartments', 'name': 'Courtyard Hall', 'height': '19 m'}.items():
        ET.SubElement(relation, 'tag', k=key, v=value)
    for role, ref in [('inner', '211'), ('outer', '210')]:
        ET.SubElement(relation, 'member', type='way', ref=ref, role=role)
    way(154740094, 3000, [[x+50, z+100] for x, z in diamond], building='yes')
    way(230, 3100, [[x+50, z+170] for x, z in diamond], building='roof')
    return root, outline


class CampusBuildingTest(unittest.TestCase):
    def test_retains_concave_diagonal_footprint_and_mapped_levels(self):
        root, outline = make_extract()
        by_id = {feature['id']: feature for feature in collect(root).get('buildings', [])}
        self.assertIn('w200', by_id)
        self.assertEqual(by_id['w200']['polygon'], outline)
        self.assertEqual(by_id['w200']['bounds'], [5, -17.5, 90, 85])
        self.assertEqual(by_id['w200']['levels'], 4)
        self.assertEqual(by_id['w200']['height'], 12.4)

    def test_preserves_relation_courtyard_without_duplicate_way_or_special_models(self):
        root, _ = make_extract()
        by_id = {feature['id']: feature for feature in collect(root).get('buildings', [])}
        self.assertEqual(set(by_id), {'w200', 'r220'})
        building = by_id['r220']
        self.assertEqual(building['name'], 'Courtyard Hall')
        self.assertEqual(building['height'], 19)
        self.assertEqual(len(building['holes']), 1)
        self.assertEqual(building['holes'][0][0], [100, -6.7])


if __name__ == '__main__':
    unittest.main()
