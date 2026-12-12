"""Public exploration must preserve the separate meanings of country and class."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from scripts.curation.verify_published_register import atlas_affiliation_coverage
from scripts.metrics import atlas_affiliations
from scripts.ontology import validate_ontology as ontology

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / 'ontology/modules/research-atlas.json'


class AtlasMappingTests(unittest.TestCase):
    def setUp(self):
        self.profile = ontology.load_json(ontology.PROFILE_PATH)

    def test_profile_and_aggregate_semantics_without_generated_site_files(self):
        read = ontology.load_json

        def tracked(path):
            self.assertNotIn(path.name, {'atlas-places.json', 'paper-taxonomy.json', 'paper-support.json'})
            return read(path)

        with patch.object(ontology, 'load_json', tracked):
            ontology.check_research_atlas_contract(self.profile)

    def test_territories_cannot_be_substituted_for_study_geography_or_affiliations(self):
        read = ontology.load_json
        for keys, value in (
            (('scientific_study_geography',), True),
            (('canonical_identity',), True),
            (('scientific_decision',), True),
            (('places', 'place', 'country'), 'extraction_geography'),
            (('affiliations', 'institution', 'country'), 'schema:spatialCoverage'),
            (('affiliations', 'record', 'institutions'), 'schema:spatialCoverage'),
            (('places', 'record', 'unmapped_field'), 'schema:name'),
        ):
            module = read(MODULE)
            part = module
            for key in keys[:-1]:
                part = part[key]
            part[keys[-1]] = value

            def altered(path):
                return module if path == MODULE else read(path)

            with self.subTest(field=keys), patch.object(ontology, 'load_json', altered):
                with self.assertRaisesRegex(ontology.OntologyError, 'research_atlas_'):
                    ontology.check_research_atlas_contract(self.profile)

    def test_affiliation_receipt_joins_only_current_unambiguous_versions(self):
        record = dict(id='CAND-A', title='Fixture', authors='', year=2025, venue='', doi='10.1000/a',
                      sourceLinks=[], metadataStatus='metadata_partial', reviewStatus='pending',
                      accessStatus='unknown', registeredAt='2026-10-10', topicCode='')
        other = dict(record, id='CAND-B', doi='10.1000/b')
        institutions = [
            dict(id='I1', name='School A', type='education', country='US'),
            dict(id='I2', name='School B', type='education', country='US'),
            dict(id='I3', name='Institute C', type='other', country=None),
        ]
        row = atlas_affiliations.outcome(record, 'matched', atlas_affiliations.API + 'W1', institutions)
        snapshot = json.dumps(dict(schemaVersion=1, checkedAt='2026-12-12', records=[row])).encode()

        def receipt(*rows):
            return atlas_affiliation_coverage(snapshot, dict(schemaVersion=1, records=list(rows)))

        result = receipt(record, other)
        self.assertEqual(result['current_matched_records'], 1)
        self.assertEqual(result['distinct_countries'], 1)
        self.assertEqual(result['distinct_institutions'], 3)
        self.assertEqual(result['distinct_education_institutions'], 2)
        self.assertEqual(result['records_with_education'], 1)
        self.assertEqual(result['records_with_multiple_countries'], 0)
        institutions[2]['country'] = 'CA'
        snapshot = json.dumps(dict(schemaVersion=1, checkedAt='2026-12-12', records=[row])).encode()
        self.assertEqual(receipt(record)['records_with_multiple_countries'], 1)
        for rows in ([other], [dict(record, title='New version')], [record, dict(other, doi='10.1000/A')]):
            with self.subTest(rows=rows):
                check = receipt(*rows)
                self.assertEqual(check['snapshot_records'], 1)
                self.assertEqual(check['current_matched_records'], 0)
                self.assertEqual(check['distinct_countries'], 0)
                self.assertEqual(check['distinct_institutions'], 0)
