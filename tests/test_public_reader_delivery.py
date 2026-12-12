"""A successful register readback also proves delivery of its reader controls."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from collections import Counter
from unittest.mock import patch
from scripts.curation.verify_published_register import verify_sheet_support, RENDERER_ASSETS
from scripts.curation.build_paper_register import build_payload as build_register
from scripts.curation.build_paper_support import build_payload
from scripts.curation.build_paper_taxonomy import build_payload as build_taxonomy

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://example.test/project/data/paper-register.json'


class PublicReaderDeliveryTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.site = Path(directory.name)
        self.register_path = self.site / 'data/paper-register.json'
        self.register_path.parent.mkdir()
        register = build_register(ROOT)
        support = build_payload(ROOT, register)
        self.taxonomy = build_taxonomy(ROOT, register, support)
        self.register_path.write_text(json.dumps(register))
        (self.site / 'paper-support.json').write_text(json.dumps(support))
        (self.site / 'paper-taxonomy.json').write_text(json.dumps(self.taxonomy))
        for name in RENDERER_ASSETS:
            (self.site / name).write_bytes((ROOT / 'site' / name).read_bytes())

    def served(self, url):
        return (self.site / url.rsplit('/', 1)[-1]).read_bytes()

    def test_receipt_attests_navigation_and_layout_bytes(self):
        with patch('scripts.curation.verify_published_register.public_bytes', self.served):
            receipt = verify_sheet_support(URL, self.register_path)
        self.assertTrue({'paper-taxonomy.js', 'paper-sheet-manual.js'} <= receipt['renderer_assets'].keys())
        for name in RENDERER_ASSETS:
            self.assertEqual(receipt['renderer_assets'][name],
                             hashlib.sha256((ROOT / 'site' / name).read_bytes()).hexdigest())

    def test_receipt_counts_only_delivered_preliminary_suggestions(self):
        body = json.dumps(self.taxonomy, ensure_ascii=False, sort_keys=True).encode()
        def reserialised(url):
            return body if url.endswith('/paper-taxonomy.json') else self.served(url)
        with patch('scripts.curation.verify_published_register.public_bytes', reserialised):
            result = verify_sheet_support(URL, self.register_path)['taxonomy']
        rows = self.taxonomy['records']
        self.assertEqual(result['served_bytes_sha256'], hashlib.sha256(body).hexdigest())
        self.assertEqual(result['served_records'], len(rows))
        self.assertEqual(result['status_counts'], Counter(r['status'] for r in rows))
        self.assertEqual(result['review_counts'], Counter(r['review'] for r in rows))
        self.assertEqual(result['primary_counts'], Counter(r['primary'] for r in rows if r['primary']))

    def test_malformed_or_same_count_taxonomy_drift_fails_readback(self):
        self.taxonomy['records'][0]['rationale'] = 'Stale suggestion.'
        for body in (b'{', b'null', json.dumps(self.taxonomy).encode()):
            def stale(url):
                return body if url.endswith('/paper-taxonomy.json') else self.served(url)
            with self.subTest(length=len(body)), patch('scripts.curation.verify_published_register.public_bytes', stale):
                with self.assertRaises(ValueError):
                    verify_sheet_support(URL, self.register_path)

    def test_matching_taxonomy_cannot_attest_a_different_register_snapshot(self):
        register = json.loads(self.register_path.read_text())
        register['records'][0]['title'] += ' (revision)'
        with patch('scripts.curation.verify_published_register.public_bytes', self.served):
            with self.assertRaisesRegex(ValueError, 'taxonomy input mismatch'):
                verify_sheet_support(URL, self.register_path, register)

    def test_old_navigation_or_layout_cannot_pass_as_delivered(self):
        for name in RENDERER_ASSETS:
            def stale(url):
                return b'older release' if url.endswith('/' + name) else self.served(url)
            with self.subTest(name=name), patch('scripts.curation.verify_published_register.public_bytes', stale):
                with self.assertRaisesRegex(ValueError, 'renderer is stale'):
                    verify_sheet_support(URL, self.register_path)
