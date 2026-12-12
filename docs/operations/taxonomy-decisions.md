# Definitive contribution categories after calibration

On 12 December 2026 the owner authorised definitive, correctable classification on concordance after calibration. This rule covers only the primary and secondary contribution categories. The original proposal and independent reading retain their status. No eligibility, identity, completion, validation, publication or source permissions change. This release adds no scheduler, paid inference service, database, schema migration or scientific receipt.

## What runs automatically

For each new or materially changed candidate, the existing enrichment lane uses the approved extraction configuration and the [source-first comparison procedure](assessment-comparison.md) where the private writer and genuine independent assessor are available. The comparison and reference are stored through the existing signed checkpoint writer. On each verified read the service determines the current class from those durable records and any later owner correction. Importing the calibration receipt also makes eligible pre-existing pairs usable on their next read. An unchanged pair needs no fresh generation or per-paper acceptance.

The general metadata timer cannot produce these readings. The enrichment lane must actually supply the source-grounded reference and comparison using distinct contexts, recorded identities and real generation fingerprints. Before calibration, keep reference work within the authorised calibration sample. For an older, unindexed checkpoint, replay the identical verified reference and then the identical comparison through the signed writer and re-read both. Never generate replacements to work around withholding. If a reader, writer, current public projection or acceptable evidence is unavailable, park that step until its prerequisite changes.

1. Use the existing [calibration contract](enrichment-adjudication.md). Check 12–18 heterogeneous real cases against references, including full text and a hard case. Use the exact reviewed protocol, codebook, model and prompt. In a protected environment already authorised to sign service requests, import the existing human-reviewed, merged manifest with the following command.

   ```bash
   python3 scripts/enrichment/service_client.py calibration-approval \
     --expected-commit "$DEPLOYED_WORKER_SHA" \
     --calibration-id "$CALIBRATION_ID" --pr-number "$PR_NUMBER"
   ```

   The service verifies the human review at the exact PR head and the manifest. The client checks the receipt identity. A repeat can only confirm the same manifest. A benchmark run, an internal test, a public synopsis or a high agreement rate cannot approve calibration.
2. Persist an independent reading based on current full text before opening the detailed proposal for comparison. Both sides must support each assigned role from the same full-text version. The service checks source hashes, retained documents where required, proposal revision and the two immutable checkpoint identities. The comparison must pass source fidelity and field accuracy, with no material omission, mandatory discrepancy, competing classification or taxonomy-related optional discrepancy. Independent contexts are an operational requirement. Fingerprints can detect reuse but cannot prove that a person or model was blind.
3. Identical primary categories and identical secondary sets yield `auto_final`. Secondary order is immaterial. A withheld or stale input cannot produce a visible class. Every current comparison must agree. An unreadable pair blocks promotion. Only an intact pair proved to refer to an older version can be disregarded. An explicit outside-framework outcome or an abstention cannot create a seventh category.
4. Read the result on the matching public paper sheet. The [closed projection](../../ontology/modules/taxonomy-decision.json) returns only the candidate, status, primary and secondary categories, schema version and two revision digests. Source text, private reasons, assessment identifiers and reviewer identity stay private. A missing decision, withdrawal or suspended case is unavailable publicly. The public orientation filter describes provisional suggestions only.

## Corrections and suspension

Open the signed-in enrichment console for the paper. A verified disagreement or changed proof after an earlier correction opens the exception editor. A concordant class needs no action. The owner may correct the primary and secondary roles or suspend the classification, giving a private reason. To restore a suspended classification, record a new explicit correction. The service checks the session and CSRF token, compares the displayed revision, appends an immutable linked event and re-reads the result. A conflicting browser tab must reload. No last-writer preference applies.

History stays in the existing private store covered by its encrypted backup. The service checks every link and preserves the earlier classification proof. A change to the supporting evidence or calibration reopens the case instead of carrying a correction across versions. For bounded work the implementation stops at 24 distinct comparison pairs per candidate input or 100 edits per candidate. Investigate such exceptional histories before extending a limit. Never prune history to unlock a write.

Run `node --test curator-app/test/taxonomy-*.test.js` and `python3 -m unittest tests.test_calibration_receipt_client` locally. Fixtures use synthetic data, an isolated SQLite store and simulated GitHub approval responses. They do not measure scientific performance or prove production persistence.
