# Public paper-sheet enrichment

Owner instruction, 13 September 2026: enrichment must be visible in the paper
sheets, not merely saved in a ledger or reported as a higher record count.
This is provisional-register UI maintenance, not approval of scientific results.

## Public contract

The existing double-click and keyboard-accessible `Apri scheda` button keep the
1990s-style dialog. It displays current registered bibliography and, separately,
source-supported reading aids, abstract-availability sources, retrieval metadata,
resolver DOI and dated access assessments. A resolver DOI never replaces the
registered DOI. A full-text locator does not establish open access.

The current ledgers do not retain original abstract bodies. Consequently an
abstract-bearing record offers its source and a clearly labelled paraphrase when
one has been recorded. `verified_abstract_source` is labelled as a synopsis of
the abstract, not the original abstract; preliminary synopses and metadata
warnings retain their different labels. No original text is invented or silently
substituted. Reviewer notes, evidence quotations, provider errors and private
scientific proposals are not public fields.

`site/paper-support.json` is a generated, closed release artifact. It reuses
CandidateRecord identity and existing abstract/access/provenance concepts mapped
in `ontology/modules/public-paper-support.json`. The runtime validator and field
allowlists live in `scripts/curation/build_paper_support.py`. The established
worker-facing `site/data/paper-register.json` contract does not change.

The supplementary artifact is deliberately not a separately edited or committed
ledger. It is rebuilt by the default `build_curator_stats.py` invocation in both
selected-paper preparation and every Pages release. The temporary `--output`
mode used for comparing committed `site/data` exports remains unchanged. Tests
verify the supplementary artifact is deterministic against the source ledgers;
the release verifier compares its actual HTTP-served content and both renderer
assets. Existing committed-export, scientific and privacy gates are retained.

## Source-to-sheet path

1. Existing enrichment writes the candidate-bound ledgers and reading aids.
2. The normal release builder joins exact candidate IDs, preferring the existing
   reading-aid override over the baseline, and projects only permitted fields.
3. Bibliography snapshots prevent a browser from joining different releases.
4. Every sheet opening requests support using `cache: no-store`. A timeout,
   missing artifact or generation mismatch is an update-verification error,
   never evidence that the abstract does not exist. Late responses cannot
   overwrite another open sheet.
5. The existing post-deployment `verify_published_register.py` also checks
   enriched support field by field and verifies the HTTP bytes of
   `paper-register.js` and `paper-sheet-support.js`. The receipt contains
   `paper_sheet_support` counts and renderer hashes. A stale synopsis fails even
   when the candidate count is unchanged.

No new scheduler, canonicalisation, source retrieval or scientific decision is
introduced. An enrichment still held in an unmerged PR is not publicly delivered.

## Regression checks

Run the full mandatory `AGENTS.md` block. The focused tests are:

```
python3 -m unittest tests.test_public_paper_support
node --test curator-app/test/public-paper-sheet.test.js
node --check site/paper-register.js
node --check site/paper-sheet-support.js
```

The tests cover actual override propagation, registry identity, deterministic
builds, source allowlists, private-field exclusion, same-count stale content,
DOM text rendering, cache refresh, failed requests, mixed releases, late
responses and DOI conflict labelling. After merge, a passing source/PR check is
insufficient: inspect the current deployment receipt and the displayed sheet.

## Embedded reading and lightweight navigation · 2026-12-12

The archive uses `?content=pdf` to select eligible links in the public register.
The index and the freshly opened sheet must agree with the recorded bibliography.
Only `metadata_verified` rows with a governed, openly accessible PDF fetch and
the same access and full-text URL qualify. A link must belong to the registered
sources or have a high-confidence DOI match. Conflicting DOIs fail closed.
The filter covers external direct links. It does not enumerate stored assets,
infer licences from access, or count private documents.

- IZA discussion papers are fetched anonymously on click from the source with
  CORS, without redirection. The 2020 discussion paper is a separate version
  from the related journal publication. No PDF is deployed to Pages.
- The University of Essex repository serves the file inline but does not permit
  a cross-origin document read. A direct, referrer-free frame uses the browser
  viewer where supported. The source link remains available. When the browser
  reports no PDF viewer, the file has only a source link. Frame availability
  can change and a frame load event cannot verify its contents.
- The separate public assets panel checks candidate identity. It offers the
  reader for approved public versions with a byte count and SHA-256 digest.
  The service remains the authority for access. No private endpoint is read.
- A user-selected local copy stays in memory. The file is neither uploaded nor
  recorded as a publication or source. Local and CORS documents use one
  bounded canvas, selectable page text and a same-origin PDF.js worker.
  Closing or replacing a sheet cancels the reader and releases the worker.
  A direct link to a sheet does not trigger a connection to a PDF provider.

For new source families, verify OA-1 scope, record binding, inline delivery,
embedding policy and actual browser behaviour first. Keep other sources as
links. The existing publication receipt compares the reader and worker bytes
over HTTPS. The source of a third-party PDF may change independently.

The main table contains the current page. During release the complete static
bibliography goes inside a separate no-script table. Status details live under
“Dati e copertura”. Notes and detailed analysis load on expansion of each
section. Category and geography panels in statistics share the public index
when requested. Geographic reads are limited to 12 available analyses at a
time. These controls have no effect on screening, taxonomy or publication.

### Reading and comparing studies

The reader moves the open sheet alongside the document, then restores it
on close. Narrow screens use tabs. Only selectable text in the integrated
reader supports passage marking. The source's native viewer still offers
the sheet alongside it. A reader can also choose a local PDF.

Passages stay in tab memory until reload. A user-initiated JSON download
stores the public record ID, PDF SHA-256, page and text offsets, labels
and personal notes. It omits selected text and filenames. Notes can
contain sensitive information. Treat the download as private. Reopening
requires the same record and bytes, checks all positions before adding
any and preserves existing notes. Changes to PDF text extraction may
affect offsets across reader versions.

The comparison uses two distinct public register IDs. Copying its link
drops filters, notes and other URL parameters. Detailed analysis requires
an explicit request and uses the existing public projections. Missing
projections leave the register comparison available. Neither the personal
labels nor the comparison writes to the archive or changes review status.

### Register navigation and bibliography

The archive, atlas, statistics, method and public data pages share a
research menu. The scientific model and curator service retain their own
technical navigation. The archive chart covers the last twelve publication
years ending at the latest dated entry. Each bar applies one year. Counts
keep other filters active and omit undated entries. Category filters count
primary and secondary hypotheses from verified, source-bound summaries.
The atlas shows the primary hypothesis only.

Bookmarks are optional and browser-local. The first deliberate save writes
only public IDs under `cile:reading-list:1`. Denied storage falls back to
memory. The saved view URL refers to the current browser's list. Shared
paper and comparison links omit list membership. A bookmark is independent
of a reader's private annotation file.

The archive and atlas can export the current selection, including results
beyond the visible page. Both exports retain register status and separate
IDs even for duplicate DOIs. RIS uses the generic reference type where the
register has no verified type. The atlas's separate CSV still carries its
geographic breakdown. Exporting leaves registry and review state unchanged.
