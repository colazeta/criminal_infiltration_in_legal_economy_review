# Automatic classification and exception review

The owner instructed the project on 12 December 2026 to make concordant classifications definitive **after calibration**, with a right to correct them. This applies only to contribution categories. It gives no authority over eligibility, identity, validation of an assessment or publication of a work.

## What readers can use immediately

Each public build regenerates the [proposals](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/?taxonomy=proposed), [exceptions](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/?taxonomy=exception) and [control sample](https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/?taxonomy=sample). A candidate can be read without contacting the private service. Open the sheet for the rationale, the numbered sentences of the public synopsis and its linked source. Detailed analyses have their own status. A conflicting analysis can add an exception while the register is open.

The [rules](../../scripts/curation/taxonomy_rules.py) look for the reported research question and its object in English or Italian. They distinguish causes of entry, description of known cases, testing on unknown cases, intervention after entry, prevention before entry and subsequent trajectories. A second role needs separate evidence. A label outside the framework is possible where another principal contribution is explicit. Conflicting interpretations without a clear hierarchy go to review. Missing or inconclusive evidence waits for a source.

Only attributed summaries derived from a verified abstract, a full-text introduction or a publisher summary qualify. Possible duplicates, conflicting metadata and reused summaries are set aside. A title alone never qualifies. A digest binds each suggestion to the public register row and reading aid. The [mapping](../../ontology/modules/paper-taxonomy.json) uses the existing six categories. The routine check takes the lowest input digests in each populated primary category and the outside group, ten per cent rounded up in each. It is an optional inspection queue. It grants no scientific approval.

## Baseline on 12 December 2026

Among 295 candidates, 76 had an eligible synopsis. Of these, 18 were held for source or identity checks and one had competing interpretations. Another 37 needed more evidence. The 219 other records lacked a qualifying synopsis. Four works had a provisional contribution outside the framework. Six of the 20 explicit suggestions, including outside, were selected for inspection.

| Proposed primary category | Candidates |
|---|---:|
| Aetiology | 7 |
| Diagnosis | 4 |
| Screening | 1 |
| Therapy | 3 |
| Prevention | 1 |
| Prognosis | 0 |

Two separate model readings agreed on the primary outcome for 53 of the 60 synopses without queue flags, including abstentions and two entries with repeated text. The 20 explicit suggestions matched both readings. This was an exploratory development check on overlapping inputs. The rules were refined during development. These counts cannot estimate accuracy or stand in for independent source checking, a held-out evaluation or scientific calibration.

## When a category can become definitive

The [calibration and comparison process](living-roadmap.md#what-to-do-next) requires 12–18 heterogeneous real cases and an approved model, prompt and codebook. A definitive automated category requires a current detailed proposal, an independent source-first assessment and agreement on the primary and complete secondary set with clean supporting evidence. The public synopsis never supplies either vote. The owner can correct or suspend the result. A new source or decision version requires fresh verification. Keep the original reading, its provenance and correction history. Preserve all remaining assessment and scientific gates.

For a reproducible snapshot run `python3 scripts/curation/build_curator_stats.py` and inspect the generated `site/paper-taxonomy.json`. Release verification checks the served payload, input digests and reader assets against the build.
