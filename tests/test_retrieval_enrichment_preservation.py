import importlib.util
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts/retrieval/resolve_queue.py"
SPEC = importlib.util.spec_from_file_location("retrieval_resolver", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class RetrievalEnrichmentPreservationTests(unittest.TestCase):
    def queue_row(self):
        return {
            "candidate_id": "CAND-TEST-1",
            "title": "Exact Work",
            "doi": "",
            "source_links": "https://discovery.example/record",
        }

    def selected_previous(self):
        return {
            "candidate_id": "CAND-TEST-1",
            "title": "Exact Work",
            "doi": "",
            "resolution_status": "full_text",
            "best_url": "https://repository.example/paper.pdf",
            "best_url_kind": "full_text",
            "full_text_url": "https://repository.example/paper.pdf",
            "open_access_url": "https://repository.example/record",
            "landing_url": "https://publisher.example/article",
            "doi_url": "",
            "source_urls": "https://discovery.example/record; https://repository.example/paper.pdf",
            "resolved_doi": "",
            "resolution_sources": "OpenAlex; Repository via Parallel Search",
            "match_method": "OpenAlex:title_year; Parallel Search:exact_title_authors_year; Repository:full_text",
            "match_confidence": "high",
            "checked_at": "2026-09-12",
            "notes": "Parallel Search selected-paper OA lane: exact title/authors matched; no canonical merge.",
        }

    def test_enrichment_extra_url_does_not_force_immediate_refresh(self):
        self.assertFalse(
            MODULE.should_refresh(
                self.queue_row(),
                self.selected_previous(),
                "2026-09-13",
                30,
            )
        )

    def test_new_queue_source_still_forces_refresh(self):
        row = self.queue_row()
        row["source_links"] = "https://discovery.example/record; https://new.example/record"
        self.assertTrue(
            MODULE.should_refresh(
                row,
                self.selected_previous(),
                "2026-09-13",
                30,
            )
        )

    def test_metadata_refresh_cannot_downgrade_verified_selected_full_text(self):
        refreshed = {
            "candidate_id": "CAND-TEST-1",
            "title": "Exact Work",
            "doi": "",
            "resolution_status": "open_access_landing",
            "best_url": "https://new.example/oa",
            "best_url_kind": "open_access",
            "full_text_url": "",
            "open_access_url": "https://new.example/oa",
            "landing_url": "",
            "doi_url": "",
            "source_urls": "https://discovery.example/record",
            "resolved_doi": "",
            "resolution_sources": "OpenAlex",
            "match_method": "OpenAlex:title_year",
            "match_confidence": "medium",
            "checked_at": "2026-10-12",
            "notes": "Unpaywall:not_configured",
        }
        result = MODULE.preserve_selected_paper_resolution(
            self.queue_row(), self.selected_previous(), refreshed
        )
        self.assertEqual(result["resolution_status"], "full_text")
        self.assertEqual(result["best_url_kind"], "full_text")
        self.assertEqual(result["full_text_url"], "https://repository.example/paper.pdf")
        self.assertIn("https://repository.example/paper.pdf", result["source_urls"])
        self.assertIn("Repository via Parallel Search", result["resolution_sources"])
        self.assertIn("Parallel Search:exact_title_authors_year", result["match_method"])
        self.assertIn(MODULE.SELECTED_PAPER_NOTE, result["notes"])
        self.assertEqual(result["match_confidence"], "high")

    def test_fresh_full_text_may_become_primary_but_verified_evidence_is_retained(self):
        refreshed = {
            "candidate_id": "CAND-TEST-1",
            "title": "Exact Work",
            "doi": "",
            "resolution_status": "full_text",
            "best_url": "https://new.example/paper.pdf",
            "best_url_kind": "full_text",
            "full_text_url": "https://new.example/paper.pdf",
            "open_access_url": "",
            "landing_url": "",
            "doi_url": "",
            "source_urls": "https://discovery.example/record",
            "resolved_doi": "",
            "resolution_sources": "OpenAlex",
            "match_method": "OpenAlex:title_year",
            "match_confidence": "medium",
            "checked_at": "2026-10-12",
            "notes": "",
        }
        result = MODULE.preserve_selected_paper_resolution(
            self.queue_row(), self.selected_previous(), refreshed
        )
        self.assertEqual(result["full_text_url"], "https://new.example/paper.pdf")
        self.assertIn("https://repository.example/paper.pdf", result["source_urls"])
        self.assertIn("Repository via Parallel Search", result["resolution_sources"])

    def test_recorded_queue_doi_promotion_retains_original_full_text_and_identity_evidence(self):
        previous = self.selected_previous()
        previous["resolved_doi"] = "10.1234/exact-work"
        row = dict(self.queue_row(), doi="10.1234/exact-work")
        fresh = dict(previous, doi=row["doi"], resolved_doi="", resolution_status="doi_only",
                     best_url="https://doi.org/10.1234/exact-work", best_url_kind="doi",
                     full_text_url="", resolution_sources="DOI", match_method="DOI:registered",
                     notes="", source_urls=row["source_links"])
        result = MODULE.preserve_selected_paper_resolution(row, previous, fresh)
        self.assertEqual(result["full_text_url"], previous["full_text_url"])
        self.assertEqual(result["resolved_doi"], previous["resolved_doi"])
        self.assertIn("Parallel Search:exact_title_authors_year", result["match_method"])
        self.assertTrue(MODULE.should_refresh(row, previous, "2026-09-13", 30))
        # A different DOI, candidate, title or provider conflict supplies no
        # authority to carry evidence into the changed identity.
        for changed in [dict(row, doi="10.1234/other"), dict(row, candidate_id="OTHER"),
                        dict(row, title="Other work")]:
            self.assertEqual(MODULE.preserve_selected_paper_resolution(changed, previous, fresh), fresh)
        conflict = dict(fresh, resolved_doi="10.1234/other")
        self.assertEqual(MODULE.preserve_selected_paper_resolution(row, previous, conflict), conflict)

    def test_rate_limit_retains_only_the_matching_providers_dated_locator(self):
        row = self.queue_row()
        previous = dict(self.selected_previous(), source_urls=row["source_links"],
                        resolution_sources="OpenAlex", match_method="OpenAlex:title_year",
                        match_confidence="medium", notes="Unpaywall:not_configured")
        failed = dict(previous, checked_at="2026-11-01", resolution_status="source_link_only",
                      best_url=row["source_links"], best_url_kind="source", full_text_url="",
                      resolution_sources="", match_method="source_only",
                      notes="OpenAlex:HTTP 429; Unpaywall:not_configured")
        preserve = MODULE.preserve_selected_paper_resolution
        retained = preserve(row, previous, failed)
        self.assertEqual(retained["checked_at"], previous["checked_at"])
        self.assertEqual(retained["full_text_url"], previous["full_text_url"])
        self.assertEqual(retained["match_confidence"], "medium")
        self.assertIn("2026-11-01", retained["notes"])
        self.assertIn("OpenAlex:HTTP 429", retained["notes"])
        self.assertTrue(MODULE.should_refresh(row, retained, failed["checked_at"], 30))
        self.assertEqual(preserve(row, retained, failed), retained)

        for changes in (dict(notes="Crossref:HTTP 429"), dict(notes="OpenAlex:HTTP 404"),
                        dict(notes=""), dict(resolved_doi="10.1234/other"),
                        dict(full_text_url="https://new.example/paper.pdf")):
            fresh = dict(failed, **changes)
            self.assertEqual(preserve(row, previous, fresh), fresh)
        for changes in (dict(title="Other"), dict(doi="10.1234/other"), dict(candidate_id="OTHER"),
                        dict(source_links="https://new.example/source")):
            self.assertEqual(preserve(dict(row, **changes), previous, failed), failed)

    def test_identity_change_disables_preservation(self):
        row = self.queue_row()
        row["title"] = "Different Work"
        refreshed = dict(self.selected_previous())
        refreshed.update(
            {
                "title": "Different Work",
                "resolution_status": "landing_page",
                "best_url": "https://new.example/record",
                "best_url_kind": "landing",
                "full_text_url": "",
                "landing_url": "https://new.example/record",
                "notes": "",
            }
        )
        result = MODULE.preserve_selected_paper_resolution(
            row, self.selected_previous(), refreshed
        )
        self.assertEqual(result["resolution_status"], "landing_page")
        self.assertEqual(result["full_text_url"], "")


if __name__ == "__main__":
    unittest.main()
