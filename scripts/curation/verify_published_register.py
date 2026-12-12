#!/usr/bin/env python3
"""Verify served bibliography and enriched paper-sheet content after deployment.

Saved intake, merge and deployment acceptance are not served-publication evidence.
This verifier makes no scientific or access decision.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.curation.build_paper_register import FIELDS
from scripts.curation.build_paper_support import validate_payload as support_index
from scripts.curation import build_paper_taxonomy as taxonomy
from scripts.metrics import atlas_affiliations, atlas_places
MAX_BYTES = 16 * 1024 * 1024
RENDERER_ASSETS = ('paper-register.js', 'paper-sheet-support.js', 'paper-sheet-research.js',
                   'paper-sheet-manual.js', 'paper-taxonomy.js',
                   'workspace.js', 'index.html', 'styles.css', 'classic-site.css', 'application.css',
                   'reading.css', 'public.css', 'paper-reader.js', 'pdf-pages.mjs', 'pdf-pages.css',
                   'navigation.css', 'navigation.js', 'catalogue.js', 'sheet-layout.css',
                   'reading-export.js', 'reading-export.css', 'atlas-preview.svg',
                   'study-pair.js', 'study-compare.js', 'study-compare.css', 'study-desk.mjs',
                   'study-desk.css', 'pdf-text.mjs', 'study-marks.mjs',
                   'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
                   'bibliometrics.js', 'categorisation-statistics.js', 'geography-statistics.js',
                   'database.html', 'database.css', 'database.js', 'stats.html',
                   'atlas.html', 'atlas.css', 'atlas.js', 'atlas-model.js',
                   'atlas-world.json', 'atlas-affiliations.json',
                   'bibliometrics.css', 'statistics-notice.css', 'method.html', 'method.css',
                   'model.html', 'model.css', 'curate.html', 'curator-shell.css',
                   'curator-reading.css', 'curator-queue.css', 'enrichment.html',
                   'review-v2.html', 'aml.html', '404.html')

def record_index(payload: dict) -> dict[str, dict]:
    if not isinstance(payload, dict) or payload.get('schemaVersion') != 1:
        raise ValueError('Unsupported public-register envelope')
    records = payload.get('records')
    if not isinstance(records, list):
        raise ValueError('Public records must be a list')
    result = {}
    for row in records:
        if not isinstance(row, dict) or set(row) != FIELDS:
            raise ValueError('Public-register field allowlist mismatch')
        candidate_id = row.get('id')
        if not isinstance(candidate_id, str) or not candidate_id.strip() or candidate_id in result:
            raise ValueError('Public candidate IDs must be nonblank and unique')
        result[candidate_id] = row
    return result

def compare_registers(expected: dict, actual: dict) -> dict:
    required, served = record_index(expected), record_index(actual)
    missing = sorted(required.keys() - served.keys())
    changed = sorted(cid for cid in required.keys() & served.keys() if required[cid] != served[cid])
    if missing or changed:
        raise ValueError(f'Public register mismatch: missing={missing[:10]}, changed={changed[:10]}')
    canonical = json.dumps(expected, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
    return {'expected_records': len(required), 'served_records': len(served),
            'missing_records': 0, 'changed_records': 0,
            'expected_payload_sha256': hashlib.sha256(canonical).hexdigest()}

def compare_support(expected: dict, actual: dict) -> dict:
    required, served = support_index(expected), support_index(actual)
    missing = sorted(required.keys() - served.keys())
    changed = sorted(cid for cid in required.keys() & served.keys() if required[cid] != served[cid])
    if missing or changed:
        raise ValueError(f'Public sheet support mismatch: missing={missing[:10]}, changed={changed[:10]}')
    return {'expected_records': len(required), 'served_records': len(served),
            'reading_aids': sum(bool(r['readingAid'] and r['readingAid']['synopsis']) for r in required.values()),
            'abstract_availability_verified': sum(bool(r['abstract'] and r['abstract']['status'] == 'available') for r in required.values()),
            'retrieval_metadata': sum(r['retrieval'] is not None for r in required.values()),
            'access_assessments': sum(r['access'] is not None for r in required.values()),
            'missing_records': 0, 'changed_records': 0}

def public_bytes(url: str) -> bytes:
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.hostname != 'colazeta.github.io' or parsed.username or parsed.password:
        raise ValueError('Only the authorised credential-free public Pages origin is allowed')
    request = Request(url, headers={'Cache-Control': 'no-cache', 'Accept': 'application/json',
                                  'User-Agent': 'CILE-publication-verification/1'})
    with urlopen(request, timeout=25) as response:
        if response.status != 200 or urlsplit(response.url).hostname != parsed.hostname:
            raise ValueError('Unexpected public response or redirect')
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError('Public register exceeds the bounded read size')
    return body

def verify_taxonomy(base_url: str, site: Path, register: dict, support: dict) -> dict:
    """Attest the released suggestions and the public inputs used by the reader."""
    expected = json.loads((site / 'paper-taxonomy.json').read_text(encoding='utf-8'))
    body = public_bytes(base_url + '/paper-taxonomy.json')
    served = json.loads(body)
    if (not isinstance(served, dict) or set(served) != {'schemaVersion', 'method', 'codebook', 'records'}
            or served['schemaVersion'] != 1 or served['method'] != taxonomy.METHOD
            or served['codebook'] != taxonomy.CODEBOOK or not isinstance(served['records'], list)
            or taxonomy.digest(served) != taxonomy.digest(expected)):
        raise ValueError('Public paper taxonomy mismatch')
    # A mixed release could otherwise match the local file but fail in the reader.
    records = record_index(register)
    aids = support_index(support)
    rows = served['records']
    if records.keys() != aids.keys() or len(rows) != len(records):
        raise ValueError('Public paper taxonomy coverage mismatch')
    for row, cid in zip(rows, sorted(records)):
        if (not isinstance(row, dict) or set(row) != taxonomy.FIELDS or row['id'] != cid
                or row['inputSha256'] != taxonomy.digest({'record': records[cid], 'readingAid': aids[cid]['readingAid']})):
            raise ValueError('Public paper taxonomy input mismatch')
    return {'method': served['method'], 'codebook': served['codebook'],
            'served_records': len(rows), 'served_bytes_sha256': hashlib.sha256(body).hexdigest(),
            'status_counts': dict(Counter(r['status'] for r in rows)),
            'review_counts': dict(Counter(r['review'] for r in rows)),
            'primary_counts': dict(Counter(r['primary'] for r in rows if r['primary']))}

def verify_atlas_places(base_url: str, site: Path, register: dict, support: dict) -> dict:
    """Rebuild from the delivered register and synopses and the attested taxonomy."""
    orientations = json.loads((site / 'paper-taxonomy.json').read_text(encoding='utf-8'))
    rebuilt = atlas_places.build_payload(site.parent, register, support, orientations)
    expected = (site / 'atlas-places.json').read_bytes()
    body = public_bytes(base_url + '/atlas-places.json')
    if body != expected or taxonomy.digest(json.loads(body)) != taxonomy.digest(rebuilt):
        raise ValueError('Public atlas synopsis places mismatch')
    rows = rebuilt['records']
    return {'method': rebuilt['method'], 'served_records': len(rows),
            'served_bytes_sha256': hashlib.sha256(body).hexdigest(),
            'distinct_countries': len({p['country'] for r in rows for p in r['places']})}


def atlas_affiliation_coverage(body: bytes, register: dict) -> dict:
    """Count only links that are still applicable to the current register."""
    snapshot = atlas_affiliations.validate_snapshot(json.loads(body))
    records = record_index(register)
    frequencies = Counter(atlas_affiliations.doi_key(r['doi']) for r in records.values())
    matched = []
    for row in snapshot['records']:
        record = records.get(row['id'])
        if record and row['status'] == 'matched' and row['inputSha256'] == atlas_affiliations.digest(record):
            doi = atlas_affiliations.doi_key(record['doi'])
            if atlas_affiliations.DOI.fullmatch(doi) and frequencies[doi] == 1:
                matched.append(row)
    education = [{i['id'] for i in r['institutions'] if i['type'] == 'education'} for r in matched]
    countries = [{i['country'] for i in r['institutions'] if i['country']} for r in matched]
    return {'snapshot_date': snapshot['checkedAt'], 'snapshot_records': len(snapshot['records']),
            'current_matched_records': len(matched),
            'distinct_institutions': len({i['id'] for r in matched for i in r['institutions']}),
            'distinct_education_institutions': len(set().union(*education)),
            'records_with_education': sum(bool(ids) for ids in education),
            'distinct_countries': len(set().union(*countries)),
            'records_with_multiple_countries': sum(len(codes) > 1 for codes in countries)}


def verify_sheet_support(register_url: str, expected_register: Path, served_register: dict | None = None) -> dict:
    # The existing archive workflow calls this verifier after its normal build.
    # Missing support or stale entry documents/styles fail publication verification.
    # Pages attests static private-console shells only, never Worker/authenticated state.
    site = expected_register.parent.parent
    suffix = '/data/paper-register.json'
    if not register_url.endswith(suffix):
        raise ValueError('Unexpected public-register path for sheet verification')
    base_url = register_url[:-len(suffix)]
    expected = json.loads((site / 'paper-support.json').read_text(encoding='utf-8'))
    body = public_bytes(base_url + '/paper-support.json')
    served = json.loads(body)
    receipt = compare_support(expected, served)
    receipt['served_bytes_sha256'] = hashlib.sha256(body).hexdigest()
    if served_register is None:
        served_register = json.loads(expected_register.read_text(encoding='utf-8'))
    receipt['taxonomy'] = verify_taxonomy(base_url, site, served_register, served)
    receipt['atlas_synopsis_places'] = verify_atlas_places(base_url, site, served_register, served)
    receipt['renderer_assets'] = {}
    for name in RENDERER_ASSETS:
        local = (site / name).read_bytes()
        served = public_bytes(base_url + '/' + name)
        if served != local:
            raise ValueError('Public sheet renderer is stale: ' + name)
        receipt['renderer_assets'][name] = hashlib.sha256(served).hexdigest()
        if name == 'atlas-affiliations.json':
            receipt['atlas_affiliations'] = atlas_affiliation_coverage(served, served_register)
    return receipt

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--expected', type=Path, required=True)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--attempts', type=int, default=9)
    parser.add_argument('--retry-seconds', type=int, default=10)
    args = parser.parse_args()
    if not 1 <= args.attempts <= 12 or not 0 <= args.retry_seconds <= 30:
        parser.error('Retry settings exceed the bounded publication check')
    expected = json.loads(args.expected.read_text())
    record_index(expected)
    error = ''
    for attempt in range(1, args.attempts + 1):
        try:
            body = public_bytes(args.url)
            served = json.loads(body)
            receipt = compare_registers(expected, served)
            receipt['paper_sheet_support'] = verify_sheet_support(args.url, args.expected, served)
            receipt.update(url=args.url, verified_at=datetime.now(timezone.utc).isoformat(),
                           served_bytes_sha256=hashlib.sha256(body).hexdigest(), attempt=attempt,
                           workflow_run_id=os.environ.get('GITHUB_RUN_ID'),
                           scope='provisional_bibliography_and_public_reading_support')
            args.receipt.write_text(json.dumps(receipt, indent=2) + '\n')
            print(json.dumps(receipt, sort_keys=True))
            return
        except (OSError, ValueError) as exc:
            error = str(exc)
            print(f'Publication read-back attempt {attempt}/{args.attempts}: {error}', file=sys.stderr)
            if attempt < args.attempts:
                time.sleep(args.retry_seconds)
    raise SystemExit('Served candidate publication was not verified: ' + error)

if __name__ == '__main__':
    main()
