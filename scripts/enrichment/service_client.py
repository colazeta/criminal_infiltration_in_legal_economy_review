#!/usr/bin/env python3
"""Narrow authenticated enrichment operations; never print credentials or source/proposal bodies."""
import argparse
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler

ORIGIN = 'https://criminal-infiltration-curator.colazeta-research.workers.dev'
DOMAIN = 'CILE-ENRICH-SERVICE-v1'

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, hdrs, newurl):
        raise RuntimeError('service_redirect_refused')

_PRIVATE_HTTP = build_opener(NoRedirect())

_SAFE_CODES = {'service_authentication_required', 'service_auth_state_unavailable',
               'architecture_schema_set_mismatch', 'architecture_population_limit',
               'architecture_state_changed', 'architecture_audit_failed',
               'architecture_normalization_failed',
               'annotation_ingest_failed', 'annotation_audit_failed',
               'service_auth_nonce_transaction_unavailable', 'service_auth_nonce_get_unavailable',
               'service_auth_nonce_put_unavailable', 'service_auth_nonce_commit_unavailable',
               'service_auth_nonce_list_unavailable', 'service_auth_nonce_delete_unavailable',
               'private_storage_required', 'stale_deployment',
               'service_operation_failed', 'enrichment_inactive', 'payload_too_large',
               'approval_environment_unavailable', 'github_approval_verification_failed',
               'scientific_pr_not_merged', 'review_pagination_incomplete',
               'exact_head_human_approval_required', 'approval_timestamp_invalid',
               'approval_manifest_invalid', 'invalid_calibration_manifest',
               'calibration_manifest_mismatch', 'calibration_acceptance_incomplete',
               'calibration_receipt_conflict', 'calibration_receipt_readback_failed',
               'development_checkpoint_conflict', 'development_checkpoint_invalid',
               'development_checkpoint_corrupt', 'development_checkpoint_identity_mismatch',
               'development_checkpoint_too_large', 'sqlite_storage_required',
               'migration_bundle_integrity', 'additive_migration_required',
               'schedule_migration_integrity', 'additive_schedule_migration_required',
               'adjudication_migration_integrity', 'additive_adjudication_migration_required',
               'delivery_migration_integrity', 'additive_delivery_migration_required',
               'relations_migration_integrity', 'additive_relations_migration_required',
               'storage_readback_failed', 'store_init_sqlite_failed',
               'store_init_base_migration_failed', 'store_init_schedule_migration_failed',
               'store_init_adjudication_migration_failed', 'store_init_delivery_migration_failed',
               'store_init_relations_migration_failed',
               'store_init_adapters_failed', 'store_init_scheduler_failed', 'store_init_unknown_failed'}


def classify_private_error(value):
    """Return a closed diagnostic class; never return the server-supplied text."""
    if not isinstance(value, str) or not value:
        return None
    if value in _SAFE_CODES:
        return value
    lowered = value.casefold()
    patterns = (
        (r'no such table', 'store_sql_missing_table'),
        (r'no such column', 'store_sql_missing_column'),
        (r'(?:table|index|trigger).*(?:already exists)|already exists', 'store_sql_already_exists'),
        (r'(?:constraint|unique constraint|foreign key)', 'store_sql_constraint_error'),
        (r'(?:database is locked|database is busy|\bbusy\b|\blocked\b)', 'store_sql_busy'),
        (r'(?:cannot start a transaction|within a transaction|transaction)', 'store_transaction_error'),
        (r'(?:sqlite|sql error|syntax error|near .+ syntax)', 'store_sql_error'),
        (r'(?:storage|durable object storage|kv)', 'store_storage_error'),
        (r'(?:is not a function|cannot read propert|undefined|null is not|not iterable)', 'store_runtime_shape_error'),
        (r'(?:maximum call stack|out of memory|memory limit|cpu time)', 'store_runtime_resource_error'),
    )
    for pattern, category in patterns:
        if re.search(pattern, lowered):
            return category
    fingerprint = hashlib.sha256(value.encode('utf-8', errors='replace')).hexdigest()[:12]
    return 'store_unknown_error_' + fingerprint


def _check_calibration_reference(operation, calibration_id, pr_number, *other_inputs):
    """Only the Worker can verify the merged PR, human review and manifest."""
    if operation != 'calibration-approval':
        if calibration_id is not None or pr_number is not None:
            raise RuntimeError('unexpected_calibration_reference')
        return
    if any(value is not None for value in other_inputs):
        raise RuntimeError('invalid_calibration_envelope')
    if not isinstance(calibration_id, str) or not re.fullmatch(r'[A-Za-z0-9-]{8,100}', calibration_id):
        raise RuntimeError('invalid_calibration_id')
    if type(pr_number) is not int or not 1 <= pr_number <= 2**53 - 1:
        raise RuntimeError('invalid_approval_pr_number')


def call(operation, *, expected_commit, target_id=None, proposal=None, run_key=None, source=None, document=None,
         bibliography=None, document_id=None, checkpoint=None, ingress=None, calibration_id=None, pr_number=None):
    _check_calibration_reference(operation, calibration_id, pr_number, target_id, proposal, run_key, source,
                                 document, bibliography, document_id, checkpoint, ingress)
    secret = os.environ.get('CURATOR_SESSION_SECRET', '')
    if len(secret) < 32:
        raise RuntimeError('service_credential_unavailable')
    payload = {'operation': operation, 'expected_commit': expected_commit}
    if operation == 'calibration-approval':
        if not isinstance(expected_commit, str) or not re.fullmatch(r'[0-9a-f]{40}', expected_commit):
            raise RuntimeError('invalid_deployment_version')
        payload.update(calibration_id=calibration_id, pr_number=pr_number)
    if target_id is not None: payload['target_id'] = target_id
    if proposal is not None: payload['proposal'] = proposal
    for name, value in [('source', source), ('document', document), ('bibliography', bibliography),
                        ('document_id', document_id), ('checkpoint', checkpoint), ('ingress', ingress)]:
        if value is not None: payload[name] = value
    if operation == 'run': payload['run_key'] = run_key or 'manual:' + str(uuid.uuid4())
    body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode()
    timestamp, nonce = str(int(time.time() * 1000)), str(uuid.uuid4())
    derived = hmac.new(secret.encode(), DOMAIN.encode(), hashlib.sha256).digest()
    signature = hmac.new(derived, (DOMAIN + '\n' + timestamp + '\n' + nonce + '\n').encode() + body, hashlib.sha256).hexdigest()
    req = Request(ORIGIN + '/api/paper-enrichment-machine', data=body, headers={
        'Content-Type': 'application/json', 'Accept': 'application/json',
        'User-Agent': 'cile-enrichment-service/1.0', 'X-Enrichment-Timestamp': timestamp,
        'X-Enrichment-Nonce': nonce, 'X-Enrichment-Signature': signature,
    }, method='POST')
    try:
        with _PRIVATE_HTTP.open(req, timeout=90) as response:
            if operation == 'calibration-approval' and response.status != 201:
                raise RuntimeError('invalid_calibration_receipt_status')
            raw = response.read(9000001)
        if len(raw) > 9000000: raise RuntimeError('service_response_limit')
        result = json.loads(raw)
        if operation == 'calibration-approval' and (
                not isinstance(result, dict) or set(result) != {'calibration_id', 'replayed'}
                or result['calibration_id'] != calibration_id or type(result['replayed']) is not bool):
            raise RuntimeError('invalid_calibration_receipt')
        return result
    except HTTPError as error:
        suffix = ''
        try:
            raw = error.read(4096)
            data = json.loads(raw)
            code = data.get('error_code') or (data.get('error', {}).get('code') if isinstance(data.get('error'), dict) else None)
            category = classify_private_error(code)
            if category:
                suffix = ':' + category
        except (ValueError, TypeError, AttributeError):
            suffix = ':non_json_response'
        raise RuntimeError('enrichment_service_http_' + str(error.code) + suffix) from None
    except (URLError, TimeoutError, ValueError):
        raise RuntimeError('enrichment_service_transport_or_decode_failure') from None


def current_commit():
    with urlopen(Request(ORIGIN + '/version', headers={'Accept':'application/json','User-Agent':'cile-enrichment-service/1.0'}), timeout=15) as response:
        data = json.load(response)
    commit = data.get('commit', '')
    if not isinstance(commit, str) or len(commit) != 40: raise RuntimeError('invalid_deployment_version')
    return commit


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('operation', choices=['verify','activate','deactivate','run','status','packet','proposal','public-research-audit','calibration-approval'])
    p.add_argument('--expected-commit', default=os.environ.get('GITHUB_SHA'))
    p.add_argument('--calibration-id', help='Calibration identifier in the human-approved manifest.')
    p.add_argument('--pr-number', type=int, help='Merged GitHub PR with human approval of its final commit.')
    p.add_argument('--target-id');p.add_argument('--input',type=Path);p.add_argument('--output',type=Path)
    args=p.parse_args()
    try:
        _check_calibration_reference(args.operation, args.calibration_id, args.pr_number, args.target_id, args.input)
    except RuntimeError as error:
        p.error(str(error))
    if args.operation=='packet' and args.output is None: p.error('Private packets require --output; stdout is prohibited.')
    if args.operation=='proposal' and args.input is None: p.error('Proposal import requires --input.')
    result=call(args.operation,expected_commit=args.expected_commit or current_commit(),target_id=args.target_id,
                proposal=json.loads(args.input.read_text()) if args.input else None,
                calibration_id=args.calibration_id,pr_number=args.pr_number)
    if args.output:
        fd=os.open(args.output,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)
        os.fchmod(fd,0o600)
        with os.fdopen(fd,'w') as out: json.dump(result,out,ensure_ascii=False)
    if args.operation == 'calibration-approval':
        # Keep the private identifier out of Actions logs.
        print(json.dumps({'operation': args.operation, 'replayed': result['replayed'],
                          'private_output_written': args.output is not None}))
    elif args.output:
        print(json.dumps({'operation':args.operation,'private_output_written':True,'status':result.get('status')}))
    else:
        print(json.dumps(result,indent=2))
    if args.operation == 'run' and result.get('status') not in {'completed','partial','empty','slot_already_observed','leased'}:
        raise RuntimeError('enrichment_job_not_successful')

if __name__=='__main__':
    try: main()
    except RuntimeError as error: raise SystemExit(str(error)) from None
