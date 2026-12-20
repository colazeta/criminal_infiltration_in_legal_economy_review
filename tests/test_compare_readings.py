import tempfile
import unittest
from pathlib import Path

from scripts.curation.compare_readings import blind, compare, metric, write_private


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        self.a = [dict(id='CAND-'+str(i), titolo='Study', locator='https://example.org/study',
                       questions=['Q']*4, versione='1', esiti='SSSS', proposta='Core',
                       motivi=['p. 7']*4, limiti='private', verifica='private') for i in [1,2]]
        self.b = [dict(r, sintesi='test', copertura='testo') for r in reversed(self.a)]
        self.packet = blind(self.a)

    def test_blind_allowlist(self):
        self.assertEqual(set(self.packet[0]), {'id','titolo','locator','questions','versione'})

    def test_match_by_identity(self):
        self.b[0].update(esiti='SS?S', proposta='Contestuale')
        m = compare(self.a, self.b, self.packet)
        self.assertEqual(m['answers']['same'], 7)
        self.assertEqual(m['determinate']['n'], 7)
        self.assertEqual(m['records'][1]['different'], [3])
        self.assertEqual(m['exact_and_label'], 1)

    def test_reject_ambiguous_pairs(self):
        for rows in [self.b[:1], self.b*2, [self.b[0],dict(self.b[1],esiti='SSS')]]:
            with self.assertRaises(ValueError):
                compare(self.a, rows, self.packet)
        self.packet[0]['titolo'] = 'another paper'
        with self.assertRaises(ValueError):
            compare(self.a, self.b, self.packet)

    def test_undefined_kappa_and_opposition(self):
        self.assertIsNone(metric([('S','S')])['kappa'])
        self.assertIsNone(metric([])['kappa'])
        self.assertEqual(metric([('N','S'),('S','N')])['kappa'], -1)

    def test_recheck_sources_and_uncertainty(self):
        self.b[0].update(locator='https://example.org/other', esiti='SS?S', copertura='parziale')
        m = compare(self.a, self.b, self.packet)
        self.assertEqual(m['records'][1]['checks'], ['URL','coverage_B','core_test'])

    def test_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'output.json'
            write_private(path, b'first')
            with self.assertRaises(FileExistsError):
                write_private(path, b'other')
            self.assertEqual(path.read_bytes(), b'first')

    def test_version_binding_and_legacy_disclosure(self):
        self.b[0]['versione'] = 'another edition'
        self.assertIn('version', compare(self.a, self.b, self.packet)['records'][1]['checks'])
        old = blind(self.a, legacy=True)
        with self.assertRaises(ValueError):
            compare(self.a, self.b, old)
        m = compare(self.a, self.b, old, legacy=True)
        self.assertTrue(all('packet_without_version' in r['checks'] for r in m['records']))
        self.packet[0]['versione'] = 'changed'
        with self.assertRaises(ValueError):
            compare(self.a, self.b, self.packet)
