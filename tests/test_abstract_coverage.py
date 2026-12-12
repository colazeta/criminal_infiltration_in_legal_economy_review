from __future__ import annotations

import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class AbstractCoverageTests(unittest.TestCase):
    def test_backfill_covers_queue_without_persisting_abstract_text(self) -> None:
        script = (ROOT / "scripts/abstracts/backfill_coverage.mjs").read_text(encoding="utf-8")
        self.assertIn('review_queue.csv', script)
        self.assertIn('abstract_coverage.csv', script)
        self.assertIn('coverage_status', script)
        self.assertIn('abstract_source', script)
        self.assertIn('providers_tried', script)
        self.assertIn('needs_web_search', script)
        self.assertIn('resolveAbstractFromRetrieval', script)
        self.assertIn('enrichCandidate', script)
        self.assertNotIn('"abstract_text",', script)

    def test_bulk_backfill_does_not_use_tavily_or_exa(self) -> None:
        script = (ROOT / "scripts/abstracts/backfill_coverage.mjs").read_text(encoding="utf-8")
        self.assertNotIn('TAVILY_API_KEY', script)
        self.assertNotIn('EXA_API_KEY', script)
        workflow = (ROOT / ".github/workflows/abstract-coverage.yml").read_text(encoding="utf-8")
        self.assertNotIn('TAVILY_API_KEY', workflow)
        self.assertNotIn('EXA_API_KEY', workflow)

    def test_bulk_backfill_extracts_governed_pdfs_locally(self) -> None:
        script = (ROOT / "scripts/abstracts/backfill_coverage.mjs").read_text(encoding="utf-8")
        workflow = (ROOT / ".github/workflows/abstract-coverage.yml").read_text(encoding="utf-8")
        self.assertIn('spawnSync', script)
        self.assertIn('"pdftotext"', script)
        self.assertIn('const PDF_PAGE_LIMIT = 5', script)
        self.assertIn('const MAX_PDF_BYTES = 15 * 1024 * 1024', script)
        self.assertIn('resolveAbstractFromPdf', script)
        self.assertIn('plainTextAbstract', script)
        self.assertIn('titleCoverage', script)
        self.assertIn('matchType: "resolved_pdf"', script)
        self.assertIn('poppler-utils', workflow)
        self.assertIn('command -v pdftotext', workflow)

    def test_verified_availability_is_cached_to_reduce_free_api_pressure(self) -> None:
        script = (ROOT / "scripts/abstracts/backfill_coverage.mjs").read_text(encoding="utf-8")
        self.assertIn('const COVERAGE_CACHE_DAYS = 30', script)
        self.assertIn('const CONCURRENCY = 1', script)
        self.assertIn('reusableAvailable', script)
        self.assertIn('650', script)

    def test_abstract_provider_failure_preserves_only_the_same_dated_evidence(self) -> None:
        subprocess.run(["node", "--input-type=module", "-e", """
            import assert from 'node:assert/strict';
            import { retainFailedProviderCoverage as retain } from './scripts/abstracts/backfill_coverage.mjs';
            const prior = {
              candidate_id: 'CAND-1', title: 'Paper', doi: '10.1234/one',
              coverage_status: 'available', article_url: 'https://doi.org/10.1234/one',
              abstract_source: 'OpenAlex', match_type: 'doi', checked_at: '2026-09-10',
            };
            const failed = {
              ...prior, coverage_status: 'needs_web_search', match_type: 'needs_web_search',
              abstract_source: '', checked_at: '2026-12-06', providers_tried: 'OpenAlex; Crossref',
              provider_errors: 'OpenAlex:upstream_429',
            };
            const retained = retain(prior, failed);
            assert.equal(retained.coverage_status, 'available');
            assert.equal(retained.checked_at, prior.checked_at);
            assert.equal(retained.abstract_source, prior.abstract_source);
            assert.equal(retained.provider_errors, failed.provider_errors);
            assert.ok(retained.notes.includes(failed.checked_at));
            assert.deepEqual(retain(retained, failed), retained);
            for (const changes of [
              { candidate_id: 'CAND-2' }, { title: 'Another' }, { doi: '10.1234/two' },
              { provider_errors: 'Crossref:upstream_429' }, { provider_errors: '' },
              { provider_errors: 'OpenAlex:upstream_404' }, { coverage_status: 'available' },
            ]) {
              const next = { ...failed, ...changes };
              assert.equal(retain(prior, next), next);
            }
        """], cwd=ROOT, check=True)

    def test_coverage_is_synced_into_candidate_issues(self) -> None:
        sync = (ROOT / "scripts/abstracts/sync_issue_coverage.py").read_text(encoding="utf-8")
        self.assertIn('## Abstract coverage — mechanical', sync)
        self.assertIn('Abstract text persisted: `no`', sync)
        self.assertIn('coverage_status', sync)
        workflow = (ROOT / ".github/workflows/abstract-coverage.yml").read_text(encoding="utf-8")
        persistence = (ROOT / "scripts/retrieval/persist_selected_support.sh").read_text(encoding="utf-8")
        persist_at = workflow.index('run: bash scripts/retrieval/persist_selected_support.sh')
        sync_at = workflow.index('python scripts/abstracts/sync_issue_coverage.py --repository')
        self.assertLess(persist_at, sync_at)
        self.assertIn('data/curation/abstract_coverage.csv', persistence)
        self.assertIn('git diff --quiet -- "${paths[@]}"', persistence)
        self.assertIn('persistence_pending', persistence)
        self.assertIn('exit 1', persistence)

    def test_workflow_is_triggered_by_inputs_not_its_own_output(self) -> None:
        workflow = (ROOT / ".github/workflows/abstract-coverage.yml").read_text(encoding="utf-8")
        trigger_block = workflow.split('schedule:', 1)[0]
        self.assertIn('review_queue.csv', trigger_block)
        self.assertIn('retrieval_coverage.csv', trigger_block)
        self.assertNotIn('abstract_coverage.csv', trigger_block)


if __name__ == "__main__":
    unittest.main()
