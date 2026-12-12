"""Private F3 client and contract regressions. Use synthetic data and no network."""
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from scripts.enrichment import assessment_comparison as client

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = 'CAND-FIXTURE-1'
COMMIT = 'f' * 40


class ComparisonContractTests(unittest.TestCase):
    def test_assessment_comparison_protocol_is_mapped_to_existing_profile_concepts(self):
        profile = json.loads((ROOT / 'ontology/cile-review-profile.yaml').read_text())
        module = json.loads((ROOT / 'ontology/modules/assessment-comparison.json').read_text())
        self.assertEqual(module['profile_version'], profile['version'])
        self.assertEqual(module['protocols'], [client.REFERENCE_PROTOCOL, client.COMPARISON_PROTOCOL])
        self.assertLessEqual(set(module['classes'].values()), set(profile['classes']))
        self.assertLessEqual(set(module['identity'].values()), set(profile['slots']))
        self.assertNotIn('public', module['storage'].lower().split('never')[0])

    def test_assessment_comparison_checkpoint_protocols_match_runtime_source(self):
        source = (ROOT / 'curator-app/src/calibration-development-checkpoint.js').read_text()
        for protocol in (client.REFERENCE_PROTOCOL, client.COMPARISON_PROTOCOL):
            self.assertIn(protocol, source)


class ComparisonClientTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.root / 'source'
        self.reference = self.root / 'reference'
        self.key = self.root / 'key'
        self.packet = self.root / 'comparison'
        self.result = self.root / 'result'
        self.stdout = self.enterContext(redirect_stdout(io.StringIO()))
        self.store = {}
        self.events = []
        self.enterContext(patch.object(client, 'call', side_effect=self.call))
        self.enterContext(patch.object(client, 'public_get', side_effect=self.public_get))
        record = {'id': CANDIDATE, 'title': 'Synthetic study', 'doi': '', 'sourceLinks': []}
        self.projection = {'schema_version': 1, 'projection_version': 'CILE-PUBLIC-RESEARCH-1',
                           'candidate': record, 'availability': 'available',
                           'research': {'source_coverage': 'full_text', 'assessment_state': 'unreviewed_proposal'}}
        binding = {'target_id': client.target_id(CANDIDATE), 'input_sha256': client.sha(record)}
        text = 'PRIVATE_SOURCE'
        self.current = {'status': 'source_ready', 'target': {**binding, 'record_id': CANDIDATE},
                        'sources': [{**binding, 'source_id': 's', 'evidence_kind': 'full_text', 'text': text,
                                     'content_sha256': client.sha(text.encode()), 'version_label': 'v1'}]}
        missing = {'status': 'not_reported', 'value': None, 'origin': 'source', 'evidence_span_ids': []}
        rationale = {'status': 'reported', 'value': 'PRIVATE_RATIONALE', 'origin': 'analyst',
                     'evidence_span_ids': ['span']}
        self.assessment = {
            **binding, 'schema_version': 1, 'protocol_version': 'CILE-ENRICH-1', 'codebook_version': '1.0.0',
            'generated_by': {'agent': 'independent-reference:fixture', 'model': 'fixture', 'prompt_sha256': 'd' * 64},
            'source_ids': ['s'], 'source_coverage': 'full_text',
            'spans': [{'id': 'span', 'source_id': 's', 'start_offset': 0, 'end_offset': 1, 'locator': 'page 1'}],
            'summary': missing, 'contribution': missing, 'research_question': missing,
            'infiltration_definition': missing, 'infiltration_operationalisation': missing,
            'authors_limitations': missing, 'analyst_limitations': missing,
            'studies': [], 'datasets': [], 'analyses': [], 'variable_uses': [], 'findings': [],
            'framework': {'status': 'outside_framework', 'rationale': rationale,
                          'primary': None, 'secondary': [], 'alternative': None},
        }
        client.private_write(self.result, {
            'assessor': {'agent': 'comparison', 'model': 'fixture', 'prompt_sha256': 'b' * 64},
            'source_fidelity': 'partial', 'omissions': 'material', 'classification_agreement': 'disagree',
            'field_accuracy': 'uncertain', 'mandatory_disagreement_paths': ['summary'],
            'optional_disagreement_paths': [], 'compared_at': '2026-09-15T17:45:00Z'})

    def call(self, operation, *, expected_commit, target_id=None, checkpoint=None):
        self.assertEqual(expected_commit, COMMIT)
        if operation == 'packet':
            self.assertEqual(target_id, client.target_id(CANDIDATE))
            self.events.append('source')
            return deepcopy(self.current)
        stage = checkpoint['stage']
        if operation == 'development-checkpoint-put':
            self.events.append('put-' + stage)
            self.assertEqual(self.store.setdefault(stage, deepcopy(checkpoint)), checkpoint)
            return {'status': 'stored'}
        self.assertEqual(operation, 'development-checkpoint-get')
        self.events.append('get-' + stage)
        # Return by stage alone to test the client's independent identity checks.
        if stage not in self.store:
            return {'status': 'missing'}
        return {'status': 'found', 'checkpoint': deepcopy(self.store[stage])}

    def public_get(self, url):
        self.assertTrue(url.endswith('?id=' + CANDIDATE))
        self.events.append('projection')
        return {**deepcopy(self.projection), 'revision': client.sha(self.projection)}

    def invoke(self, command, *args):
        parsed = client.parser().parse_args([command, '--candidate-id', CANDIDATE, '--expected-commit', COMMIT,
                                             *map(str, args)])
        parsed.func(parsed)

    def prepare_reference(self):
        self.invoke('source-packet', '--output', self.source)
        client.private_write(self.reference, self.assessment)
        self.invoke('persist-reference', '--packet', self.source, '--assessment', self.reference,
                    '--identity-output', self.key)

    def prepare_packet(self):
        self.prepare_reference()
        self.invoke('comparison-packet', '--reference-identity', self.key, '--output', self.packet)

    def persist(self):
        self.invoke('persist-comparison', '--packet', self.packet, '--comparison', self.result)

    def test_private_flow_orders_readback_before_projection_and_does_not_claim_acceptance(self):
        self.prepare_packet()
        self.assertLess(self.events.index('get-reference'), self.events.index('projection'))
        self.events.clear()
        self.persist()
        self.assertEqual(self.events, ['get-reference', 'source', 'projection', 'put-comparison',
                                       'get-comparison', 'source', 'projection'])
        receipt = json.loads(self.stdout.getvalue().splitlines()[-1])
        self.assertEqual(receipt['assessment_frontier'], 'F3')
        self.assertFalse(receipt['scientific_validation'] or receipt['assessment_completed'])
        self.assertNotIn('PRIVATE_', self.stdout.getvalue())
        for path in (self.source, self.key, self.packet):
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.store['comparison']['output']['comparison']['omissions'], 'material')

    def test_no_current_reference_means_no_proposal_access_or_write(self):
        self.prepare_packet()
        self.store.clear()
        self.events.clear()
        with self.assertRaisesRegex(RuntimeError, 'reference_checkpoint_required'):
            self.persist()
        self.assertEqual(self.events, ['get-reference'])

    def test_source_can_change_before_comparison_packet(self):
        self.prepare_reference()
        self.current['sources'][0]['version_label'] = 'v2'
        with self.assertRaisesRegex(RuntimeError, 'reference_source_packet_stale'):
            self.invoke('comparison-packet', '--reference-identity', self.key, '--output', self.packet)
        self.assertNotIn('projection', self.events)
        self.assertFalse(self.packet.exists())

    def test_source_input_and_bytes_rechecked_before_write(self):
        self.prepare_packet()
        for field, key in [('target', 'input_sha256'), ('sources', 'text'), ('sources', 'version_label')]:
            row = self.current['target'] if field == 'target' else self.current['sources'][0]
            with self.subTest(key=key), patch.dict(row, {key: 'changed'}):
                with self.assertRaisesRegex(RuntimeError, 'reference_source_packet_stale|source_integrity_failure'):
                    self.persist()
        self.assertNotIn('comparison', self.store)

    def test_unpersisted_or_rehashed_local_reference_and_modified_projection_rejected(self):
        self.prepare_packet()
        original = json.loads(self.packet.read_text())
        for attack in ('absent', 'tampered', 'rehashed', 'projection'):
            data = deepcopy(original)
            if attack == 'absent':
                del data['reference_assessment']
            elif attack == 'projection':
                data['proposal_projection']['research']['source_coverage'] = 'abstract_only'
            else:
                data['reference_assessment']['framework']['rationale']['value'] = 'changed'
                if attack == 'rehashed':
                    data['reference_sha256'] = client.sha(data['reference_assessment'])
            client.private_write(self.packet, data)
            with self.subTest(attack=attack), self.assertRaises(RuntimeError):
                self.persist()
        self.assertNotIn('comparison', self.store)

    def test_verified_candidate_revision_and_full_text_required(self):
        self.prepare_packet()
        for part, key, value in [('candidate', 'id', 'CAND-OTHER'), ('candidate', 'title', 'other'),
                                 ('research', 'source_coverage', 'abstract_only'), ('research', 'updated_at', 'later')]:
            with self.subTest(key=key), patch.dict(self.projection[part], {key: value}):
                with self.assertRaisesRegex(RuntimeError, 'projection_stale|projection_unavailable|candidate_mismatch'):
                    self.persist()
        with patch.object(client, 'public_get', return_value={**self.projection, 'revision': 'a' * 64}):
            with self.assertRaisesRegex(RuntimeError, 'comparison_proposal_integrity_failure'):
                self.persist()
        self.assertNotIn('comparison', self.store)

    def test_source_or_checkpoint_drift_during_write_prevents_f3_receipt(self):
        self.prepare_packet()
        for drift in ('source', 'checkpoint', 'projection'):
            def changing_service(*args, **kwargs):
                response = self.call(*args, **kwargs)
                if self.events[-1] == 'get-comparison':
                    if drift == 'source':
                        self.current['sources'][0]['version_label'] = 'later'
                    elif drift == 'checkpoint':
                        response['checkpoint']['request_sha256'] = 'c' * 64
                    else:
                        self.projection['research']['updated_at'] = 'later'
                return response
            with self.subTest(drift=drift), patch.object(client, 'call', side_effect=changing_service):
                with self.assertRaisesRegex(RuntimeError, 'stale|readback_failed'):
                    self.persist()
            self.current['sources'][0]['version_label'] = 'v1'
            self.projection['research'].pop('updated_at', None)
            self.assertNotIn('assessment_frontier', self.stdout.getvalue())

    def test_reference_requires_fingerprint_and_source_validated_spans(self):
        for key in ('model', 'prompt_sha256'):
            with self.subTest(key=key), patch.dict(self.assessment['generated_by'], {key: None}):
                with self.assertRaisesRegex(RuntimeError, 'reference_assessor_fingerprint_required'):
                    self.prepare_reference()
        self.assessment['spans'][0]['end_offset'] = 9999
        with self.assertRaisesRegex(RuntimeError, 'reference_assessment_native_validation_failed'):
            self.prepare_reference()
        self.assertEqual(self.store, {})
