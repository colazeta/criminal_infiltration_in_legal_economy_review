#!/usr/bin/env python3
"""Validate CILE Review Ontology Profile conformance across governed artifacts.

The validator intentionally has no third-party dependency. The normative LinkML
profile is JSON-compatible YAML, so the stdlib JSON parser can validate it while
the same file remains consumable by LinkML tooling.
"""

from __future__ import annotations

import argparse
import csv
import json
import sqlite3
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
PROFILE_PATH = ROOT / "ontology/cile-review-profile.yaml"
CONTRACT_PATH = ROOT / "ontology/mappings/artifact-contracts.json"
EXTERNAL_PATH = ROOT / "ontology/mappings/external-vocabularies.json"
VOCAB_PATH = ROOT / "ontology/vocabularies/infiltration-relations.csv"
TTL_PATH = ROOT / "ontology/cile-review-profile.ttl"
PUBLIC_TTL_PATH = ROOT / "site/vocab/cile-review.ttl"
INTERCHANGE_SCHEMA = ROOT / "schema/cile-review-record.schema.json"

REQUIRED_PREFIXES = {"cile", "slr", "prov", "dcterms", "fabio", "bibo", "oa", "skos", "ripe"}
REQUIRED_CLASSES = {
    "SystematicReview", "CandidateRecord", "ScholarlyWork", "Manifestation",
    "Identifier", "SearchActivity", "RetrievalActivity", "ScreeningActivity",
    "ScreeningDecision", "Evidence", "EvidenceSpan", "AbstractCoverageAssessment",
    "AccessAssessment", "CodingAssertion", "PublicationState", "WorkRelation",
    "ReviewEvent", "HumanAgent", "SoftwareAgent", "CriminalInfiltrationStudy",
}
REQUIRED_ENUMS = {
    "AccessStatusEnum", "AbstractStatusEnum", "CandidateStatusEnum",
    "ReviewStageEnum", "ScreeningDecisionEnum", "InfiltrationRelationEnum",
}
# Historical physical names that have an unambiguous semantic meaning but do not
# follow the compound-name families in artifact-contracts.json. This is a closed
# compatibility list, not a wildcard escape hatch for new fields.
KNOWN_COMPATIBILITY_HEADERS = {
    "notes", "version_note", "search_coverage_through", "status", "source", "origin",
    "other_identifiers", "github_issue_number", "resolved_doi", "match_method",
    "match_score", "provider_errors", "providers_tried",
}
CONTENT_FORBIDDEN_HEADERS = {
    "abstract_text", "full_text", "full_text_text", "article_body",
    "document_body", "content_body",
}


class OntologyError(ValueError):
    pass


def fail(message: str) -> None:
    raise OntologyError(message)


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        fail(f"missing_ontology_artifact:{path.relative_to(ROOT)}")
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"invalid_json_compatible_yaml:{path.relative_to(ROOT)}:{exc}")
    if not isinstance(value, dict):
        fail(f"ontology_artifact_not_object:{path.relative_to(ROOT)}")
    return value


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    if not path.exists():
        fail(f"missing_governed_artifact:{path.relative_to(ROOT)}")
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        return list(reader.fieldnames or []), [dict(row) for row in reader]


def truthy(value: object) -> bool:
    return str(value or "").strip().lower() in {"1", "true", "yes"}


def normalise_doi(value: object) -> str:
    doi = " ".join(str(value or "").split()).lower()
    for prefix in (
        "https://doi.org/", "http://doi.org/", "https://dx.doi.org/",
        "http://dx.doi.org/", "doi:",
    ):
        if doi.startswith(prefix):
            doi = doi[len(prefix):]
    return doi.strip().rstrip(".")


def enum_values(profile: dict[str, Any], enum_name: str) -> set[str]:
    enum = profile.get("enums", {}).get(enum_name)
    values = enum.get("permissible_values", {}) if isinstance(enum, dict) else None
    if not isinstance(values, dict):
        fail(f"missing_or_invalid_enum:{enum_name}")
    return set(values)


def check_profile(profile: dict[str, Any], external: dict[str, Any]) -> None:
    if profile.get("version") != "0.4.3":
        fail(f"unexpected_profile_version:{profile.get('version')}")
    prefixes = profile.get("prefixes")
    classes = profile.get("classes")
    slots = profile.get("slots")
    enums = profile.get("enums")
    if not all(isinstance(value, dict) for value in (prefixes, classes, slots, enums)):
        fail("profile_sections_missing")
    for label, missing in (
        ("prefixes", REQUIRED_PREFIXES - set(prefixes)),
        ("classes", REQUIRED_CLASSES - set(classes)),
        ("enums", REQUIRED_ENUMS - set(enums)),
    ):
        if missing:
            fail(f"profile_missing_{label}:{','.join(sorted(missing))}")
    if external.get("profile_version") != profile["version"]:
        fail("external_mapping_version_mismatch")
    names = {
        row.get("name") for row in external.get("dependencies", [])
        if isinstance(row, dict)
    }
    for required in ("SynthScholar SLR Ontology", "W3C PROV-O", "SPAR FaBiO", "RIPE-O"):
        if required not in names:
            fail(f"missing_external_dependency:{required}")
    for class_name, spec in classes.items():
        if not isinstance(spec, dict):
            fail(f"invalid_class_spec:{class_name}")
        parent = spec.get("is_a")
        if parent and parent not in classes:
            fail(f"unknown_parent_class:{class_name}:{parent}")
        for slot in spec.get("slots", []) or []:
            if slot not in slots:
                fail(f"unknown_slot_on_class:{class_name}:{slot}")
    scalar_ranges = {"string", "integer", "boolean", "datetime", "uriorcurie"}
    for slot_name, spec in slots.items():
        if not isinstance(spec, dict):
            fail(f"invalid_slot_spec:{slot_name}")
        range_name = spec.get("range")
        if range_name and range_name not in classes and range_name not in enums and range_name not in scalar_ranges:
            fail(f"unknown_slot_range:{slot_name}:{range_name}")


def semantic_target_valid(target: str, profile: dict[str, Any]) -> bool:
    if target in profile.get("slots", {}):
        return True
    return ":" in target and target.split(":", 1)[0] in profile.get("prefixes", {})


def validate_primary_key(path: str, fields: list[str], rows: list[dict[str, str]]) -> None:
    if not fields:
        fail(f"missing_primary_key_contract:{path}")
    seen: set[tuple[str, ...]] = set()
    for index, row in enumerate(rows, start=2):
        key = tuple((row.get(field) or "").strip() for field in fields)
        if not all(key):
            fail(f"blank_primary_key:{path}:{index}:{fields}")
        if key in seen:
            fail(f"duplicate_primary_key:{path}:{key}")
        seen.add(key)


def key_index(rows: list[dict[str, str]], fields: list[str]) -> set[tuple[str, ...]]:
    return {
        tuple((row.get(field) or "").strip() for field in fields)
        for row in rows
        if all((row.get(field) or "").strip() for field in fields)
    }


def check_contracts(profile: dict[str, Any], contracts: dict[str, Any]) -> dict[str, list[dict[str, str]]]:
    if contracts.get("profile_version") != profile["version"]:
        fail("artifact_contract_version_mismatch")
    artifacts = contracts.get("artifacts")
    if not isinstance(artifacts, dict) or not artifacts:
        fail("artifact_contracts_missing")
    discovered: set[str] = set()
    for root_name in contracts.get("governed_roots", []):
        root = ROOT / root_name
        if not root.exists():
            fail(f"missing_governed_root:{root_name}")
        discovered.update(path.relative_to(ROOT).as_posix() for path in root.glob("*.csv"))
    declared = set(artifacts)
    if discovered != declared:
        fail(
            "governed_artifact_mapping_mismatch:"
            f"unmapped={sorted(discovered - declared)}:stale={sorted(declared - discovered)}"
        )
    patterns = [re.compile(value) for value in contracts.get("field_families", [])]
    cache: dict[str, list[dict[str, str]]] = {}
    for path_name, contract in artifacts.items():
        if not isinstance(contract, dict):
            fail(f"invalid_artifact_contract:{path_name}")
        for class_name in contract.get("row_classes") or []:
            if class_name not in profile["classes"]:
                fail(f"artifact_unknown_class:{path_name}:{class_name}")
        headers, rows = read_csv(ROOT / path_name)
        cache[path_name] = rows
        missing = sorted(set(contract.get("required_fields") or []) - set(headers))
        if missing:
            fail(f"artifact_missing_fields:{path_name}:{missing}")
        semantic_fields = contract.get("semantic_fields") or {}
        for field, target in semantic_fields.items():
            if field in headers and not semantic_target_valid(str(target), profile):
                fail(f"unknown_semantic_target:{path_name}:{field}:{target}")
        unknown = [
            header for header in headers
            if header not in semantic_fields
            and header not in KNOWN_COMPATIBILITY_HEADERS
            and not any(pattern.fullmatch(header) for pattern in patterns)
        ]
        if unknown:
            fail(f"undeclared_semantic_fields:{path_name}:{unknown}")
        validate_primary_key(path_name, contract.get("primary_key") or [], rows)
        for field, enum_name in (contract.get("controlled_fields") or {}).items():
            allowed = enum_values(profile, enum_name)
            invalid = sorted({
                (row.get(field) or "").strip() for row in rows
                if (row.get(field) or "").strip()
                and (row.get(field) or "").strip() not in allowed
            })
            if invalid:
                fail(f"controlled_value_violation:{path_name}:{field}:{invalid}")
    for path_name, contract in artifacts.items():
        for fk in contract.get("foreign_keys") or []:
            fields = fk.get("fields") or []
            target_path = fk.get("target")
            target_fields = fk.get("target_fields") or []
            if target_path not in cache or not fields or len(fields) != len(target_fields):
                fail(f"invalid_foreign_key_contract:{path_name}:{fields}:{target_fields}:{target_path}")
            target = key_index(cache[target_path], target_fields)
            for index, row in enumerate(cache[path_name], start=2):
                key = tuple((row.get(field) or "").strip() for field in fields)
                if not any(key) and fk.get("allow_blank"):
                    continue
                if not all(key):
                    fail(f"blank_foreign_key:{path_name}:{index}:{fields}")
                if key not in target:
                    fail(f"foreign_key_violation:{path_name}:{index}:{key}:{target_path}")
    return cache


def check_vocabulary(profile: dict[str, Any]) -> None:
    fields, rows = read_csv(VOCAB_PATH)
    expected = ["code", "label", "definition", "parent_code", "profile_version"]
    if fields != expected:
        fail(f"infiltration_vocabulary_fields:{fields}")
    codes = [row["code"].strip() for row in rows]
    enum_codes = enum_values(profile, "InfiltrationRelationEnum")
    if not codes or len(codes) != len(set(codes)) or set(codes) != enum_codes:
        fail(f"infiltration_vocabulary_profile_drift:{set(codes)}:{enum_codes}")
    for row in rows:
        if row["profile_version"] != profile["version"]:
            fail(f"infiltration_vocabulary_version:{row['code']}")
        if row["parent_code"] and row["parent_code"] not in enum_codes:
            fail(f"infiltration_vocabulary_parent:{row['code']}:{row['parent_code']}")


def check_serialisations(profile: dict[str, Any]) -> None:
    if not TTL_PATH.exists() or not PUBLIC_TTL_PATH.exists():
        fail("ontology_turtle_missing")
    source = TTL_PATH.read_text(encoding="utf-8")
    if source != PUBLIC_TTL_PATH.read_text(encoding="utf-8"):
        fail("public_ontology_turtle_drift")
    for marker in (
        'owl:versionInfo "0.4.3"', "cile:ScholarlyWork a owl:Class",
        "cile:Manifestation a owl:Class", "cile:ScreeningDecision a owl:Class",
        "cile:AccessAssessment a owl:Class", "skos:relatedMatch fabio:Work",
        "skos:relatedMatch ripe:Answer",
    ):
        if marker not in source:
            fail(f"ontology_turtle_missing_marker:{marker}")
    schema = load_json(INTERCHANGE_SCHEMA)
    if "ScholarlyWork" not in schema.get("$defs", {}):
        fail("interchange_schema_missing_core_defs")
    if profile["version"] not in schema.get("description", ""):
        fail("interchange_schema_profile_version_missing")


def check_identity_and_provenance(data: dict[str, list[dict[str, str]]]) -> None:
    papers = data["data/registry/papers.csv"]
    identifiers = data["data/registry/work_identifiers.csv"]
    paper_ids = {row["paper_id"] for row in papers}
    primary_doi_by_work: dict[str, list[str]] = defaultdict(list)
    doi_owner: dict[str, str] = {}
    for row in identifiers:
        relation = row.get("relation", "").strip()
        scheme = row.get("scheme", "").strip().lower()
        is_primary = truthy(row.get("is_primary"))
        if relation == "manifestation" and is_primary:
            fail(f"manifestation_identifier_cannot_be_primary:{row.get('identifier_id')}")
        if scheme == "doi" and is_primary and relation == "canonical":
            doi = normalise_doi(row.get("value"))
            if not doi:
                fail(f"blank_primary_doi:{row.get('identifier_id')}")
            primary_doi_by_work[row["paper_id"]].append(doi)
            previous = doi_owner.get(doi)
            if previous and previous != row["paper_id"]:
                fail(f"canonical_doi_owned_by_multiple_works:{doi}:{previous}:{row['paper_id']}")
            doi_owner[doi] = row["paper_id"]
    for paper in papers:
        work_id = paper["paper_id"]
        denormalised = normalise_doi(paper.get("doi"))
        primaries = primary_doi_by_work.get(work_id, [])
        if denormalised and (len(primaries) != 1 or primaries[0] != denormalised):
            fail(f"canonical_doi_registry_mismatch:{work_id}:{denormalised}:{primaries}")
        if not denormalised and primaries:
            fail(f"primary_doi_missing_from_papers:{work_id}:{primaries}")
    for row in data["data/registry/screening_decisions.csv"]:
        if not row.get("reviewer", "").strip() or not row.get("decision_date", "").strip():
            fail(f"screening_decision_missing_attribution:{row.get('decision_id')}")
    queue = data["data/curation/review_queue.csv"]
    actions = data["data/curation/actions.csv"]
    candidate_ids = {row["candidate_id"] for row in queue}
    if candidate_ids & paper_ids:
        fail("candidate_and_canonical_identifier_spaces_overlap")
    action_by_id = {row["action_id"]: row for row in actions}
    for action in actions:
        for field in ("actor", "decided_at", "rationale", "evidence_basis"):
            if not action.get(field, "").strip():
                fail(f"curator_action_missing_provenance:{action.get('action_id')}:{field}")
    for row in queue:
        if row.get("current_status") == "pending":
            continue
        action_id = row.get("last_action_id", "").strip()
        if not action_id or action_id not in action_by_id:
            fail(f"decided_candidate_missing_review_event:{row['candidate_id']}")


def check_candidate_coverage(data: dict[str, list[dict[str, str]]]) -> None:
    queue_ids = [row["candidate_id"] for row in data["data/curation/review_queue.csv"]]
    for path_name in (
        "data/curation/retrieval_coverage.csv",
        "data/curation/abstract_coverage.csv",
        "data/curation/access_coverage.csv",
    ):
        if [row["candidate_id"] for row in data[path_name]] != queue_ids:
            fail(f"coverage_not_one_to_one_with_candidate_queue:{path_name}")
    evidence_rows = data["data/curation/access_evidence.csv"]
    evidence_ids = {row["candidate_id"] for row in evidence_rows}
    if not evidence_ids <= set(queue_ids):
        fail(f"access_evidence_unknown_candidates:{sorted(evidence_ids - set(queue_ids))}")
    retrieval = {row["candidate_id"]: row for row in data["data/curation/retrieval_coverage.csv"]}
    abstracts = {row["candidate_id"]: row for row in data["data/curation/abstract_coverage.csv"]}
    for row in data["data/curation/access_coverage.csv"]:
        candidate_id = row["candidate_id"]
        status = row.get("access_status", "")
        if status == "open" and (not row.get("access_url", "").strip() or not row.get("evidence_source", "").strip()):
            fail(f"open_access_without_positive_evidence:{candidate_id}")
        if status == "restricted":
            # A full-text locator can legitimately point to a paywalled publisher
            # manifestation. Restriction conflicts only with *positive open-access
            # evidence*, not with the existence of a full-text URL itself.
            if retrieval.get(candidate_id, {}).get("open_access_url", "").strip():
                fail(f"restricted_conflicts_with_open_access_location:{candidate_id}")
            abstract = abstracts.get(candidate_id, {})
            if abstract.get("coverage_status") == "available" and abstract.get("match_type") == "resolved_pdf":
                fail(f"restricted_conflicts_with_verified_public_pdf:{candidate_id}")
            if candidate_id in evidence_ids:
                fail(f"restricted_conflicts_with_assisted_open_evidence:{candidate_id}")
            if not row.get("evidence_source", "").strip() or not row.get("evidence_detail", "").strip():
                fail(f"restricted_without_closed_evidence:{candidate_id}")
    for path_name in ("data/curation/abstract_coverage.csv", "data/curation/retrieval_coverage.csv"):
        headers, _ = read_csv(ROOT / path_name)
        for field in headers:
            lowered = field.lower()
            if lowered in CONTENT_FORBIDDEN_HEADERS or (path_name.endswith("retrieval_coverage.csv") and "body" in lowered):
                fail(f"coverage_persists_content:{path_name}:{field}")


def check_private_v2_contract(profile: dict[str, Any]) -> None:
    import sqlite3
    module = load_json(ROOT / "ontology/modules/review-v2.json")
    if module["profile_version"] != profile["version"]:
        fail("v2_profile_version_mismatch")
    connection = sqlite3.connect(":memory:")
    for migration in module["migrations"]:
        connection.executescript((ROOT / migration).read_text())
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if tables != set(module["tables"]):
        fail("unmapped_private_v2_table")
    for table, contract in module["tables"].items():
        if contract["class"] not in profile["classes"]:
            fail(f"unknown_v2_class:{table}")
        fields = {row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')}
        if fields != set(contract["fields"]):
            fail(f"unmapped_private_v2_field:{table}")
        for field in contract["fields"].values():
            if field["slot"] not in profile["slots"]:
                fail(f"unknown_private_v2_slot:{table}")
        if connection.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]:
            fail(f"v2_migration_must_start_empty:{table}")
    for table in module["append_only_tables"]:
        for action in ("update", "delete"):
            if not connection.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", (f"{table}_no_{action}",)).fetchone():
                fail(f"missing_append_only_guard:{table}:{action}")
    if "slr:IncludedSource" in profile["classes"]["ScholarlyWork"].get("exact_mappings", []):
        fail("work_is_not_an_inclusion")
    connection.close()


def check_extraction_relations(profile: dict[str, Any]) -> None:
    module = load_json(ROOT / 'ontology/modules/extraction-relations.json')
    if module['profile_version'] != profile['version']:
        fail('extraction_relations_profile_mismatch')
    connection = sqlite3.connect(':memory:')
    for path in sorted((ROOT / 'curator-app/migrations').glob('*.sql')):
        connection.executescript(path.read_text())
    for table, mapping in module['tables'].items():
        if mapping['class'] not in profile['classes']:
            fail('extraction_relation_class_unmapped')
        fields = {row[1] for row in connection.execute(f'PRAGMA table_info({table})')}
        if fields != set(mapping['fields']) or set(mapping['fields'].values()) - set(profile['slots']):
            fail('extraction_relation_field_unmapped:' + table)
        for action in ['update', 'delete']:
            if not connection.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", (f'{table}_no_{action}',)).fetchone():
                fail('extraction_relation_history_unprotected:' + table)
    schema = load_json(ROOT / 'schema/paper-enrichment.schema.json')
    definitions = {'overview': schema['properties'], 'studies': schema['$defs']['study']['properties'],
                   'datasets': schema['$defs']['dataset']['properties'], 'analyses': schema['$defs']['analysis']['properties'],
                   'variable_uses': schema['$defs']['variable_use']['properties'], 'findings': schema['$defs']['finding']['properties']}
    for scope, props in definitions.items():
        if set(module['fact_fields'][scope]) != {k for k, v in props.items() if v.get('$ref') == '#/$defs/fact'}:
            fail('extraction_fact_coverage_mismatch:' + scope)
    connection.close()


def check_annotation_archive(profile: dict[str, Any]) -> None:
    module = load_json(ROOT / 'ontology/modules/annotation-archive.json')
    if module['profile_version'] != profile['version']:
        fail('annotation_archive_profile_mismatch')
    projection = module['public_projection']
    terms = set(profile['slots']) | set(profile['classes']) | {'schema:version', 'schema:hasPart'}
    if (projection['version'] != 'CILE-PUBLIC-ANNOTATIONS-1'
            or set(projection['fields'].values()) - terms
            or not (ROOT / projection['projector']).is_file()):
        fail('annotation_projection_unmapped')
    connection = sqlite3.connect(':memory:')
    for path in sorted((ROOT / 'curator-app/migrations').glob('*.sql')):
        connection.executescript(path.read_text())
    for table, mapping in module['tables'].items():
        if mapping['class'] not in profile['classes']:
            fail('annotation_archive_class_unmapped')
        fields = {r[1] for r in connection.execute(f'PRAGMA table_info({table})')}
        if fields != set(mapping['fields']) or set(mapping['fields'].values()) - set(profile['slots']):
            fail('annotation_archive_field_unmapped:' + table)
        for action in ['update', 'delete']:
            if table == 'enrichment_annotation_heads' and action == 'update':
                continue
            if not connection.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", (f'{table}_no_{action}',)).fetchone():
                fail('annotation_archive_history_unprotected:' + table)
    for guard in ['enrichment_annotation_head_identity', 'enrichment_annotation_no_republish', 'enrichment_annotation_field_scope', 'enrichment_annotation_class_scope']:
        if not connection.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", (guard,)).fetchone():
            fail('annotation_archive_guard_missing:' + guard)
    connection.close()


def check_surveillance_source_policy(profile: dict[str, Any]) -> None:
    """Version source restrictions without changing any scientific concept."""
    module = load_json(ROOT / "ontology/modules/daily-calendar.json")
    contract = module["surveillance_contract"]
    if module["profile_version"] != profile["version"] or contract["source_class"] not in profile["classes"] or contract["source_slot"] not in profile["slots"]:
        fail("unmapped_surveillance_source_policy")
    if contract["protocol_version"] != "CILE-DAILY-v4" or contract["schema_version"] != 3:
        fail("invalid_surveillance_source_policy_version")
    sys.path.insert(0, str(ROOT))
    from scripts.metrics.extra_runs import FIELDS as EXTRA_FIELDS
    extra = module["extraordinary_executions"]
    if extra["class"] != "SearchActivity" or extra["identity_slot"] not in profile["classes"]["SearchActivity"]["slots"] or set(extra["public_fields"]) != EXTRA_FIELDS:
        fail("unmapped_extra_execution_projection")
    public = load_json(ROOT / "schema/research-stats.schema.json")
    if set(public["properties"]["extraRuns"]["items"]["properties"]) != EXTRA_FIELDS:
        fail("extra_execution_public_schema_drift")
    current = load_json(ROOT / contract["schema"])
    legacy = load_json(ROOT / contract["legacy_schema"])
    retained_v2 = load_json(ROOT / contract["retained_v2_schema"])
    source_contracts = (
        (current, 3, ["Exa", "Parallel Search"], 1),
        (retained_v2, 2, ["Exa"], 1),
        (legacy, 1, ["Consensus", "Exa"], 2),
    )
    for schema, version, names, cardinality in source_contracts:
        properties = schema["properties"]
        if properties["schema_version"]["const"] != version or properties["expected_sources"]["items"]["enum"] != names:
            fail("surveillance_schema_source_drift")
        for key in ("expected_sources", "sources"):
            if properties[key]["minItems"] != cardinality or properties[key]["maxItems"] != cardinality:
                fail("surveillance_schema_cardinality_drift")
    cycle = load_json(ROOT / "config/archive-cycle.json")
    if module["scopes"][cycle["review_id"]]["expected_sources"] != ["Exa"] or module["scopes"]["legacy"]["expected_sources"] != ["Consensus", "Exa"]:
        fail("calendar_source_policy_drift")


def check_intake_access_contract(profile: dict[str, Any]) -> None:
    sys.path.insert(0, str(ROOT))
    from scripts.intake_open_access import FIELDS, SNAPSHOT_FIELDS, validate_snapshots
    module = load_json(ROOT / "ontology/modules/intake-open-access.json")
    schema = load_json(ROOT / module["schema"])
    if module["profile_version"] != profile["version"] or set(module["classes"]) - set(profile["classes"]):
        fail("unmapped_intake_access_class")
    if set(module["receipt_fields"]) != FIELDS or set(module["snapshot_fields"]) != SNAPSHOT_FIELDS:
        fail("unmapped_intake_access_fields")
    slots = set(module["receipt_fields"].values()) | {v["slot"] for v in module["snapshot_fields"].values() if "slot" in v}
    if slots - set(profile["slots"]) or set(schema["required"]) != FIELDS or set(schema["properties"]) != FIELDS or schema["additionalProperties"] is not False:
        fail("intake_access_schema_mapping_drift")
    from scripts.intake_open_access import validate_snapshot_mapping
    try:
        validate_snapshot_mapping(module, profile)
        validate_snapshots(ROOT)
    except (ValueError, KeyError, TypeError) as exc:
        fail(f"intake_access_provenance:{exc}")


def check_enrichment_contract(profile: dict[str, Any]) -> None:
    module = load_json(ROOT / "ontology/modules/paper-enrichment.json")
    schema = load_json(ROOT / module["schema"])
    if module["profile_version"] != profile["version"] or module["schema_class"] not in profile["classes"]:
        fail("enrichment_profile_mismatch")
    fields: set[str] = set()
    def visit(spec: dict[str, Any], pointer: str) -> None:
        if "properties" in spec:
            if spec.get("additionalProperties") is not False:
                fail("enrichment_schema_must_be_closed:" + pointer)
            for name, child in spec["properties"].items():
                path = pointer + "/properties/" + name
                fields.add(path)
                visit(child, path)
        if "items" in spec:
            visit(spec["items"], pointer + "/items")
    visit(schema, "")
    for name, spec in schema.get("$defs", {}).items():
        visit(spec, "/$defs/" + name)
    if fields != set(module["schema_field_slots"]) or set(module["schema_field_slots"].values()) - set(profile["slots"]):
        fail("unmapped_enrichment_schema_field")
    codebook = load_json(ROOT / module["codebook"])
    expected = set(profile["enums"]["ClinicalContributionEnum"]["permissible_values"])
    codes = {item["code"] for item in codebook["categories"]}
    if codes != expected or set(schema["$defs"]["framework"]["properties"]["primary"]["enum"]) - {None} != expected:
        fail("enrichment_framework_vocabulary_drift")



def check_public_research_contract(profile: dict[str, Any]) -> None:
    module = load_json(ROOT / "ontology/modules/public-paper-research.json")
    schema = load_json(ROOT / module["schema"])
    private = load_json(ROOT / "schema/paper-enrichment.schema.json")
    fields: set[str] = set()
    def visit(spec: dict[str, Any], pointer: str) -> None:
        if "properties" in spec:
            if spec.get("additionalProperties") is not False or set(spec.get("required", [])) != set(spec["properties"]):
                fail("public_research_schema_not_closed:" + pointer)
            for name, child in spec["properties"].items():
                path = pointer + "/properties/" + name
                fields.add(path)
                visit(child, path)
        if "items" in spec:
            visit(spec["items"], pointer + "/items")
    visit(schema, "")
    for name, spec in schema.get("$defs", {}).items():
        visit(spec, "/$defs/" + name)
    standard = {"schema:version", "schema:about", "schema:creativeWorkStatus", "schema:hasPart",
                "schema:conditionsOfAccess", "schema:additionalType", "prov:wasDerivedFrom", "prov:wasGeneratedBy"}
    if (module["profile_version"] != profile["version"] or module["schema_class"] not in profile["classes"]
            or fields != set(module["schema_field_slots"])
            or set(module["schema_field_slots"].values()) - set(profile["slots"]) - standard):
        fail("public_research_mapping_drift")
    if schema["$defs"] != private["$defs"]:
        fail("public_research_scientific_semantics_drift")
    research = schema["properties"]["research"]["properties"]
    if research["assessment_state"] != {"const": "unreviewed_proposal"}:
        fail("public_research_false_confirmation")
    if {"target_id", "input_sha256", "generated_by", "analyst_limitations", "source_ids"} & set(research):
        fail("public_research_private_fields")
    if set(research["spans"]["items"]["properties"]) != {"id", "source_id", "locator"}:
        fail("public_research_private_spans")


def check_paper_taxonomy_contract(profile: dict[str, Any]) -> None:
    """Keep reading suggestions distinct from scientific classifications and decisions."""
    from scripts.curation import build_paper_taxonomy as taxonomy, taxonomy_rules

    module = load_json(ROOT / "ontology/modules/paper-taxonomy.json")
    if (module["profile_version"] != profile["version"]
            or module["class"] != "AssistantRecommendation" or module["target_class"] != "CandidateRecord"
            or {module["class"], module["target_class"]} - set(profile["classes"])
            or module.get("scientific_decision") is not False or module.get("calibration_evidence") is not False
            or module["public_artifact"] != "site/paper-taxonomy.json"
            or module["method"] != taxonomy.METHOD):
        fail("paper_taxonomy_scope_drift")

    codebook = load_json(ROOT / module["codebook"])
    labels = {item["code"]: item["label"] for item in codebook["categories"]}
    if (module["category_enum"] != "ClinicalContributionEnum"
            or enum_values(profile, module["category_enum"]) != set(labels)
            or labels != taxonomy_rules.LABELS or len(labels) != len(codebook["categories"])
            or codebook["version"] != taxonomy.CODEBOOK):
        fail("paper_taxonomy_vocabulary_drift")

    routes = module["review_routes"]
    if routes != {"proposed": ["routine", "sample"], "outside_framework": ["routine", "sample"],
                  "conflict": ["exception"], "insufficient_evidence": ["await_source"],
                  "unavailable": ["await_source"]}:
        fail("paper_taxonomy_routing_drift")
    # Validate the current projection in memory, including on a clean checkout before Pages builds.
    payload = taxonomy.build_payload(ROOT)
    fields, envelope = module["public_fields"], module["envelope_fields"]
    if (set(envelope) != set(payload) or set(fields) != taxonomy.FIELDS
            or not all(semantic_target_valid(v, profile) for v in [*fields.values(), *envelope.values()])
            or fields["id"] != "candidate_id" or fields["status"] != "schema:creativeWorkStatus"
            or fields["review"] != "schema:additionalType" or payload["schemaVersion"] != 1
            or payload["method"] != module["method"] or payload["codebook"] != codebook["version"]):
        fail("paper_taxonomy_mapping_drift")
    for row in payload["records"]:
        if set(row) != taxonomy.FIELDS or row["review"] not in routes.get(row["status"], []):
            fail("unmapped_paper_taxonomy_record")
        if row["status"] == "proposed":
            codes = [row["primary"], *row["secondary"]]
            if not row["evidence"] or len(set(codes)) != len(codes) or set(codes) - labels.keys():
                fail("invalid_paper_taxonomy_suggestion")
        elif row["primary"] is not None or row["secondary"]:
            fail("paper_taxonomy_abstention_has_category")


def check_research_atlas_contract(profile: dict[str, Any]) -> None:
    """Keep summary-based places and affiliations separate from study evidence."""
    from scripts.metrics import atlas_affiliations, atlas_places

    module = load_json(ROOT / "ontology/modules/research-atlas.json")
    places, affiliations = module["places"], module["affiliations"]
    if (module["profile_version"] != profile["version"] or module["target_class"] != "CandidateRecord"
            or module["register"] != "site/data/paper-register.json"
            or module["category_mapping"] != "ontology/modules/paper-taxonomy.json"
            or any(module.get(k) is not False for k in (
                "scientific_decision", "canonical_identity", "scientific_study_geography"))
            or places["class"] != "AssistantRecommendation" or places["method"] != atlas_places.METHOD
            or places["builder"] != "scripts/metrics/atlas_places.py"
            or affiliations["builder"] != "scripts/metrics/atlas_affiliations.py"
            or affiliations["class"] != "MetadataAssertion"
            or set(affiliations["statuses"]) != atlas_affiliations.OUTCOMES
            or {places["class"], affiliations["class"], module["target_class"]} - set(profile["classes"])
            or places["artifact"] != "site/atlas-places.json"
            or affiliations["artifact"] != "site/atlas-affiliations.json"
            or module["basemap"]["artifact"] != "site/atlas-world.json"):
        fail("research_atlas_scope_drift")

    # Pages builds the synopsis layer later. Reconstruct it offline from governed
    # inputs. The affiliation snapshot is independent and can predate new records.
    projected = atlas_places.build_payload(ROOT)
    snapshot = atlas_affiliations.validate_snapshot(load_json(ROOT / affiliations["artifact"]))
    for spec, payload, field, nested, extra in (
        (places, projected, "places", "place", set()),
        (affiliations, snapshot, "institutions", "institution", {"status"}),
    ):
        mappings = [spec["envelope"], spec["record"], spec[nested]]
        if (payload["schemaVersion"] != 1 or set(spec["envelope"]) != set(payload)
                or not all(semantic_target_valid(value, profile) for m in mappings for value in m.values())
                or set(spec["record"]) != {"id", "inputSha256", "sourceUrl", field} | extra
                or spec["record"].get("id") != "candidate_id"
                or spec["record"].get("inputSha256") != "v2_input_sha256"
                or spec["record"].get("sourceUrl") != "prov:wasDerivedFrom"):
            fail("research_atlas_mapping_drift:" + field)
        for row in payload["records"]:
            if (set(row) != set(spec["record"]) or field not in row
                    or any(set(item) != set(spec[nested]) for item in row[field])):
                fail("research_atlas_unmapped_record:" + field)
    if (places["record"].get("places") != "schema:spatialCoverage"
            or places["place"] != {"country": "schema:identifier", "evidence": "evidence_locator"}
            or affiliations["record"].get("institutions") != "schema:affiliation"
            or affiliations["institution"] != {"id": "v2_affiliation_id", "name": "schema:name",
                                               "country": "schema:addressCountry", "type": "schema:additionalType"}):
        fail("research_atlas_geographical_role_drift")


def check_delivery_contract(profile: dict[str, Any]) -> None:
    """Check every additive delivery table, public/import field and assessed-fact role."""
    def valid_slot(value: str) -> bool:
        return value in profile["slots"] or (":" in value and value.split(":", 1)[0] in profile["prefixes"])
    def schema_fields(spec: dict[str, Any], pointer: str = "") -> set[str]:
        result: set[str] = set()
        if isinstance(spec.get("type"), list) and any(not isinstance(x, str) for x in spec["type"]):
            fail("delivery_invalid_schema_type:" + pointer)
        if "properties" in spec:
            if spec.get("additionalProperties") is not False or set(spec.get("required", [])) != set(spec["properties"]):
                fail("delivery_schema_not_closed:" + pointer)
            for name, child in spec["properties"].items():
                path = pointer + "/properties/" + name
                result.add(path); result.update(schema_fields(child, path))
        if "items" in spec:
            result.update(schema_fields(spec["items"], pointer + "/items"))
        return result
    assets = load_json(ROOT / "ontology/modules/enrichment-delivery-assets.json")
    index = load_json(ROOT / "ontology/modules/public-enrichment-index.json")
    with sqlite3.connect(":memory:") as db:
        for migration in assets["migrations"]:
            db.executescript((ROOT / migration).read_text())
        for table, contract in assets["tables"].items():
            if contract["class"] not in profile["classes"]:
                fail("delivery_unmapped_class:" + table)
            fields = {row[1] for row in db.execute(f'PRAGMA table_info("{table}")')}
            if fields != set(contract["fields"]) or not all(valid_slot(v) for v in contract["fields"].values()):
                fail("delivery_unmapped_table:" + table)
            for action in ("update", "delete"):
                if not db.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", (f"{table}_no_{action}",)).fetchone():
                    fail("delivery_mutable_history:" + table)
    mappings = {**assets["schemas"], index["schema"]: index}
    for path, contract in mappings.items():
        fields = schema_fields(load_json(ROOT / path))
        if fields != set(contract["schema_field_slots"]) or not all(valid_slot(v) for v in contract["schema_field_slots"].values()):
            fail("delivery_unmapped_schema:" + path)
    policy = load_json(ROOT / "ontology/modules/completion-policy.json")
    extraction = load_json(ROOT / "schema/paper-enrichment.schema.json")
    groups = {"root": extraction["properties"], **{group: extraction["$defs"][name]["properties"] for group, name in {
        "studies":"study", "datasets":"dataset", "analyses":"analysis", "variable_uses":"variable_use", "findings":"finding"}.items()}}
    for group, props in groups.items():
        expected = {key for key, spec in props.items() if spec.get("$ref") == "#/$defs/fact"}
        mandatory, optional = set(policy["mandatory"][group]), set(policy["optional"][group])
        if mandatory & optional or mandatory | optional != expected:
            fail("delivery_fact_policy_drift:" + group)
    checkpoint = load_json(ROOT / "ontology/modules/query-checkpoint.json")
    from scripts.query_checkpoint import FIELDS, ROW, ISSUE
    if checkpoint["class"] not in profile["classes"] or checkpoint["checkpoint_issue"] != ISSUE or not (FIELDS | ROW) <= set(checkpoint["fields"]):
        fail("delivery_checkpoint_mapping")
    if any(module["profile_version"] != profile["version"] for module in [assets, index, policy, checkpoint]):
        fail("delivery_profile_drift")


def validate_all(*, quiet: bool = False) -> dict[str, int | str]:
    profile = load_json(PROFILE_PATH)
    external = load_json(EXTERNAL_PATH)
    contracts = load_json(CONTRACT_PATH)
    check_profile(profile, external)
    check_private_v2_contract(profile)
    check_enrichment_contract(profile)
    check_extraction_relations(profile)
    check_annotation_archive(profile)
    check_public_research_contract(profile)
    check_paper_taxonomy_contract(profile)
    check_research_atlas_contract(profile)
    check_delivery_contract(profile)
    check_surveillance_source_policy(profile)
    check_intake_access_contract(profile)
    registration = load_json(ROOT / "ontology/modules/paper-register.json")
    from scripts.curation.build_paper_register import FIELDS as REGISTER_FIELDS
    if (registration["profile_version"] != profile["version"] or registration["class"] != "CandidateRecord"
            or set(registration["public_fields"]) != REGISTER_FIELDS
            or set(registration["public_fields"].values()) - set(profile["slots"])
            or registration["pending_access_value"] not in profile["enums"]["OpenAccessVerificationEnum"]["permissible_values"]):
        fail("unmapped_paper_register")
    registration_schema = load_json(ROOT / registration["run_schema"])
    registration_sources = registration_schema["properties"]["expected_sources"]
    if (
        registration_schema["properties"]["schema_version"]["const"] != 3
        or registration_sources["items"]["enum"] != ["Exa", "Parallel Search"]
        or registration_sources["minItems"] != 1
        or registration_sources["maxItems"] != 1
    ):
        fail("invalid_registration_surveillance_schema")

    cycle_contract = load_json(ROOT / "ontology/modules/archive-cycle.json")
    cycle = load_json(ROOT / cycle_contract["artifact"])
    if cycle_contract["profile_version"] != profile["version"] or cycle_contract["class"] not in profile["classes"]:
        fail("invalid_archive_cycle_contract")
    if set(cycle) != set(cycle_contract["fields"]) or set(cycle_contract["fields"].values()) - set(profile["slots"]):
        fail("unmapped_archive_cycle_fields")
    check_vocabulary(profile)
    check_serialisations(profile)
    data = check_contracts(profile, contracts)
    check_identity_and_provenance(data)
    check_candidate_coverage(data)
    result: dict[str, int | str] = {
        "profile_version": str(profile["version"]),
        "governed_artifacts": len(contracts["artifacts"]),
        "canonical_works": len(data["data/registry/papers.csv"]),
        "candidates": len(data["data/curation/review_queue.csv"]),
    }
    if not quiet:
        print(json.dumps(result, sort_keys=True))
        print("[OK] CILE ontology conformance passed.")
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()
    validate_all(quiet=args.quiet)


if __name__ == "__main__":
    try:
        main()
    except (csv.Error, json.JSONDecodeError, OSError, OntologyError) as exc:
        print(f"[FAIL] {exc}")
        raise SystemExit(1)
