# Research quality and reporting

**Operational draft of 12 December 2026 for [protocol 1.3](protocol.md).**
Use this worksheet to prepare a review or update. The existing protocol, review
gates and [ontology](../../ontology/README.md) govern every decision. This draft
introduces no new fields, approval thresholds or claims of compliance.

## Define the question and the evidence base

In the [cycle form](../../.github/ISSUE_TEMPLATE/review_cycle.yml), specify the
criminal interest, lawful economic activity, relationship, setting, period and
unit of analysis. State whether the question concerns entry, recognition,
intervention or subsequent trajectories. Define the outcome, comparison and
target effect where relevant. Record amendments and their implications for
earlier records in the [changelog](../../CHANGELOG.md). Changes to scope require
prior owner approval.

1. Follow the [search strategy](expansion-reference.md) and [authorised sources](../governance/sources.md).
   Record exact queries, platform, language, date, limits, pagination, errors and
   source counts. Test alternative terminology, author and project searches with
   the [retrieval and boundary benchmarks](calibration.md). Log E2 and E3 seed
   identifiers, direction, provider and observation date separately.
2. Reconcile occurrences, duplicates, records screened, reports sought,
   unavailable reports, exclusions by reason, included works and underlying
   studies. Link versions through [identifiers and manifestations](../governance/data-model.md).
   Keep uncertain identities open. Compare losses by language, geography,
   discipline, period and access where observable. Report unknown denominators.
3. Use the [screening form](../../.github/ISSUE_TEMPLATE/screening_review.yml)
   and document each [eligibility criterion](eligibility.md) with a locator.
   A laundering transaction alone cannot demonstrate sustained participation.
   Keep core, contextual and broader AML outputs separate. Record lawful reading
   access under [OA-1](open-access.md) separately from eligibility and reuse rights.
   Preserve disagreements and the curator's superseding decisions.
4. Report source coverage, bibliographic yield and thematic novelty separately.
   Only complete E1–E3 cycles enter the [saturation test](saturation.md).
   Three qualifying cycles trigger human consideration. Surveillance continues.

## Extract and challenge each claim

Use the [codebook](paper-extraction.md), [private schema](../../schema/paper-enrichment.schema.json)
and [relation mapping](../architecture/extraction-relations.md). For each question,
theory or hypothesis, trace the reported evidence through study, dataset,
analysis, variable use and finding where applicable. Distinguish the definition
of infiltration from a judicial label, administrative measure, proxy or inference.
Identify who could escape detection and who might be incorrectly classified.

Bind each fact to the source version and exact span with a page, section or table
locator. Distinguish authors' claims, interpretations and reviewer inferences.
Preserve null, contrary and secondary results, estimates, units, uncertainty and
time windows. Use qualitative evidence in its own terms. Justify primary and
secondary [framework proposals](../../ontology/vocabularies/clinical-contribution.json)
separately. Distinguish insufficient evidence from a grounded assessment outside
the framework.

| Missing value | Test |
|---|---|
| `not_reported` | Examination of the stated source scope found no report of the item. |
| `not_applicable` | The design or question makes the item inapplicable. Explain why. |
| `not_verifiable` | The available material cannot establish the value. |
| `ambiguous` | Multiple interpretations remain plausible. Record the ambiguity. |

Apply the [mandatory and optional field policy](../../ontology/modules/completion-policy.json).
Mandatory ambiguity or unverifiability blocks completion. Account for empty groups
explicitly and retain optional uncertainty.

| Design | Challenge to record alongside the authors' limitations |
|---|---|
| Observational or quasi-experimental | Check selection into detection, timing, reverse causality, confounding, comparison trends and sensitivity to alternative definitions. |
| Screening or prediction | Check label independence, information leakage, base rates, calibration, error rates and performance outside the development sample. |
| Qualitative or historical | Check case selection, source provenance, triangulation, negative cases and rival explanations. |
| Conceptual or review | Check construct boundaries, counterexamples, source selection and reuse of the same primary evidence. |

For each material concern, identify the affected finding, likely direction of bias
if defensible, and the population or interpretation to which it still applies.
Record what would change that judgement. Avoid a single quality score.

## Check extraction independently

Use the [source-first comparison](../operations/assessment-comparison.md).
Freeze the independent reference before opening the proposal. Record the exact
source, candidate, model, prompt, codebook and proposal revisions. Count a real
case only after comparison persistence and readback. For [calibration](../operations/enrichment-adjudication.md),
select 12–18 registered publications across designs and source conditions,
including full text and difficult cases. Document selection, multiple studies,
missing identifiers and disputed classifications. Report [abstract-only tests](abstract-content-benchmark.md)
separately from full-text performance.

Report counts and denominators by field and source coverage. Divide fully supported
and unsupported assertions separately by all generated assertions. Report partial
and unverifiable assertions separately. Divide omitted reference facts by all
in-scope reference facts. Tabulate class disagreements and abstentions. On a
prespecified repeat sample, report changed fields per paired field under identical
inputs. List failed cases, critical numerical or causal errors, calls and costs.
Use `NA` for zero denominators. A development rerun adds no independent case.

[Completed](../operations/completion-first-v5.md) requires current, persisted F0–F5
evidence, including bibliography and dated citation coverage. Report human
validation separately. Calibration and adjudication require the configured human
review of the exact change. Canonical identity, eligibility and publication remain
curator decisions.

## Prepare a reproducible update

Map validated evidence by question, design and setting. Attribute each claim to
the contributing studies and flag shared samples, disagreements and scope limits.
Separate gaps in coverage from gaps in evidence. Label new hypotheses explicitly.
Before synthesis, approve a protocol amendment specifying methods. Pool estimates
only when populations, constructs, estimands, designs and time windows are
comparable and dependency is addressed. Otherwise retain a structured comparison.

Use [PRISMA-S](https://www.prisma-statement.org/prisma-search) for search reporting,
[PRISMA-ScR](https://www.prisma-statement.org/scoping) for a scoping review and
[PRISMA 2020](https://www.prisma-statement.org/prisma-2020) with
[PRISMA-LSR](https://www.prisma-statement.org/lsr) for a living systematic review.
Map each applicable item to evidence or identify the omission. Retain the living
archive description while selection and update evidence remain incomplete.

In the [release checklist](../../.github/ISSUE_TEMPLATE/release_checklist.yml),
pin corpus version, commit, protocol, input checksums, software versions and
commands. Give separate search, verification, decision and release dates. Report
registration status, amendments, funding, conflicts and automation. Rebuild from
a clean checkout against frozen inputs. Reconcile flow totals and compare export
hashes and claim-to-study links. Investigate discrepancies before release.
Follow the [release rules](../operations/release.md), document private replication
limits and seek owner approval before any DOI deposit.
