from __future__ import annotations

import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts.metrics import monitor_surveillance_heartbeat as heartbeat
from scripts.metrics.monitor_surveillance_heartbeat import (
    INCIDENT_MARKER,
    SURVEILLANCE_MARKER,
    batch_id_for,
    comment_has_batch,
    incident_body,
    rome_today,
)


ROOT = Path(__file__).resolve().parents[1]


class SurveillanceHeartbeatTests(unittest.TestCase):
    def test_batch_id_is_date_stable(self) -> None:
        self.assertEqual(batch_id_for(rome_today(datetime(2026, 9, 5, 10, tzinfo=timezone.utc))), "ACADEMIC-2026-09-05")

    def test_comment_requires_governed_marker_and_exact_batch(self) -> None:
        body = f'''Daily surveillance batch ACADEMIC-2026-09-05: completed.\n\n{SURVEILLANCE_MARKER}\n```json\n{{"batch_id":"ACADEMIC-2026-09-05"}}\n```'''
        self.assertFalse(comment_has_batch(body, "ACADEMIC-2026-09-05"))  # Incomplete JSON is not a valid run.
        self.assertFalse(comment_has_batch(body, "ACADEMIC-2026-09-04"))
        self.assertFalse(comment_has_batch('{"batch_id":"ACADEMIC-2026-09-05"}', "ACADEMIC-2026-09-05"))

    def test_incident_explicitly_refuses_scientific_interpretation(self) -> None:
        body = incident_body("ACADEMIC-2026-09-05", datetime(2026, 9, 5, 12, tzinfo=timezone.utc))
        self.assertIn(INCIDENT_MARKER, body)
        self.assertIn("not** a zero-result", body)
        self.assertIn("not** a failed source", body)
        self.assertIn("not** evidence for scientific saturation", body)
        self.assertIn("Do not invent or backfill", body)
        self.assertIn("Living review infiltrazione", body)
        self.assertIn("08:00–20:00 and 20:00–08:00", body)
        self.assertNotIn("Daily AML & CI Research", body)

    def test_exact_terminal_closes_current_incident_despite_older_gaps(self):
        day = date(2026, 12, 11)
        now = datetime(2026, 12, 12, 6, 20, tzinfo=timezone.utc)
        for status in ("completed", "partial", "failed"):
            run = {"batch_id": batch_id_for(day), "run_date": day.isoformat(), "status": status}
            with self.subTest(status=status), \
                    patch.object(heartbeat, "fetch_validated_runs", return_value=[run]), \
                    patch.object(heartbeat, "find_open_incident", return_value={"number": 45}), \
                    patch.object(heartbeat, "api_request") as write:
                result = heartbeat.reconcile("owner/repo", 30, "token", day, now=now)
                self.assertEqual(result, "recovered:ACADEMIC-2026-12-11")
                write.assert_called_once_with("/repos/owner/repo/issues/45", "token",
                                              method="PATCH", payload={"state": "closed"})

    def test_missing_heartbeat_names_only_checked_date_and_never_writes_ledger(self):
        day = date(2026, 12, 11)
        now = datetime(2026, 12, 12, 6, 20, tzinfo=timezone.utc)
        runs = [{"batch_id": batch_id_for(day) + "-EXTRA-123456abcdef"},
                {"batch_id": "ACADEMIC-2026-12-12"}]
        with patch.object(heartbeat, "fetch_validated_runs", return_value=runs), \
                patch.object(heartbeat, "find_open_incident", return_value=None), \
                patch.object(heartbeat, "api_request") as write:
            result = heartbeat.reconcile("owner/repo", 30, "token", day, now=now)
        self.assertEqual(result, "opened:ACADEMIC-2026-12-11")
        self.assertEqual(write.call_count, 1)
        self.assertEqual(write.call_args.args[0], "/repos/owner/repo/issues")
        body = write.call_args.kwargs["payload"]["body"]
        self.assertIn(batch_id_for(day), body)
        self.assertNotIn("ACADEMIC-2026-12-12", body)
        self.assertNotIn("2026-09-09", body)

    def test_no_live_alert_for_open_rome_date_or_historical_override(self):
        # Already 12 December locally, although the UTC date is still the 11th.
        now = datetime(2026, 12, 11, 23, 10, tzinfo=timezone.utc)
        with patch.object(heartbeat, "fetch_validated_runs") as fetch, \
                patch.object(heartbeat, "api_request") as api:
            result = heartbeat.reconcile("owner/repo", 30, "token", date(2026, 12, 12), now=now)
            self.assertEqual(result, "not_due:ACADEMIC-2026-12-12")
            with self.assertRaisesRegex(ValueError, "dry-run"):
                heartbeat.reconcile("owner/repo", 30, "token", date(2026, 12, 10), now=now)
            fetch.assert_not_called()
            api.assert_not_called()

    def test_reader_failure_never_creates_a_missing_heartbeat(self):
        with patch.object(heartbeat, "fetch_validated_runs", side_effect=ValueError("validation")), \
                patch.object(heartbeat, "api_request") as api:
            with self.assertRaisesRegex(ValueError, "validation"):
                heartbeat.reconcile("owner/repo", 30, "token", date(2026, 12, 11),
                                    now=datetime(2026, 12, 12, 7, tzinfo=timezone.utc))
            api.assert_not_called()

    def test_workflow_is_issue_only_and_checks_before_archive_deploy(self) -> None:
        workflow = (ROOT / ".github/workflows/surveillance-heartbeat.yml").read_text(encoding="utf-8")
        archive_workflow = (ROOT / ".github/workflows/archive.yml").read_text(encoding="utf-8")
        self.assertIn('cron: "20 6 * * *"', workflow)
        self.assertIn('cron: "30 6 * * *"', archive_workflow)
        self.assertIn("contents: read", workflow)
        self.assertIn("issues: write", workflow)
        self.assertNotIn("contents: write", workflow)
        self.assertIn("monitor_surveillance_heartbeat.py", workflow)


if __name__ == "__main__":
    unittest.main()
