"""Indicative reading-aid locations must never become study facts."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from scripts.curation import build_paper_taxonomy, taxonomy_rules
from scripts.metrics import atlas_places as atlas


class LocationRulesTests(unittest.TestCase):
    def test_explicit_setting_with_stable_ordinal_locators(self):
        text = ('The paper describes its objective. '
                'It studies firms in Italy and Germany using data from Italy. '
                'The study evaluates German firms.')
        self.assertEqual(atlas.synopsis_places(text), [
            {'country': 'DE', 'evidence': [2, 3]},
            {'country': 'IT', 'evidence': [2]},
        ])
        self.assertEqual(atlas.synopsis_places('Lo studio esamina le imprese in Italia e Germania.'), [
            {'country': 'DE', 'evidence': [1]}, {'country': 'IT', 'evidence': [1]}])

    def test_institution_origin_ambiguous_names_examples_and_subnational_units(self):
        examples = [
            'The paper studies laws for the Law Commission of Canada.',
            'It uses Italian Financial Intelligence Unit data to examine criminal entry.',
            'The report uses data from Canada Bureau of Statistics.',
            "The paper uses data from Japan’s Ministry of Justice.",
            'It uses Italian firms as an example to introduce the research question.',
            'The study cites evidence from Japan.',
            'Researchers affiliated with a university in Germany study firms.',
            'The study compares Chinese Triads and Japanese Yakuza.',
            'The study reviews European ports and mentions Italy.',
            'The report analyses firms in Sicily and municipalities in New York.',
            'The article compares firms in Congo, Georgia and Korea.',
            'It does not examine firms in Italy.',
            'Future research should investigate firms in Germany.',
            'The study proposes extensions to places such as markets in Italy.',
            'The study examines criminal infiltration. Records from Japan are cited in the appendix.',
        ]
        for text in examples:
            with self.subTest(text=text):
                self.assertEqual(atlas.synopsis_places(text), [])

    def test_mixed_scale_preserves_named_country_only(self):
        self.assertEqual(
            atlas.synopsis_places('The article analyses legal industries in Sicily and the United States.'),
            [{'country': 'US', 'evidence': [1]}])


class ProjectionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        record = dict(id='CAND-TEST-1', title='The study analyses firms in Germany.',
                      authors='Author in Spain', year=2001, venue='Netherlands', doi='')
        self.register = dict(schemaVersion=1, records=[record])
        self.aid = dict(kind='full_text_intro', sourceUrl='https://example.org/study',
                        sourceLabel='Publication in France', checkedAt='2026-10-12',
                        synopsis='The paper examines Canadian securities markets and reviews the regulatory framework.')
        self.support = dict(schemaVersion=1, records=[dict(
            id=record['id'], bibliography={k: v for k, v in record.items() if k != 'id'},
            readingAid=self.aid, abstract=None, retrieval=None, access=None)])
        self.orientation = dict(id=record['id'], status='insufficient_evidence', review='await_source')
        self.taxonomy = dict(schemaVersion=1, method=build_paper_taxonomy.METHOD, records=[self.orientation])
        self.rehash()

    def rehash(self):
        self.orientation['inputSha256'] = build_paper_taxonomy.digest(
            dict(record=self.register['records'][0], readingAid=self.aid))

    def build(self):
        return atlas.build_payload(self.root, self.register, self.support, self.taxonomy)

    def test_closed_output_readback_no_other_country_or_evidence_body(self):
        before = copy.deepcopy((self.register, self.support, self.taxonomy))
        out = atlas.write_payload(self.root, self.register, self.support, self.taxonomy)
        self.assertEqual(before, (self.register, self.support, self.taxonomy))
        self.assertEqual(out, json.loads((self.root / 'site/atlas-places.json').read_text()))
        self.assertEqual(out, self.build())
        self.assertEqual(out, dict(schemaVersion=1, method='CILE-SYNOPSIS-PLACES-1', records=[dict(
            id='CAND-TEST-1', inputSha256=self.orientation['inputSha256'], sourceUrl=self.aid['sourceUrl'],
            places=[dict(country='CA', evidence=[1])])]))

    def test_sources_and_conflicts(self):
        for status in ('unavailable', 'conflict', 'unknown'):
            self.orientation['status'] = status
            self.assertEqual(self.build()['records'], [])
        self.orientation.update(status='proposed', review='exception')
        self.assertEqual(self.build()['records'], [])
        self.orientation['review'] = 'routine'
        for change in ({'kind': 'review_synopsis'}, {'sourceLabel': ''}, {'sourceUrl': ''},
                       {'sourceUrl': 'https://example.org/?token=do-not-export'}):
            original = self.aid.copy()
            self.aid.update(change)
            self.rehash()
            self.assertEqual(self.build()['records'], [])
            self.aid.update(original)

    def test_reject_stale_or_ambiguous_inputs(self):
        self.aid['synopsis'] += ' Changed.'
        with self.assertRaises(ValueError):
            self.build()
        self.rehash()
        self.support['records'][0]['bibliography']['year'] = 2026
        with self.assertRaises(ValueError):
            self.build()
        self.taxonomy['records'] = []
        with self.assertRaises(ValueError):
            self.build()
        self.taxonomy['records'] = [self.orientation, self.orientation]
        with self.assertRaises(ValueError):
            self.build()

    def test_current_register_all_locators_match_release_inputs(self):
        register = atlas.build_paper_register.build_payload(atlas.ROOT)
        support = atlas.build_paper_support.build_payload(atlas.ROOT, register)
        taxonomy = build_paper_taxonomy.build_payload(atlas.ROOT, register, support)
        candidates = {r['id']: r for r in taxonomy['records']}
        aids = {r['id']: r['readingAid'] for r in support['records']}
        payload = atlas.build_payload(atlas.ROOT, register, support, taxonomy)
        seen = set()
        for row in payload['records']:
            cid = row['id']
            self.assertNotIn(cid, seen)
            seen.add(cid)
            self.assertEqual(row['inputSha256'], candidates[cid]['inputSha256'])
            self.assertNotIn(candidates[cid]['status'], ['conflict', 'unavailable'])
            self.assertTrue(build_paper_taxonomy.supported(aids[cid]))
            self.assertEqual(row['sourceUrl'], aids[cid]['sourceUrl'])
            sentences = taxonomy_rules.sentences(aids[cid]['synopsis'])
            countries = set()
            for place in row['places']:
                self.assertNotIn(place['country'], countries)
                self.assertRegex(place['country'], r'^[A-Z]{2}$')
                countries.add(place['country'])
                self.assertTrue(place['evidence'])
                self.assertEqual(sorted(set(place['evidence'])), place['evidence'])
                self.assertTrue(all(1 <= i <= len(sentences) for i in place['evidence']))
