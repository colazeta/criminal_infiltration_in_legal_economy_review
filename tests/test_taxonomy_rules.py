"""Synthetic release and decision-boundary tests. No cases count towards calibration."""
import csv
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from scripts.curation import build_paper_register, build_paper_support, build_paper_taxonomy as builder
from scripts.curation.taxonomy_rules import classify


ENTRY = 'This paper examines why criminal groups infiltrate public procurement markets.'
PROFILE = 'The study compares the financial ratios of known Mafia firms with those of unconnected firms.'
COURSE = 'The research estimates the survival of Mafia firms after confiscation.'
SPILLOVER = 'The article measures the spillovers on competitors of Mafia firms after seizure.'


class ReadingRulesTests(unittest.TestCase):
    def test_six_distinct_contributions_with_sentence_locators(self):
        cases = {
            'aetiology': (ENTRY, [1]),
            'diagnosis': (PROFILE, [1]),
            'screening': ('The article tests a classifier of Mafia infiltration in municipal firms. '
                          'It reports detection on held-out firms.', [1, 2]),
            'therapy': ('The study evaluates judicial administration to protect business continuity '
                        'in Mafia-controlled companies.', [1]),
            'prognosis': (COURSE, [1]),
            'prevention': ('The study evaluates due diligence to prevent Mafia entry into lawful companies.', [1]),
        }
        codebook = json.loads((builder.ROOT / 'ontology/vocabularies/clinical-contribution.json').read_text())
        self.assertEqual(set(cases), {entry['code'] for entry in codebook['categories']})
        self.assertEqual(builder.CODEBOOK, codebook['version'])
        for code, (text, locators) in cases.items():
            with self.subTest(code=code):
                status, primary, secondary, why, evidence, review = classify(text)
                self.assertEqual((status, primary, secondary, evidence, review),
                                 ('proposed', code, [], locators, 'routine'))
                self.assertTrue(why.strip())

    def test_italian_evidence_and_diacritics(self):
        summary = ('Il contesto è quello italiano. Lo studio analizza i meccanismi di infiltrazione '
                   'della criminalità organizzata nelle imprese.')
        self.assertEqual(classify(summary)[1:3], ('aetiology', []))
        self.assertEqual(classify(summary)[4], [2])

    def test_secondary_needs_separate_explicit_analysis(self):
        secondary = 'It also examines the survival of those firms after confiscation.'
        outcome = classify(PROFILE + ' ' + secondary)
        self.assertEqual(outcome[:3], ('proposed', 'diagnosis', ['prognosis']))
        self.assertEqual(outcome[4], [1, 2])
        for claim in [PROFILE + ' ' + COURSE, PROFILE + ' ' + SPILLOVER]:
            with self.subTest(claim=claim):
                outcome = classify(claim)
                self.assertEqual(outcome[:3], ('conflict', None, []))
                self.assertEqual(outcome[4:], ([1, 2], 'exception'))

    def test_known_cases_and_policy_recommendations_do_not_imply_screening(self):
        text = PROFILE + ' Future research should test a classifier of Mafia infiltration in unseen firms.'
        outcome = classify(text)
        self.assertEqual(outcome[:3], ('proposed', 'diagnosis', []))
        self.assertEqual(outcome[4], [1])

    def test_outside_framework_and_missing_evidence_are_distinct(self):
        outcome = classify(SPILLOVER)
        self.assertEqual(outcome[:3], ('outside_framework', None, []))
        self.assertEqual(outcome[4], [1])
        for text in [
            'The review covers Mafia infiltration of firms. It reports screening of articles and abstracts.',
            'The study develops a prediction model of Mafia infiltration in firms.',
            'The paper does not assess the survival of Mafia firms after confiscation.',
            'The paper studies the use of machine learning to classify research on Mafia infiltration '
            'in firms using unseen abstracts.',
            'The paper tests a classifier of Mafia infiltration in firms. Out-of-sample validation remains necessary.',
            'The paper evaluates a preventive policy for companies exposed to organised crime. '
            'It has yet to test whether the policy can reduce vulnerability.',
        ]:
            with self.subTest(text=text):
                outcome = classify(text)
                self.assertEqual(outcome[:3], ('insufficient_evidence', None, []))
                self.assertEqual(outcome[4:], ([], 'await_source'))


class TaxonomyReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.curation = self.root / 'data/curation'
        self.curation.mkdir(parents=True)
        self.queue = []
        self.aids = []

    def add(self, text, **fields):
        number = len(self.queue) + 1
        candidate = f'CAND-EXAMPLE-{number:03d}'
        row = dict(candidate_id=candidate, title=ENTRY, authors='A', year='2021', venue='Venue', doi='',
                   source_links='https://example.org/article', verification_status='metadata_verified',
                   current_status='pending', materialised_at='2026-09-11', topic_code='',
                   possible_duplicate='', metadata_conflict='', intake_reason='PRIVATE_SENTINEL')
        row.update(fields)
        self.queue.append(row)
        if text:
            self.aids.append(dict(candidateId=candidate, kind='verified_abstract_source',
                                  sourceLabel='Publisher', sourceUrl=f'https://example.org/{number}',
                                  synopsis=text, checkedAt='2026-09-11'))

    def save(self):
        with (self.curation / 'review_queue.csv').open('w', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=self.queue[0].keys())
            writer.writeheader()
            writer.writerows(self.queue)
        (self.curation / 'reading_aids.json').write_text(json.dumps({'schemaVersion': 1, 'records': self.aids}))

    def test_evidence_threshold_and_no_title_fallback(self):
        self.add(None)
        for override in [
            dict(kind='review_synopsis'), dict(kind='metadata_warning'), dict(sourceUrl='http://example.org'),
            dict(sourceUrl='https://example.org/?token=secret'), dict(sourceLabel=''), dict(checkedAt='2026-02-31'),
            dict(synopsis='Too short.'),
        ]:
            self.add(PROFILE)
            self.aids[-1].update(override)
        self.save()
        for row in builder.build_payload(self.root)['records']:
            self.assertEqual((row['status'], row['primary'], row['review'], row['evidence']),
                             ('unavailable', None, 'await_source', []))

    def test_duplicate_text_and_metadata_flags_do_not_assign_classes(self):
        self.add(ENTRY)
        self.add(ENTRY.upper().replace(' ', '   '))
        self.add(PROFILE, possible_duplicate='CAND-OTHER')
        self.add(SPILLOVER, metadata_conflict='PRIVATE_CONFLICT')
        self.save()
        payload = builder.build_payload(self.root)
        for row in payload['records']:
            self.assertEqual((row['status'], row['review'], row['evidence']), ('conflict', 'exception', []))
            self.assertEqual((row['primary'], row['secondary']), (None, []))
        self.assertNotIn('PRIVATE_', json.dumps(payload))

    def test_preexisting_decisions_are_not_reclassified(self):
        self.add(PROFILE, topic_code='existing')
        self.add(ENTRY, current_status='screened_not_eligible')
        self.save()
        original = (self.curation / 'review_queue.csv').read_bytes()
        for row in builder.build_payload(self.root)['records']:
            self.assertEqual((row['primary'], row['secondary']), (None, []))
        self.assertEqual((self.curation / 'review_queue.csv').read_bytes(), original)

    def test_input_hash_covers_bibliography_and_evidence_without_exporting_text(self):
        self.add(PROFILE)
        self.save()
        register = build_paper_register.build_payload(self.root)
        support = build_paper_support.build_payload(self.root, register)
        record = register['records'][0]
        aid = support['records'][0]['readingAid']
        expected = json.dumps({'record': record, 'readingAid': aid},
                              sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
        first = builder.build_payload(self.root, register, support)['records'][0]
        self.assertEqual(set(first), builder.FIELDS)
        self.assertEqual(first['inputSha256'], hashlib.sha256(expected).hexdigest())
        self.assertEqual(first['primary'], 'diagnosis')
        self.assertNotIn(PROFILE, json.dumps(first))
        aid['checkedAt'] = '2026-10-12'
        second = builder.build_payload(self.root, register, support)['records'][0]
        self.assertNotEqual(first['inputSha256'], second['inputSha256'])
        record['title'] = 'Different version'
        with self.assertRaises(ValueError):
            builder.build_payload(self.root, register, support)
        support['records'][0]['bibliography']['title'] = record['title']
        third = builder.build_payload(self.root, register, support)['records'][0]
        self.assertNotEqual(second['inputSha256'], third['inputSha256'])

    def test_candidate_set_must_be_exact_and_unambiguous(self):
        self.add(PROFILE)
        self.save()
        register = build_paper_register.build_payload(self.root)
        support = build_paper_support.build_payload(self.root, register)
        support['records'][0]['id'] = 'CAND-OTHER'
        with self.assertRaises(ValueError):
            builder.build_payload(self.root, register, support)
        support['records'] *= 2
        with self.assertRaises(ValueError):
            builder.build_payload(self.root, register, support)

    def test_sampling_per_stratum_is_deterministic_under_reordering(self):
        for i in range(11):
            self.add(PROFILE + f' Sample region {i}.')
        self.add(ENTRY)
        self.add(SPILLOVER)
        self.add(None)
        self.save()
        first = builder.build_payload(self.root)
        self.queue.reverse()
        self.aids.reverse()
        self.save()
        self.assertEqual(first, builder.build_payload(self.root))
        for group, n in [('diagnosis', 2), ('aetiology', 1), ('outside_framework', 1), ('unavailable', 0)]:
            subset = [r for r in first['records'] if (r['primary'] or r['status']) == group]
            sample = sorted(r['inputSha256'] for r in subset if r['review'] == 'sample')
            self.assertEqual(len(sample), n)
            self.assertEqual(sample, sorted(r['inputSha256'] for r in subset)[:n])
