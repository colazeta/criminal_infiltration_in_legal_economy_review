# Criminal infiltration in the legal economy

A searchable, governed archive of scholarly work on **criminal infiltration in
the legal economy**. This living curated evidence map makes no claim to complete coverage or saturation.

- [Public archive](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/)
- [Broader AML collection](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/aml.html)
- [Daily research statistics](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/stats.html)
- [Curator desk](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/curate.html)
- [Start here: repository index](INDEX.md)
- [Guida rapida in italiano](docs/GUIDA_RAPIDA_IT.md)
- [Documentation index](docs/README.md)
- [How to contribute](CONTRIBUTING.md)

## Where the review stands

Start with the [living roadmap and verified baseline](docs/operations/living-roadmap.md).
It distinguishes provisional records, evidence available for reading, completed
assessments, validation and the approved corpus. Reproduce the local counts
for the current checkout with `python3 -B -m scripts.metrics.review_progress --as-of 2026-12-12`.
The date anchors queue age. For a historical result, check out the stated revision.
Private results require their own authenticated receipts.

## What becomes public

The [operational register](docs/operations/paper-register.md) displays a closed
bibliographic projection of provisional candidates. A reading annotation or
proposed classification can appear as unreviewed support under its own display
rules. Reviewer notes, private source bytes and internal identifiers stay private.

A work enters the approved review index only when all publication gates pass:

1. it is an included canonical work in `data/registry/papers.csv`;
2. it has a verified primary identifier and at least one discovery event;
3. it has exactly one current `eligible_core` or `eligible_contextual` decision;
4. `data/registry/publications.csv` explicitly marks it `published` and contains
   an approved relevance note;
5. its topic belongs to the controlled taxonomy;
6. the validators find no identity, schema or public-field conflict.

A work that is `not_eligible` for the infiltration review may still be retained
in the separately governed broader AML and economic/financial-crime collection.
It appears there only after canonical verification and an independent,
versioned secondary-publication approval. It never changes core inclusion or
saturation counts.

## Repository map

| Path | Purpose |
|---|---|
| `INDEX.md` | Plain-language routes for readers, reviewers and maintainers |
| `data/registry/` | Canonical works, identifiers, decisions and publication state |
| `data/curation/` | Materialised review queue and append-only candidate decisions |
| `data/legacy/` | Retired pilot evidence retained only for audit |
| `docs/methodology/` | Protocol, eligibility, discovery, saturation and reporting |
| `docs/governance/` | Data contract and authorised sources/connectors |
| `docs/operations/` | Automation and release runbooks |
| `scripts/` | Deterministic build, saturation report and validators |
| `tests/` | Negative publication-gate and cycle-grouping tests |
| `site/` | Static public interface and deterministic data exports |

## Expanding the literature

The [plain-language operational guide in Italian](docs/methodology/expansion.md)
describes a six-step loop: test the search, search several sources, join repeated
results, follow references and citations, review each work, and use the gaps to
plan the next round. The
[technical reference in English](docs/methodology/expansion-reference.md) keeps
the provider rules, metrics and audit fields needed for reproducibility.

The [single living-review worker](docs/operations/two-lane-delivery.md)
uses governed query checkpoints, at most one deduplicated intake issue and
one validated terminal per batch. A [separate repository writer](docs/operations/residual-intake-recovery.md)
may mechanically preserve provisional records and verify the served register.
The [daily metrics](docs/operations/daily-metrics.md) distinguish missing,
partial, failed and successful searches. A daily receipt cannot prove coverage
of both scouting windows. Scientific decisions remain with the curator.

## Correcting the archive

Repository owners can use the [curator workspace](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/curate.html)
to open an isolated console and authenticate with the repository GitHub App
once its backend is configured. There they can open the individually materialised
legacy and daily candidates, filter them by review stage and submit an
evidence-backed decision without leaving the site. Candidate actions
update only the editorial queue; canonical promotion and publication remain
separate reviewed changes. A second authenticated workflow handles topic
changes, exclusions and confirmed duplicate merges for existing canonical
records. The static register contains only the permitted candidate fields.
Authentication and private curatorial work use the dedicated Worker origin.
No repository token is shipped to Pages.

## Publishing the website

GitHub Pages is already configured to use the pinned workflow in
`.github/workflows/archive.yml`. A reviewed merge to `main` runs quality checks,
builds `site/` and deploys the public archive. See the
[GitHub Pages guide](docs/operations/github-pages.md) for the exact first-release
steps and troubleshooting.

## Build locally

Requires Python 3.11+ and Node only for the JavaScript syntax check.

```bash
python3 scripts/validation/validate_repository.py
python3 -m unittest discover -s tests -p 'test_*.py'
python3 scripts/build_archive.py
python3 scripts/build_secondary_collections.py
python3 scripts/curation/build_curator_stats.py
python3 scripts/curation/build_curator_options.py
python3 scripts/validation/validate_archive.py
python3 scripts/validation/validate_site.py
node --check site/app.js
node --check site/aml.js
node --check site/stats.js
node --check site/curator.js
node --check site/curator-config.js
node --check curator-app/src/index.js
node --check curator-app/src/worker.js
node --test curator-app/test/*.test.js
python3 -m http.server 8000 --directory site
```

Open `http://localhost:8000`. The static register and aggregate statistics build offline. Live paper sheets
and the authenticated curator workspace require the deployed service.

## Scientific boundary

Criminal infiltration requires an analytically identifiable criminal interest,
a legal-economy target, sustained access/participation/influence/control or
embeddedness, and substantive analysis of that relationship. Money laundering,
corruption, facilitation, passive investment and corporate offending are not
treated as infiltration without that relational evidence.

Relevant scholarly work on those adjacent phenomena can be preserved in the
separate broader AML collection while remaining explicitly outside the review
corpus.

The complete rule is in [the eligibility codebook](docs/methodology/eligibility.md).
Original source bytes remain in the existing private enrichment store. Public PDF reading is available only for independently verified reusable rights with attribution; free download alone is not permission. Metadata, proposals, scientific acceptance and public copying remain distinct. See [the current delivery contract](docs/operations/two-lane-delivery.md).

## Version and citation

The current archive release metadata are in
`data/registry/archive_versions.csv`, `CITATION.cff` and `CHANGELOG.md`.
Release `0.2.0` is a prerelease foundation. A persistent DOI and an open reuse
licence remain explicit release decisions; no rights are silently granted.

## Active archive reset — 2026-09-08

Release 0.3.0 starts the active archive from zero under OA-1. Previous data and
decisions are retained in `data/legacy/pre-oa-reset-2026-09-08/` and the preserved
Git branch. Old issue/ledger data do not populate the active cycle. Private D1
V2 activation remains separate. See `docs/operations/archive-reset.md` for the
exact scope, first scheduled date and rollback procedure.

## Candidate-bound paper enrichment

[Operational contract](docs/operations/paper-enrichment.md) ·
[Scientific extraction guide](docs/methodology/paper-extraction.md) ·
[Closed proposal schema](schema/paper-enrichment.schema.json).
The private enrichment module is independent of daily discovery. It stores
abstract/source provenance, citation coverage and source-grounded extraction
proposals. Scientific automation remains blocked pending real-paper calibration.
A deployed schema is not proof that the scheduler or a model is active.

## Current delivery contract

The [delivery contract](docs/operations/two-lane-delivery.md) assigns both
Rome scouting windows to one hourly review worker. The private service handles
mechanical enrichment separately. Complete and reread the best-supported paper
before expanding the queue. Check the [current operational receipts](docs/operations/living-roadmap.md#operational-receipts)
before resuming a blocked stage.
