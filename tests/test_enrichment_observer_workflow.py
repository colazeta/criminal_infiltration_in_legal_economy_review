"""Observer workflow contracts; no private service calls in these tests."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]

class EnrichmentObserverWorkflowTests(unittest.TestCase):
    def test_separate_observer_is_read_only_and_never_runs_a_model(self):
        source = (ROOT / '.github/workflows/enrichment-observer.yml').read_text()
        self.assertIn('check(current_commit(), activate=False)', source)
        self.assertIn('contents: read', source)
        self.assertIn('persist-credentials: false', source)
        self.assertNotIn('activate=True', source)
        self.assertNotIn('service_client.py run', source)
        self.assertNotIn('scripts.enrichment.pilot', source)
        self.assertNotIn('cloudflare_api_token', source.lower())
        self.assertNotIn('upload-artifact', source)

    def test_observer_follows_minute40_without_becoming_the_work_queue(self):
        source = (ROOT / '.github/workflows/enrichment-observer.yml').read_text()
        scans = '45 0,6,12,18 * * *'
        self.assertEqual(source.count('cron: '), 2)
        self.assertIn(f"cron: '{scans}'", source)
        self.assertIn("cron: '45 1-5,7-11,13-17,19-23 * * *'", source)
        self.assertIn("steps.probe.outcome == 'success' &&", source)
        self.assertIn(f"github.event_name == 'push' || github.event.schedule == '{scans}'", source)
        self.assertIn("steps.probe.outputs.verified_commit", source)
        self.assertIn("result = check(commit)", source)
        self.assertIn("always() && steps.checkout.outcome == 'success'", source)
        self.assertIn("python3 -m scripts.curation.calibration_packets", source)
        self.assertIn('cancel-in-progress: false', source)
        self.assertIn("github.ref == 'refs/heads/main'", source)
        self.assertIn('head_repository.full_name == github.repository', source)
        self.assertIn('enrichment_schedule_watermark_stalled', source)
        self.assertIn("execution_health(state['scheduling'], now)", source)
        self.assertIn("raise SystemExit(health['error_code'])", source)
        self.assertIn("- 'scripts/metrics/enrichment_execution_health.py'", source)
        self.assertIn("github.event_name == 'workflow_dispatch' || github.event_name == 'workflow_run'", source)
        readiness = (ROOT / '.github/workflows/enrichment-readiness.yml').read_text()
        self.assertNotIn('  schedule:', readiness)

    def test_throttle_is_not_retried_or_logged_verbatim(self):
        from unittest.mock import patch
        from urllib.error import HTTPError
        from scripts.metrics import observer_version as observer
        for delay, expected in [('120', '120'), ('unsafe-content', 'unknown')]:
            err = HTTPError('url', 429, 'private', {'Retry-After': delay}, None)
            with patch.object(observer, 'read_version', side_effect=err) as read:
                with self.assertRaises(RuntimeError) as caught:
                    observer.current_commit()
                self.assertEqual(str(caught.exception),
                                 'observer_version_http_429 retry_after_seconds='+expected)
                read.assert_called_once_with()

    def test_version_is_validated_each_time(self):
        from unittest.mock import patch
        from scripts.metrics import observer_version as observer
        with patch.object(observer, 'read_version', side_effect=['a'*40, 'b'*40, 'z'*40]):
            self.assertEqual(observer.current_commit(), 'a'*40)
            self.assertEqual(observer.current_commit(), 'b'*40)
            with self.assertRaises(RuntimeError):
                observer.current_commit()
