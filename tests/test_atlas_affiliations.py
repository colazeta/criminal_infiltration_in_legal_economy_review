"""Offline checks for provisional, candidate-bound publication affiliations."""
from copy import deepcopy
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts.metrics import atlas_affiliations as atlas


class AtlasAffiliations(unittest.TestCase):
    def setUp(self):
        self.paper = {'id': 'CAND-ABC-1', 'title': 'Mafia e società', 'doi': '10.1234/MAIN'}
        self.affiliation = {'id': 'https://openalex.org/I12', 'type': 'education',
                            'display_name': 'Università di prova', 'country_code': 'IT',
                            'lineage': ['https://openalex.org/I1']}
        self.record = {'id': 'https://openalex.org/W123', 'doi': 'https://doi.org/10.1234/main',
                       'title': 'MAFIA e <i>società</i>.',
                       'authorships': [{'author': {'display_name': 'Private example'},
                                        'institutions': [self.affiliation]}]}
        self.match = atlas.interpret(self.paper, self.record)
        self.now = '2026-12-12'
        self.payload = {'schemaVersion': 1, 'checkedAt': self.now, 'records': [self.match]}

    def test_exact_identity_and_provenance(self):
        self.assertEqual(self.match['status'], 'matched')
        self.assertEqual(self.match['sourceUrl'], 'https://api.openalex.org/works/W123')
        self.assertEqual(self.match['institutions'],
                         [{'id': 'I12', 'name': 'Università di prova', 'country': 'IT', 'type': 'education'}])
        self.assertNotIn('Private example', json.dumps(self.match))
        for change in [{'title': 'Mafia e società II'}, {'doi': '10.1234/other'}]:
            row = atlas.interpret(self.paper, {**self.record, **change})
            self.assertEqual(row['status'], 'conflict')
            self.assertIsNone(row['sourceUrl'])
            self.assertFalse(row['institutions'])

    def test_one_paper_with_multiple_institutions_counts_each_once(self):
        item = {**self.affiliation, 'id': 'https://openalex.org/I99', 'country_code': None,
                'display_name': 'Bank of Italy', 'type': 'other'}
        self.record['authorships'].append({'institutions': [self.affiliation, item]})
        result = atlas.interpret(self.paper, self.record)
        self.assertEqual([x['id'] for x in result['institutions']], ['I12', 'I99'])
        self.assertIsNone(result['institutions'][1]['country'])
        item['id'] = self.affiliation['id']
        self.assertEqual(atlas.interpret(self.paper, self.record)['status'], 'conflict')

    def test_no_inference_from_unstructured_or_unsafe_names(self):
        for name in ['<script>', 'email@example.org', 'https://example.org']:
            self.affiliation['display_name'] = name
            self.assertEqual(atlas.interpret(self.paper, self.record)['status'], 'no_affiliation')
        self.record['authorships'] = [{'institutions': [], 'raw_affiliation_strings': ['University of Paris']}]
        self.assertEqual(atlas.interpret(self.paper, self.record)['status'], 'no_affiliation')
        del self.record['authorships']
        self.assertEqual(atlas.interpret(self.paper, self.record)['status'], 'unavailable')

    def test_duplicates_conflicts_and_missing_dois_are_excluded_before_requests(self):
        records = [self.paper, {**self.paper, 'id': 'CAND-SECOND', 'doi': '10.1234/main'},
                   {**self.paper, 'id': 'CAND-NO', 'doi': ''},
                   {**self.paper, 'id': 'CAND-FLAGGED', 'doi': '10.1234/flag'}]
        out = atlas.build(records, {'CAND-FLAGGED'}, self.payload, self.now, 10,
                          reader=lambda *_: self.fail('unexpected request'))
        self.assertCountEqual([row['status'] for row in out['records']], ['conflict'] * 3 + ['no_doi'])

    def test_refresh_preserves_matching_receipts_and_rejects_stale_ones(self):
        args = ([self.paper], set(), self.payload, self.now, 1)
        self.assertEqual(atlas.build(*args, reader=lambda *_: self.fail('unexpected request')), self.payload)
        no_response = lambda record, _: atlas.outcome(record, 'unavailable')
        with self.assertRaises(RuntimeError):
            atlas.build(*args, recheck=True, reader=no_response)
        changed = {**self.paper, 'year': 2001}
        new = {**self.paper, 'id': 'CAND-NEW', 'doi': '10.1234/new'}
        def reader(record, stop):
            return no_response(record, stop) if record is changed else atlas.interpret(
                record, {**self.record, 'doi': record['doi']})
        out = atlas.build([changed, new], set(), self.payload, self.now, 2, reader=reader)
        self.assertEqual([x['status'] for x in out['records']], ['unavailable', 'matched'])
        self.assertNotEqual(out['records'][0]['inputSha256'], self.match['inputSha256'])

    def test_incremental_budget_prioritises_new_arrivals_and_parks_conflicts(self):
        new = {**self.paper, 'id': 'CAND-Z', 'doi': '10.1234/other'}
        for status in ['unavailable', 'conflict']:
            old = {'records': [atlas.outcome(self.paper, status)]}
            def reader(record, stop):
                self.assertIs(record, new)
                return atlas.interpret(record, {**self.record, 'doi': record['doi']})
            out = atlas.build([self.paper, new], set(), old, self.now, 1, reader=reader)
            self.assertEqual([x['status'] for x in out['records']], [status, 'matched'])
        self.assertEqual(atlas.build([self.paper], set(), old, self.now, 1,
                                     reader=lambda *_: self.fail('unexpected request'))['records'],
                         old['records'])

    def test_request_budget_and_rate_limit_are_enforced(self):
        with self.assertRaises(ValueError):
            atlas.build([], set(), self.payload, self.now, 151)
        stop = atlas.Event()
        with patch.object(atlas, 'build_opener') as opener:
            opener.return_value.open.side_effect = HTTPError(atlas.API, 429, 'limitation', {}, io.BytesIO())
            self.assertEqual(atlas.fetch(self.paper, stop)['status'], 'unavailable')
            self.assertTrue(stop.is_set())
            atlas.fetch(self.paper, stop)
            self.assertEqual(opener.return_value.open.call_count, 1)

    def test_malformed_snapshot_fails_before_replacing_existing_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'snapshot.json'
            atlas.save_snapshot(self.payload, path)
            for field, value in [('sourceUrl', 'https://api.openalex.org/works/W123?token=x'),
                                 ('status', 'no_doi'), ('inputSha256', 'z'*64),
                                 ('body', 'unsupported'), ('institutions', self.match['institutions']*2)]:
                bad = deepcopy(self.payload)
                bad['records'][0][field] = value
                with self.assertRaises(ValueError):
                    atlas.save_snapshot(bad, path)
                self.assertEqual(json.loads(path.read_text(encoding='utf-8')), self.payload)

    def test_published_snapshot_schema_without_requiring_new_candidates(self):
        atlas.validate_snapshot(json.loads(atlas.SNAPSHOT.read_text(encoding='utf-8')))
