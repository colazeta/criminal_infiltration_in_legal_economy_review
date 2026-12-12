#!/usr/bin/env python3
"""Aggregate the current checkout offline. --as-of anchors queue age only.

The checked-in register is not a live Pages check. Null private counts require
separate authenticated readback. No candidate records are printed or modified.
"""
import argparse
import csv
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[2]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

from scripts import build_archive, build_secondary_collections
from scripts.curation import build_curator_stats, build_paper_register, build_paper_support
from scripts.curation.scaffold_candidate_coverage import COVERAGE_PATHS, RETRIEVAL_REL
from scripts.intake_open_access import validate_snapshots
from scripts.report_saturation import assess_cycles, trailing_qualifying


def bibliography(records, queue):
    if set(queue) != {r["id"] for r in records}:
        raise ValueError("Bibliography and candidate identities differ")
    complete = [r for r in records if r["year"] and all(
        r[k].strip() for k in ("title", "authors", "venue")
    )]
    statuses = Counter(r["metadataStatus"] for r in records)
    dois = Counter(build_archive.clean_doi(r["doi"]) for r in records)
    dois.pop("", None)
    return {
        "metadata_verified": statuses["metadata_verified"],
        "metadata_partial": statuses["metadata_partial"],
        "identifier_unresolved": statuses["identifier_unresolved"],
        "title_authors_year_venue_present": len(complete),
        "all_four_with_doi": sum(bool(build_archive.clean_doi(r["doi"])) for r in complete),
        "flagged_possible_duplicate": sum(bool((r.get("possible_duplicate") or "").strip()) for r in queue.values()),
        "flagged_metadata_conflict": sum(bool((r.get("metadata_conflict") or "").strip()) for r in queue.values()),
        "verified_with_all_four": sum(r["metadataStatus"] == "metadata_verified" for r in complete),
        "with_doi": sum(dois.values()),
        "repeated_doi_values": sum(n > 1 for n in dois.values()),
        "records_sharing_doi": sum(n for n in dois.values() if n > 1),
    }


def open_queue(records, as_of):
    ages = []
    for row in records:
        days = (as_of - date.fromisoformat(row["registeredAt"])).days
        if days < 0:
            raise ValueError("Age reference predates a registration")
        if row["reviewStatus"] in build_curator_stats.ACTIVE_STATUSES:
            ages.append(days)
    return {
        "pending": sum(r["reviewStatus"] == "pending" for r in records),
        "open": len(ages),
        "open_at_least_30_days": sum(age >= 30 for age in ages),
        "open_at_least_90_days": sum(age >= 90 for age in ages),
        "median_open_age_days": median(ages) if ages else None,
        "oldest_open_age_days": max(ages, default=None),
    }


def support_counts(root, register):
    ids = {r["id"] for r in register["records"]}
    coverage = {path: build_paper_support.csv_index(root / path) for path in COVERAGE_PATHS}
    if any(rows.keys() != ids for rows in coverage.values()):
        raise ValueError("Coverage and queue identities differ")
    support = build_paper_support.build_payload(root, register)["records"]
    access = Counter(r["access"]["status"] for r in support)
    return {
        "abstract_available": sum(r["abstract"]["status"] == "available" for r in support),
        "full_text_locator": sum(bool(r["full_text_url"].strip()) for r in coverage[RETRIEVAL_REL].values()),
        "full_text_locator_in_safe_projection": sum(bool(r["retrieval"]["fullTextUrl"]) for r in support),
        "access_open": access["open"],
        "access_restricted": access["restricted"],
        "access_unknown": access["unknown"],
    }


def corpus_counts(root):
    works = {r["paper_id"].strip() for r in build_archive.registry_rows(root, "papers.csv")}
    decisions = build_archive.registry_rows(root, "screening_decisions.csv")
    current = build_archive.one_current(decisions, "paper_id")
    if ("" in works or not current.keys() <= works
            or len(current) != sum(r["is_current"].strip().lower() == "true" for r in decisions)):
        raise ValueError("Invalid canonical identity or current decision history")
    outcomes = Counter(r["decision"].strip() for r in current.values())
    main = build_archive.build_payload(root)["counts"]
    secondary = build_secondary_collections.build_payload(root)["counts"]
    return {
        "canonical_works": len(works),
        "current_screening_decisions": len(current),
        "eligible_core": outcomes["eligible_core"],
        "eligible_contextual": outcomes["eligible_contextual"],
        "published_core": main["core"],
        "published_contextual": main["contextual"],
        "published_broader_aml": secondary["byCollection"]["broader_aml"],
    }


def report(root, as_of):
    receipts = validate_snapshots(root)
    register = build_paper_register.build_payload(root)
    checked_in = json.loads((root / "site/data/paper-register.json").read_text(encoding="utf-8"))
    if register != checked_in:
        raise ValueError("Checked-in register differs from the queue projection")
    records = register["records"]
    cycles = assess_cycles(build_archive.registry_rows(root, "execution_metrics.csv"))
    return {
        "age_as_of": as_of.isoformat(),
        "reconciliation": {
            "registered": len(records),
            "intake_snapshots": len(list((root / "data/curation/intake_access").glob("*.json"))),
            "matched_daily_receipts": receipts,
            "exact_checked_in_register_rows": len(checked_in["records"]),
        },
        "queue": open_queue(records, as_of),
        "bibliography": bibliography(records, build_paper_support.csv_index(root / "data/curation/review_queue.csv")),
        "support": support_counts(root, register),
        "corpus": corpus_counts(root),
        "formal_cycles": {
            "recorded": len(cycles),
            "complete": sum(c.complete for c in cycles),
            "trailing_numerically_qualifying": trailing_qualifying(cycles),
        },
        "private_readback_required": {
            "full_text_retained": None,
            "assessment_completed_f5": None,
            "validated_f7": None,
            "calibration_reference_checked": None,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", required=True, type=date.fromisoformat, metavar="YYYY-MM-DD")
    args = parser.parse_args()
    try:
        result = report(ROOT, args.as_of)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, csv.Error):
        # The underlying validators can include record-level details in errors.
        raise SystemExit("Cannot reconcile this checkout. Check the age date and repository validators.") from None
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
