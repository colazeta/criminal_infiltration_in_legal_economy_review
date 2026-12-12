import csv
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from scripts.metrics import review_progress as progress


class ReviewProgressTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.as_of = date(2026, 12, 12)
        self.curation = self.root / "data/curation"
        self.register = self.root / "site/data/paper-register.json"
        self.register.parent.mkdir(parents=True)
        batch = "ACADEMIC-2026-09-13"
        self.snapshot = self.curation / "intake_access" / (batch + ".json")
        self.snapshot.parent.mkdir(parents=True)
        row = dict(possible_duplicate="sentinel", metadata_conflict="", candidate_id=f"CAND-{batch}-001", year="2020", title="Private sentinel",
                   authors="", venue="Journal", doi="10.1234/EXAMPLE", topic_code="",
                   source_links="https://example.org", verification_status="metadata_verified",
                   current_status="pending", origin="daily_surveillance", materialised_at="2026-09-13",
                   provenance=f"github-issue:#220;batch:{batch}")
        second = dict(row, possible_duplicate="", metadata_conflict="sentinel", candidate_id=f"CAND-{batch}-002", authors="A", doi="doi:10.1234/example",
                      verification_status="metadata_partial", current_status="needs_full_text")
        self.write_rows("review_queue.csv", [row, second])
        ids = [row["candidate_id"], second["candidate_id"]]
        self.snapshot.write_text(json.dumps(dict(
            batch_id=batch, source_issue_number=220, source_body_sha256="a" * 64, schema_version=2,
            receipts=[dict(candidate_id=i, access_status="unknown") for i in ids],
        )))
        self.write_rows("access_coverage.csv", [dict(candidate_id=i, access_status="unknown") for i in ids])
        self.write_rows("abstract_coverage.csv", [dict(candidate_id=i, coverage_status="available") for i in ids])
        self.write_rows("retrieval_coverage.csv", [
            dict(candidate_id=ids[0], full_text_url="http://example.org/full"),
            dict(candidate_id=ids[1], full_text_url="https://example.org/full"),
        ])
        self.register.write_text(json.dumps(progress.build_paper_register.build_payload(self.root)))
        registry = self.root / "data/registry"
        registry.mkdir()
        # Exercise the actual publication gates without freezing the current corpus.
        for path in (progress.ROOT / "data/registry").glob("*.csv"):
            lines = path.read_text().splitlines()
            if path.name not in {"editorial_summary.csv", "archive_versions.csv", "secondary_collections.csv"}:
                lines = lines[:1]
            (registry / path.name).write_text("\n".join(lines) + "\n")

    def write_rows(self, name, rows):
        with (self.curation / name).open("w", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)

    def test_totals_are_reproducible_and_do_not_imply_private_progress(self):
        with patch("socket.getaddrinfo", side_effect=AssertionError("network")):
            totals = progress.report(self.root, self.as_of)
            self.assertEqual(totals, progress.report(self.root, self.as_of))
        for value in ("CAND-", "sentinel", "example.org", "10.1234"):
            self.assertNotIn(value, json.dumps(totals))
        self.assertEqual(totals["reconciliation"]["matched_daily_receipts"], 2)
        self.assertEqual(totals["queue"]["pending"], 1)
        self.assertEqual(totals["queue"]["open_at_least_90_days"], 2)
        self.assertEqual(totals["bibliography"]["metadata_verified"], 1)
        self.assertEqual(totals["bibliography"]["title_authors_year_venue_present"], 1)
        self.assertEqual(totals["bibliography"]["verified_with_all_four"], 0)
        self.assertEqual(totals["bibliography"]["all_four_with_doi"], 1)
        self.assertEqual(totals["bibliography"]["flagged_possible_duplicate"], 1)
        self.assertEqual(totals["bibliography"]["flagged_metadata_conflict"], 1)
        self.assertEqual(totals["bibliography"]["repeated_doi_values"], 1)
        self.assertEqual(totals["support"]["full_text_locator"], 2)
        self.assertEqual(totals["support"]["full_text_locator_in_safe_projection"], 1)
        self.assertEqual(totals["support"]["access_unknown"], 2)
        self.assertEqual(totals["formal_cycles"]["recorded"], 0)
        self.assertEqual(totals["corpus"]["published_broader_aml"], 0)
        self.assertTrue(all(v is None for v in totals["private_readback_required"].values()))

    def test_register_drift_fails_even_if_count_matches(self):
        payload = json.loads(self.register.read_text())
        payload["records"][0]["title"] = "Outdated"
        self.register.write_text(json.dumps(payload))
        with self.assertRaisesRegex(ValueError, "register differs"):
            progress.report(self.root, self.as_of)

    def test_missing_receipt_fails_even_when_register_still_has_unknown_access(self):
        self.snapshot.unlink()
        with self.assertRaisesRegex(ValueError, "missing preserved"):
            progress.report(self.root, self.as_of)

    def test_age_is_not_a_historical_reconstruction(self):
        with self.assertRaisesRegex(ValueError, "predates"):
            progress.report(self.root, date(2026, 9, 12))
        self.assertIsNone(progress.open_queue([], self.as_of)["oldest_open_age_days"])

    def test_only_current_canonical_decisions_contribute_to_eligibility(self):
        registry = self.root / "data/registry"
        (registry / "papers.csv").write_text("paper_id\nP1\n")
        (registry / "screening_decisions.csv").write_text(
            "paper_id,decision,is_current\nP1,eligible_core,false\nP1,eligible_contextual,true\n"
        )
        totals = progress.corpus_counts(self.root)
        self.assertEqual(totals["current_screening_decisions"], 1)
        self.assertEqual(totals["eligible_core"], 0)
        self.assertEqual(totals["eligible_contextual"], 1)
        self.assertEqual(totals["published_contextual"], 0)
