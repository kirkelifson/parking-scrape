"""Regression checks for the offline Downtown OSM street compilation."""
import unittest
from xml.etree import ElementTree as ET

import import_downtown_streets as importer


def extract(nodes=(), ways=(), relations=''):
    xml = ['<osm>']
    for id, x, z in nodes:
        xml.append(f'<node id="{id}" lon="{x / 97740 - 81.3867:.10f}" lat="{28.5493 - z / 111180:.10f}"/>')
    for id, refs, tags in ways:
        xml.append(f'<way id="{id}">')
        xml.extend(f'<nd ref="{ref}"/>' for ref in refs)
        xml.extend(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items())
        xml.append('</way>')
    return ET.fromstring(''.join([*xml, relations, '</osm>']))


class TestDowntownStreets(unittest.TestCase):
    def test_overlapping_extracts_keep_shared_osm_nodes_and_clip_by_zone(self):
        local = {'highway': 'residential'}
        main = extract([(1, -500, 0), (2, 0, 0), (4, 0, 500)],
                       [(11, [1, 2, 3], local), (12, [2, 4], local), (13, [1, 2, 99], local)])
        east = extract([(3, 900, 0)], [(11, [2, 3], local)])
        asset = importer.collect([main, east])
        self.assertEqual(asset, importer.collect([east, main]))
        self.assertEqual(asset['core']['roads'], [[[-440, 0], [0, 0], [440, 0]], [[0, 0], [0, 410]]])
        self.assertEqual(asset['south']['roads'], [[[0, 410], [0, 500]]])
        self.assertEqual(asset['eastConnector']['roads'], [[[440, 0], [720, 0]]])
        self.assertEqual(asset['east']['roads'], [[[720, 0], [900, 0]]])
        self.assertEqual(asset['east']['center'], [1200, 280])
        self.assertEqual(asset['eastConnector']['size'], [280, 820])
        x, y = asset['core']['roadMeta']
        self.assertEqual(x['nodeIds'][1], y['nodeIds'][0])
        self.assertEqual(x['nodeIds'][1], '2')

    def test_only_surface_motor_vehicle_ways_with_actual_lanes_and_widths(self):
        ways = [
            (1, {'highway': 'residential', 'oneway': '-1', 'lanes': '1', 'width': '3.2 m'}),
            (2, {'highway': 'tertiary', 'oneway': 'yes', 'oneway:motorcar': 'no', 'lanes': '2', 'width': '22 ft'}),
            (3, {'highway': 'residential', 'junction': 'roundabout'}),
            (4, {'highway': 'tertiary', 'bridge': 'yes'}),
            (5, {'highway': 'primary_link', 'layer': '1'}),
            (6, {'highway': 'service', 'tunnel': 'building_passage'}),
            (7, {'highway': 'service', 'service': 'parking_aisle'}),
            (8, {'highway': 'motorway'}),
            (9, {'highway': 'motorway_link'}),
            (10, {'highway': 'footway', 'footway': 'sidewalk'}),
            (11, {'highway': 'service', 'access': 'private'}),
            (12, {'highway': 'pedestrian', 'area': 'yes'}),
            (13, {'highway': 'residential', 'motor_vehicle': 'destination'}),
        ]
        asset = importer.collect([extract([(1, -40, 0), (2, 40, 0)], [(id, [1, 2], t) for id, t in ways])])
        meta = asset['core']['roadMeta']
        self.assertEqual([r['osm'] for r in meta], ['1', '2', '3', '13'])
        self.assertEqual([(r['oneway'], r['lanes'], r['width']) for r in meta[:3]], [(-1, 1, 3.2), (0, 2, 6.71), (1, 1, 3.1)])
        self.assertTrue(meta[-1]['restricted'])


if __name__ == '__main__':
    unittest.main()
