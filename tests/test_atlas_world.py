"""Offline checks for the exact path grammar and geographic label points."""
import json
from pathlib import Path
import re
import unittest

from scripts.metrics.atlas_world import HEIGHT, WIDTH, SOURCE

WORLD = Path(__file__).resolve().parents[1] / 'site' / 'atlas-world.json'
NUMBER = r'[0-9]+(?:\.[0-9]{1,3})?'
POINT = re.compile(f'{NUMBER},{NUMBER}')


def contains(rings, x, y):
    """Match SVG evenodd filling, including holes and detached islands."""
    inside = False
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < x1 + (x2 - x1) * (y - y1) / (y2 - y1):
                inside = not inside
    return inside


class AtlasWorldTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(WORLD.read_text(encoding='utf-8'))

    def test_pinned_public_domain_basemap(self):
        self.assertEqual(self.data['schemaVersion'], 1)
        self.assertEqual(self.data['projection'], 'Equal Earth')
        self.assertEqual(self.data['viewBox'], '0 0 1050 500')
        self.assertEqual(self.data['source'], SOURCE)
        self.assertEqual(SOURCE['licence'], 'Public domain')
        self.assertEqual(SOURCE['version'], '5.1.1')
        self.assertRegex(SOURCE['sha256'], r'^[0-9a-f]{64}$')

    def test_unique_units_and_neutral_geometry(self):
        codes = [row['iso'] for row in self.data['countries']]
        self.assertEqual(codes, sorted(set(codes)))
        self.assertEqual(len(codes), 248)
        for code in codes:
            self.assertRegex(code, r'^[A-Z]{2}$')
        self.assertTrue({'IT', 'FR', 'GF', 'DE', 'GB', 'US', 'JP', 'VA', 'KI', 'GI'} <= set(codes))
        self.assertFalse({'AQ', 'XD', '-99'} & set(codes))
        self.assertTrue(self.data['neutralPath'])

    def test_closed_paths_and_interior_anchors(self):
        paths = self.data['countries'] + [{'d': self.data['neutralPath']}]
        for unit in paths:
            with self.subTest(iso=unit.get('iso')):
                path = unit['d']
                self.assertTrue(path.endswith('Z'))
                rings = []
                for polygon in path[:-1].split('Z'):
                    self.assertTrue(polygon.startswith('M'))
                    ring = []
                    for point in polygon[1:].split('L'):
                        self.assertTrue(POINT.fullmatch(point))
                        x, y = map(float, point.split(','))
                        self.assertTrue(0 <= x <= WIDTH and 0 <= y <= HEIGHT)
                        ring.append((x, y))
                    self.assertGreaterEqual(len(set(ring)), 3)
                    # Reject wraparound seams crossing the Pacific.
                    self.assertTrue(all(abs(a[0] - b[0]) < WIDTH / 8
                                        for a, b in zip(ring, ring[1:] + ring[:1])))
                    rings.append(ring)
                if 'iso' in unit:
                    self.assertTrue(contains(rings, unit['x'], unit['y']))

    def test_geographical_orientation(self):
        countries = {row['iso']: row for row in self.data['countries']}
        west_to_east = [countries[key]['x'] for key in ('US', 'BR', 'FR', 'IT', 'CN', 'JP')]
        north_to_south = [countries[key]['y'] for key in ('NO', 'DE', 'IT', 'EG', 'ZA')]
        self.assertEqual(west_to_east, sorted(west_to_east))
        self.assertEqual(north_to_south, sorted(north_to_south))
