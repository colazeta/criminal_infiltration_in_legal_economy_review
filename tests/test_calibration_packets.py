import unittest
from unittest.mock import patch

from scripts.curation import calibration_packets as pilot


class PilotTests(unittest.TestCase):
    def test_blind_packets_omit_all_interpretation(self):
        rows = pilot.packets()
        blind = pilot.packets(blind=True)
        self.assertEqual(len(rows), 18)
        for a, b in zip(rows, blind):
            self.assertEqual(set(a)-set(b), {'next_check', 'reading_aid'})
            self.assertEqual(a['input_sha256'], b['input_sha256'])
            self.assertEqual(len(b['questions']), 4)
            self.assertNotIn('decision', a)

    def test_no_silent_replacement(self):
        doc = (pilot.ROOT/'docs/operations/calibration-18.md').read_text()
        rows = pilot.roster(doc)
        for bad in (doc.replace(rows[0][1], rows[1][1]), doc.rsplit('| 3 |', 1)[0]):
            with self.assertRaises(ValueError):
                pilot.roster(bad)

    def test_conflict_requires_reconciliation(self):
        queue = pilot.csv_index(pilot.ROOT/'data/curation/review_queue.csv')
        queue[pilot.packets()[0]['id']]['possible_duplicate'] = 'flag'
        with patch.object(pilot, 'csv_index', return_value=queue), self.assertRaises(ValueError):
            pilot.packets()
