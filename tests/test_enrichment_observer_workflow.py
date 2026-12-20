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
        self.assertIn("always() && (github.event_name != 'schedule' ||", source)
        self.assertIn(f"steps.probe.outcome == 'success' && github.event.schedule == '{scans}'", source)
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
