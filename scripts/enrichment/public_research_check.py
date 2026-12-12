#!/usr/bin/env python3
"""Read-only source-to-public research check; never request or log raw proposals."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
from datetime import datetime, timezone
from urllib.parse import urlencode, urlsplit, parse_qs
from urllib.request import Request
from urllib.error import HTTPError, URLError
from scripts.enrichment.service_client import call, current_commit, _PRIVATE_HTTP, ORIGIN


PUBLIC_ORIGIN = 'https://colazeta.github.io'
REGISTER_URL = PUBLIC_ORIGIN + '/criminal_infiltration_in_legal_economy_review/data/paper-register.json'


class PublicFetchError(RuntimeError):
    """Bounded transport metadata only, never response bodies or credentials."""
    def __init__(self, code, *, status=None, content_type=None):
        self.details = {'code': code}
        if status is not None:
            self.details['http_status'] = status
        if content_type is not None:
            self.details['content_type'] = content_type if content_type in {'application/json', 'text/html', 'text/plain'} else 'other'
        super().__init__(code)


def public_get(url):
    # Explicit public identity, no cookie/signature/session, no redirects. Check
    # the actual cross-origin browser contract rather than a privileged route.
    parsed = urlsplit(url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    research = (parsed.scheme == 'https' and parsed.netloc == urlsplit(ORIGIN).netloc
                and parsed.path in {'/api/public-paper-research', '/api/public-annotations'} and not parsed.fragment
                and set(query) == {'id'} and len(query['id']) == 1
                and re.fullmatch(r'CAND-[A-Za-z0-9-]{1,100}', query['id'][0]))
    if not research and url != REGISTER_URL:
        raise RuntimeError('unexpected_public_origin')
    headers = {'Accept': 'application/json', 'Cache-Control': 'no-cache',
               'User-Agent': 'cile-public-research-check/1.0'}
    if research:
        headers['Origin'] = PUBLIC_ORIGIN
    try:
        with _PRIVATE_HTTP.open(Request(url, headers=headers), timeout=25) as response:
            if research and response.headers.get('Access-Control-Allow-Origin') != PUBLIC_ORIGIN:
                raise PublicFetchError('public_cors_mismatch')
            raw = response.read(4_000_001)
    except HTTPError as error:
        content_type = error.headers.get('Content-Type', '').split(';')[0].strip().lower()
        raise PublicFetchError('public_http_error', status=error.code, content_type=content_type) from None
    except (URLError, TimeoutError):
        raise PublicFetchError('public_transport_failure') from None
    if len(raw) > 4_000_000:
        raise PublicFetchError('public_response_limit')
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        raise PublicFetchError('public_decode_failure') from None


def digest(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def normal_doi(value):
    return re.sub(r'^https?://(?:dx\.)?doi\.org/', '', str(value or '').strip(), flags=re.I).lower()


DIAGNOSTICS = {
    'current_full_text_proposals_verified', 'withheld_normalised_read', 'withheld_source_read',
    'withheld_proposal_integrity', 'withheld_source_integrity', 'withheld_extraction_validation',
    'withheld_projection_shape', 'withheld_private_content', 'withheld_source_overlap_check',
}


def projection_diagnostics(audit):
    # Older deployments have no evidence for these counts. Never impute zero.
    d = audit.get('diagnostics')
    if d is None:
        return None
    if (not isinstance(d, dict) or set(d) != DIAGNOSTICS
            or any(type(v) is not int or v < 0 for v in d.values())
            or sum(v for k, v in d.items() if k.startswith('withheld_')) != audit['counts']['withheld']
            or d['current_full_text_proposals_verified'] > audit['counts']['available'] + audit['counts']['withheld']):
        raise RuntimeError('invalid_projection_diagnostics')
    return d


def check_annotations(candidate_ids, fetcher=public_get, *, seed_id=None):
    """Deployment smoke test. Never log text, identifiers, private notes or raw errors."""
    populated = total = fields = 0
    seed = {}
    for candidate_id in candidate_ids:
        data = fetcher(ORIGIN + '/api/public-annotations?' + urlencode({'id': candidate_id}))
        if (not isinstance(data, dict) or set(data) != {
                'schema_version', 'projection_version', 'candidate_id', 'annotations', 'conflicts', 'revision'}
                or data['schema_version'] != 1 or data['projection_version'] != 'CILE-PUBLIC-ANNOTATIONS-1'
                or data['candidate_id'] != candidate_id or type(data['conflicts']) is not int or data['conflicts'] < 0
                or data['revision'] != digest({k: v for k, v in data.items() if k != 'revision'})
                or not isinstance(data['annotations'], list)):
            raise RuntimeError('invalid_public_annotations')
        total += 1
        populated += bool(data['annotations'])
        for annotation in data['annotations']:
            if (set(annotation) != {'assessment_state', 'updated_at', 'sections', 'classes'}
                    or annotation['assessment_state'] != 'unreviewed_manual_support'
                    or any(set(c) != {'role', 'category'} for c in annotation['classes'])):
                raise RuntimeError('invalid_annotation_envelope')
            for section in annotation['sections']:
                if (set(section) != {'scope', 'group_label', 'fields'}
                        or any(set(f) != {'field_name', 'value'} for f in section['fields'])):
                    raise RuntimeError('invalid_annotation_fields')
                fields += len(section['fields'])
        # Public envelope digest for the already reviewed document seed only.
        # This is independent of the consent/eligibility and private PDF gates.
        if candidate_id == seed_id:
            seed = {'seed_public_revision': data['revision'], 'seed_reading_count': len(data['annotations']),
                    'seed_conflicts': data['conflicts']}
    if seed_id is not None and not seed:
        raise RuntimeError('missing_seed_readback')
    return {'checked': total, 'with_reading_support': populated, 'visible_fields': fields, **seed}


def check(expected_commit, *, caller=call, fetcher=public_get):
    audit = caller('public-research-audit', expected_commit=expected_commit)
    if audit.get('projection_version') != 'CILE-PUBLIC-RESEARCH-1':
        raise RuntimeError('projection_version_mismatch')
    rows = audit.get('records')
    if not isinstance(rows, list) or len(rows) > 10000 or len({r['id'] for r in rows}) != len(rows):
        raise RuntimeError('invalid_audit_inventory')
    register = fetcher(REGISTER_URL)
    registered = {r['id']: r for r in register['records']}
    if len(registered) != len(register['records']):
        raise RuntimeError('duplicate_public_register_id')
    private_ids = {row['id'] for row in rows}
    missing_targets = sorted(set(registered) - private_ids)
    unregistered = sorted(private_ids - set(registered))
    if any(row['availability'] not in {'available','withheld','stale','not_assessed'} for row in rows):
        raise RuntimeError('invalid_audit_availability')
    if any(value != (len(rows) if key == 'registered' else sum(r['availability'] == key for r in rows))
           for key, value in audit['counts'].items()
           if key in {'registered', 'available', 'withheld', 'stale', 'not_assessed'}):
        raise RuntimeError('inconsistent_audit_inventory')
    # Verify every populated context and every blocked/stale record; sample at most
    # five unpopulated entries. The receipt states this denominator explicitly.
    selected = [r for r in rows if r['availability'] in {'available', 'withheld', 'stale'}]
    selected += [r for r in rows if r['availability'] == 'not_assessed'][:5]
    if len(selected) > 1000:
        raise RuntimeError('explicit_paged_audit_required')
    mismatches, checked, transport_errors = [], [], []
    for row in selected:
        try:
            data = fetcher(ORIGIN + '/api/public-paper-research?' + urlencode({'id': row['id']}))
        except PublicFetchError as error:
            transport_errors.append({'id': row['id'], **error.details})
            continue
        unsigned = {k: v for k, v in data.items() if k != 'revision'}
        if data.get('revision') != row['revision'] or digest(unsigned) != row['revision'] or data.get('availability') != row['availability']:
            mismatches.append(row['id'])
            continue
        candidate = data.get('candidate')
        current = registered.get(row['id'])
        if not current:
            continue
        elif (not candidate or candidate['id'] != current['id'] or candidate['title'] != current['title']
              or normal_doi(candidate.get('doi')) != normal_doi(current.get('doi'))
              or sorted(candidate.get('sourceLinks', [])) != sorted(current.get('sourceLinks', []))):
            mismatches.append(row['id'])
        else:
            checked.append({'id': row['id'], 'title': current['title'], 'availability': data['availability'], 'revision': data['revision'],
                            'primary': data['research']['framework']['primary'] if data.get('research') else None})
    return {'verified': not mismatches and not unregistered and not missing_targets and not transport_errors,
            'missing_private_targets': missing_targets, 'projection_diagnostics': projection_diagnostics(audit),
            'checked_at': datetime.now(timezone.utc).isoformat(), 'commit': expected_commit,
            'projection_version': 'CILE-PUBLIC-RESEARCH-1', 'source_counts': audit['counts'],
            'public_register_count': len(registered), 'verified_http_records': len(checked),
            'unpopulated_sample_limit': 5, 'all_populated_records_checked': not transport_errors,
            'transport_errors': transport_errors,
            'mismatched_records': mismatches, 'unregistered_records': unregistered,
            'verified_records': checked,
            'scientific_approval_performed': False, 'private_content_exported': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--expected-commit', default=os.environ.get('GITHUB_SHA'))
    args = parser.parse_args()
    result = check(args.expected_commit or current_commit())
    if result['verified'] and result['projection_diagnostics'] is not None:
        try:
            manifest = Path(__file__).resolve().parents[2] / 'config' / 'verified-document-seed.json'
            seed = json.loads(manifest.read_text(encoding='utf-8'))['candidate_id']
            if not re.fullmatch(r'CAND-[A-Za-z0-9-]{1,100}', seed):
                raise RuntimeError('invalid_seed')
            sample = [seed] + [row['id'] for row in result['verified_records'] if row['id'] != seed][:4]
            result['annotation_sample'] = check_annotations(sample, seed_id=seed)
        except Exception:
            print(json.dumps(result, ensure_ascii=False, indent=2))
            raise SystemExit('public_annotation_verification_failed') from None
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result['verified']:
        raise SystemExit('public_research_verification_failed')


if __name__ == '__main__':
    main()
