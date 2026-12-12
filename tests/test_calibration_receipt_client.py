"""Offline tests of the signed reference to a human-reviewed calibration PR."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
import hashlib
import hmac
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts.enrichment import service_client as client

OPERATION = 'calibration-approval'
COMMIT = 'a' * 40
CALIBRATION = 'synthetic-only-01'
KEY = 'synthetic-key-for-offline-tests-only'


class CalibrationReceiptClientTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(client.os, 'environ', {'CURATOR_SESSION_SECRET': KEY}))
        stack.enter_context(patch.object(client, 'urlopen', side_effect=AssertionError('unexpected version lookup')))
        self.open = stack.enter_context(patch.object(client._PRIVATE_HTTP, 'open'))

    def response(self, data, status=201):
        response = io.BytesIO(json.dumps(data).encode())
        response.status = status
        self.open.return_value = response

    def submit(self, **overrides):
        arguments = dict(expected_commit=COMMIT, calibration_id=CALIBRATION, pr_number=81)
        return client.call(OPERATION, **{**arguments, **overrides})

    def test_only_the_pr_reference_and_deployment_are_signed(self):
        receipt = {'calibration_id': CALIBRATION, 'replayed': False}
        self.response(receipt)
        self.assertEqual(self.submit(), receipt)
        self.open.assert_called_once()
        request = self.open.call_args.args[0]
        self.assertEqual(request.full_url, client.ORIGIN + '/api/paper-enrichment-machine')
        self.assertEqual(request.get_method(), 'POST')
        self.assertEqual(json.loads(request.data), dict(operation=OPERATION, expected_commit=COMMIT,
                                                        calibration_id=CALIBRATION, pr_number=81))
        timestamp = request.get_header('X-enrichment-timestamp')
        nonce = request.get_header('X-enrichment-nonce')
        derived = hmac.new(KEY.encode(), client.DOMAIN.encode(), hashlib.sha256).digest()
        message = f'{client.DOMAIN}\n{timestamp}\n{nonce}\n'.encode() + request.data
        self.assertEqual(request.get_header('X-enrichment-signature'),
                         hmac.new(derived, message, hashlib.sha256).hexdigest())
        self.assertFalse(request.has_header('Authorization'))

    def test_cli_replay_is_explicit_and_receipt_stays_private(self):
        receipt = {'calibration_id': CALIBRATION, 'replayed': True}
        self.response(receipt)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'receipt.json'
            argv = ['service', OPERATION, '--calibration-id', CALIBRATION, '--pr-number', '81',
                    '--expected-commit', COMMIT, '--output', str(path)]
            with patch('sys.argv', argv), redirect_stdout(io.StringIO()) as output:
                client.main()
            self.assertEqual(json.loads(path.read_text()), receipt)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(output.getvalue()),
                             {'operation': OPERATION, 'replayed': True, 'private_output_written': True})
            self.assertEqual(json.loads(self.open.call_args.args[0].data)['pr_number'], 81)

    def test_cli_reports_a_new_receipt_without_printing_the_identifier(self):
        self.response({'calibration_id': CALIBRATION, 'replayed': False})
        argv = ['service', OPERATION, '--calibration-id', CALIBRATION, '--pr-number', '81',
                '--expected-commit', COMMIT]
        with patch('sys.argv', argv), redirect_stdout(io.StringIO()) as output:
            client.main()
        self.assertEqual(json.loads(output.getvalue()),
                         {'operation': OPERATION, 'replayed': False, 'private_output_written': False})

    def test_invalid_or_mixed_inputs_are_rejected_before_signing(self):
        for field, values in {
            'calibration_id': [None, 5, 'short', 'x' * 101, 'wrong/path', 'wrong_id', 'linebreak\n'],
            'pr_number': [None, True, 0, -1, 1.0, '81', 2**53],
            'expected_commit': [None, 'z' * 40, 'b' * 39],
            'proposal': [{}], 'run_key': ['manual'], 'target_id': ['candidate'], 'source': [{}],
            'document': [{}], 'document_id': ['document'], 'bibliography': [{}],
            'checkpoint': [{}], 'ingress': [{}],
        }.items():
            for value in values:
                with self.subTest(field=field, value=value), self.assertRaisesRegex(RuntimeError, '^invalid_'):
                    self.submit(**{field: value})
        with self.assertRaisesRegex(RuntimeError, 'unexpected_calibration_reference'):
            client.call('status', expected_commit=COMMIT, pr_number=81)
        self.open.assert_not_called()

    def test_cli_rejects_missing_or_incompatible_arguments_before_reading_input(self):
        reference = ['--calibration-id', CALIBRATION, '--pr-number', '81']
        for args in ([OPERATION], [OPERATION, *reference[:2]], [OPERATION, *reference[2:]],
                     [OPERATION, *reference, '--input', 'never-read.json'],
                     [OPERATION, *reference, '--target-id', 'candidate'], ['activate', *reference]):
            with self.subTest(args=args), patch('sys.argv', ['service', *args]), redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as result:
                    client.main()
                self.assertEqual(result.exception.code, 2)
        self.open.assert_not_called()

    def test_missing_signing_key_does_not_send_a_request(self):
        with patch.object(client.os, 'environ', {}), self.assertRaisesRegex(RuntimeError, 'service_credential_unavailable'):
            self.submit()
        self.open.assert_not_called()

    def test_unverified_review_cannot_be_reported_as_success(self):
        code = 'exact_head_human_approval_required'
        body = io.BytesIO(json.dumps({'error_code': code, 'detail': 'PRIVATE'}).encode())
        self.open.side_effect = HTTPError(client.ORIGIN, 500, 'Denied', {}, body)
        with self.assertRaisesRegex(RuntimeError, '^enrichment_service_http_500:' + code + '$'):
            self.submit()
        self.open.assert_called_once()

    def test_ambiguous_mismatched_and_overbroad_receipts_fail_closed(self):
        expected = {'calibration_id': CALIBRATION, 'replayed': False}
        for status, data in [(202, expected), (201, None), (201, {}), (201, {'calibration_id': CALIBRATION}),
                             (201, {**expected, 'calibration_id': 'another-reference'}),
                             (201, {**expected, 'replayed': 0}), (201, {**expected, 'human_login': 'PRIVATE'})]:
            with self.subTest(status=status, data=data), self.assertRaisesRegex(RuntimeError, '^invalid_calibration_receipt'):
                self.response(data, status)
                self.submit()
