"""Offline coverage for the OSM pedestrian graph export."""
import unittest
from xml.etree import ElementTree as ET

from import_campus_pedestrians import collect


class PedestrianGraphTest(unittest.TestCase):
    def test_retains_shared_node_ids_and_keeps_the_crossing_separate(self):
        root = ET.Element('osm')
        for oid, (x, z) in enumerate([(0, 0), (4, 0), (10, 0), (14, 0), (4, 0), (4, 8), (6, 0), (6, 4)], 1):
            ET.SubElement(root, 'node', id=str(oid), lon=str(x / 97740 - 81.2006), lat=str(28.6027 - z / 111180))

        def way(oid, refs, **tags):
            node = ET.SubElement(root, 'way', id=str(oid))
            for ref in refs:
                ET.SubElement(node, 'nd', ref=str(ref))
            for key, value in {'highway': 'footway', **tags}.items():
                ET.SubElement(node, 'tag', k=key, v=value)

        way(11, [1, 2])
        way(12, [3, 4])
        way(13, [5, 6])  # coincident OSM node 5 is not the junction at node 2
        way(14, [2, 8], access='private')
        way(921415127, [2, 7, 3], footway='crossing', crossing='traffic_signals')
        graph = collect(root)
        self.assertEqual(graph['walks'], [[0, 1], [2, 3], [4, 5]])
        self.assertEqual(graph['points'][1], graph['points'][4])
        self.assertNotIn([6, 4], graph['points'])
        self.assertEqual(graph['crossings'], [['921415127', 'alafaya-centaurus', 1, 2]])
        self.assertEqual(collect(ET.Element('osm')), {'points': [], 'walks': [], 'crossings': []})
        children = list(root)
        root[:] = children[::-1]
        self.assertEqual(collect(root), graph)


if __name__ == '__main__':
    unittest.main()
