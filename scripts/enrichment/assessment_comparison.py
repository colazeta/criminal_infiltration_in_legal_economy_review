#!/usr/bin/env python3
"""Private source-first F3 reference/comparison persistence.

This helper deliberately separates the reference pass from proposal inspection:
`source-packet` returns only current private source material; a reference assessment
must be persisted and read back before `comparison-packet` will fetch the public,
privacy-filtered current proposal projection. Nothing in this helper creates human
acceptance, calibration acceptance, F5 completion, or a public scientific decision.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import quote

from scripts.enrichment.public_research_check import public_get
from scripts.enrichment.service_client import ORIGIN, call, current_commit

REFERENCE_PROTOCOL = 'CILE-ASSESSMENT-REFERENCE-1'
COMPARISON_PROTOCOL = 'CILE-ASSESSMENT-COMPARISON-1'
ROOT = Path(__file__).resolve().parents[2]
CYCLE = json.loads((ROOT / 'config/archive-cycle.json').read_text(encoding='utf-8'))


def canonical(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def sha(value) -> str:
    raw = value if isinstance(value, (bytes, bytearray)) else canonical(value).encode()
    return hashlib.sha256(raw).hexdigest()


def target_id(candidate_id: str) -> str:
    return hashlib.sha256(f"{CYCLE['review_id']}:candidate:{candidate_id}".encode()).hexdigest()


def private_write(path: Path, value) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    if hasattr(os, 'O_NOFOLLOW'):
        flags |= os.O_NOFOLLOW
    fd = os.open(path, flags, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False, separators=(',', ':'))


def load_object(path: Path, label: str):
    value = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(value, dict):
        raise RuntimeError('invalid_' + label)
    return value


def source_snapshot(packet: dict) -> str:
    target = packet.get('target') or {}
    sources = packet.get('sources') or []
    if not sources or not any(source.get('evidence_kind') == 'full_text' for source in sources):
        raise RuntimeError('full_text_source_required')
    rows = []
    for source in sources:
        digest = source.get('content_sha256')
        text = source.get('text')
        if not isinstance(digest, str) or len(digest) != 64 or not isinstance(text, str) or hashlib.sha256(text.encode()).hexdigest() != digest:
            raise RuntimeError('source_integrity_failure')
        rows.append({key: source.get(key) for key in ('source_id','content_sha256','evidence_kind','source_url','version_label','observed_at')})
    rows.sort(key=canonical)
    return sha({'candidate_id': target.get('record_id'), 'input_sha256': target.get('input_sha256'), 'sources': rows})


def source_packet_by_target(target: str, candidate_id: str, expected_commit: str) -> dict:
    result = call('packet', expected_commit=expected_commit, target_id=target)
    record = result.get('target') or {}
    if (result.get('status') != 'source_ready' or record.get('record_id') != candidate_id
            or record.get('target_id') != target):
        raise RuntimeError('candidate_source_packet_unavailable')
    source_snapshot(result)
    return result


def native_validate(packet: dict, assessment: dict) -> None:
    payload = {'proposal': assessment, 'target': packet['target'], 'sources': packet['sources']}
    js = """import{validateExtraction}from'./curator-app/src/paper-enrichment.js';
import{inspectCompletionFacts,validateFrameworkAssessment}from'./curator-app/src/completion-policy.js';
let s='';for await(const c of process.stdin)s+=c;const p=JSON.parse(s);
validateExtraction(p.proposal,p.target,p.sources);if(p.proposal.source_coverage!=='full_text')throw Error('full_text_required');
const facts=inspectCompletionFacts(p.proposal);if(facts.unresolved)throw Error('unresolved_mandatory_facts');
validateFrameworkAssessment(p.proposal.framework);"""
    env = {'PATH': os.environ.get('PATH','/usr/bin:/bin'), 'HOME': os.environ.get('RUNNER_TEMP','/tmp')}
    checked = subprocess.run(['node','--input-type=module','-e',js], input=canonical(payload), text=True,
                             cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30, env=env)
    if checked.returncode:
        raise RuntimeError('reference_assessment_native_validation_failed')


def reference_identity(candidate_id: str, input_sha: str, snapshot: str, assessment: dict) -> dict:
    """Derive the original private key again without trusting an editable packet."""
    if (not isinstance(assessment, dict) or assessment.get('target_id') != target_id(candidate_id)
            or assessment.get('input_sha256') != input_sha):
        raise RuntimeError('reference_assessment_binding_failure')
    generator = assessment.get('generated_by')
    if not isinstance(generator, dict):
        raise RuntimeError('reference_assessor_fingerprint_required')
    agent, model, prompt = (generator.get(key) for key in ('agent', 'model', 'prompt_sha256'))
    if not isinstance(agent, str) or not agent.startswith('independent-reference:') or not agent.partition(':')[2].strip():
        raise RuntimeError('independent_reference_agent_required')
    if not isinstance(model, str) or not model.strip() or not isinstance(prompt, str) or not re.fullmatch('[a-f0-9]{64}', prompt):
        raise RuntimeError('reference_assessor_fingerprint_required')
    binding = {'protocol': REFERENCE_PROTOCOL, 'candidate_id': candidate_id,
               'input_sha256': input_sha, 'source_snapshot_sha256': snapshot}
    request_sha = sha({**binding, 'assessment_sha256': sha(assessment), 'generated_by': generator})
    return {**binding, 'request_sha256': request_sha, 'stage': 'reference'}


def persist_reference(args) -> None:
    commit = args.expected_commit or current_commit()
    retained = load_object(args.packet, 'source_packet')
    target = retained.get('target') or {}
    candidate_id = target.get('record_id')
    current_target_id = target.get('target_id')
    if candidate_id != args.candidate_id or current_target_id != target_id(candidate_id):
        raise RuntimeError('reference_candidate_binding_failure')
    current = source_packet_by_target(current_target_id, candidate_id, commit)
    retained_snapshot, current_snapshot = source_snapshot(retained), source_snapshot(current)
    if retained_snapshot != current_snapshot or target.get('input_sha256') != current['target'].get('input_sha256'):
        raise RuntimeError('reference_source_packet_stale')
    assessment = load_object(args.assessment, 'reference_assessment')
    identity = reference_identity(candidate_id, target['input_sha256'], current_snapshot, assessment)
    native_validate(current, assessment)
    checkpoint = {**identity, 'output': {'assessment': assessment}}
    call('development-checkpoint-put', expected_commit=commit, checkpoint=checkpoint)
    readback = call('development-checkpoint-get', expected_commit=commit, checkpoint=identity)
    if readback.get('status') != 'found' or sha(readback.get('checkpoint')) != sha(checkpoint):
        raise RuntimeError('reference_checkpoint_readback_failed')
    if args.identity_output:
        private_write(args.identity_output, identity)
    print(canonical({'status':'reference_persisted_readback_verified','candidate_id':candidate_id,'reference_sha256':sha(assessment),
                     'source_snapshot_sha256':current_snapshot,'request_sha256':identity['request_sha256'],'scientific_validation':False,'assessment_completed':False}))


def source_packet(args) -> None:
    commit = args.expected_commit or current_commit()
    candidate_target = target_id(args.candidate_id)
    packet = source_packet_by_target(candidate_target, args.candidate_id, commit)
    snapshot = source_snapshot(packet)
    private_write(args.output, packet)
    print(canonical({'status':'source_first_packet_written','candidate_id':args.candidate_id,'input_sha256':packet['target']['input_sha256'],
                     'source_snapshot_sha256':snapshot,'private_output_written':True}))


def current_sources(identity: dict, commit: str) -> dict:
    candidate_id = identity['candidate_id']
    current = source_packet_by_target(target_id(candidate_id), candidate_id, commit)
    if (current['target'].get('input_sha256') != identity['input_sha256']
            or source_snapshot(current) != identity['source_snapshot_sha256']):
        raise RuntimeError('reference_source_packet_stale')
    return current


def read_reference(identity: dict, candidate_id: str, commit: str) -> dict:
    if (identity.get('protocol') != REFERENCE_PROTOCOL or identity.get('stage') != 'reference'
            or identity.get('candidate_id') != candidate_id):
        raise RuntimeError('reference_candidate_binding_failure')
    result = call('development-checkpoint-get', expected_commit=commit, checkpoint=identity)
    if result.get('status') != 'found':
        raise RuntimeError('reference_checkpoint_required')
    checkpoint = result['checkpoint']
    assessment = checkpoint['output']['assessment']
    expected = reference_identity(candidate_id, identity['input_sha256'], identity['source_snapshot_sha256'], assessment)
    if identity != expected or checkpoint != {**expected, 'output': {'assessment': assessment}}:
        raise RuntimeError('reference_checkpoint_readback_failed')
    native_validate(current_sources(identity, commit), assessment)
    return checkpoint


def public_research(candidate_id: str, input_sha: str) -> dict:
    url = ORIGIN + '/api/public-paper-research?id=' + quote(candidate_id, safe='')
    data = public_get(url)
    if (not isinstance(data, dict) or data.get('projection_version') != 'CILE-PUBLIC-RESEARCH-1'
            or data.get('availability') != 'available' or not isinstance(data.get('research'), dict)
            or data['research'].get('source_coverage') != 'full_text'):
        raise RuntimeError('current_proposal_projection_unavailable')
    # syncTargets hashes exactly the four candidate fields emitted by projectResearch.
    candidate = data.get('candidate')
    if not isinstance(candidate, dict) or candidate.get('id') != candidate_id or sha(candidate) != input_sha:
        raise RuntimeError('comparison_proposal_candidate_mismatch')
    if data.get('revision') != sha({k: v for k, v in data.items() if k != 'revision'}):
        raise RuntimeError('comparison_proposal_integrity_failure')
    return data


def comparison_packet(args) -> None:
    commit = args.expected_commit or current_commit()
    identity = load_object(args.reference_identity, 'reference_identity')
    reference = read_reference(identity, args.candidate_id, commit)
    proposal = public_research(args.candidate_id, reference['input_sha256'])
    packet = {'protocol':COMPARISON_PROTOCOL,'candidate_id':args.candidate_id,'input_sha256':reference['input_sha256'],
              'source_snapshot_sha256':reference['source_snapshot_sha256'],'reference_sha256':sha(reference['output']['assessment']),
              'proposal_revision':proposal['revision'],'reference_assessment':reference['output']['assessment'],
              'proposal_projection':proposal}
    private_write(args.output, packet)
    print(canonical({'status':'comparison_packet_written_after_reference_readback','candidate_id':args.candidate_id,
                     'reference_sha256':packet['reference_sha256'],'proposal_revision':packet['proposal_revision'],'private_output_written':True}))


def check_projection(packet: dict) -> None:
    current = public_research(packet['candidate_id'], packet['input_sha256'])
    if current['revision'] != packet.get('proposal_revision') or sha(current) != sha(packet.get('proposal_projection')):
        raise RuntimeError('comparison_proposal_projection_stale')


def persist_comparison(args) -> None:
    commit = args.expected_commit or current_commit()
    packet = load_object(args.packet, 'comparison_packet')
    result = load_object(args.comparison, 'comparison_result')
    required = {'assessor','source_fidelity','omissions','classification_agreement','field_accuracy','mandatory_disagreement_paths','optional_disagreement_paths','compared_at'}
    if set(result) != required:
        raise RuntimeError('invalid_comparison_result_fields')
    candidate_id = packet.get('candidate_id')
    if candidate_id != args.candidate_id or packet.get('protocol') != COMPARISON_PROTOCOL:
        raise RuntimeError('comparison_candidate_binding_failure')
    assessment = packet.get('reference_assessment')
    if not isinstance(assessment, dict) or sha(assessment) != packet.get('reference_sha256'):
        raise RuntimeError('comparison_reference_digest_mismatch')
    reference_key = reference_identity(candidate_id, packet['input_sha256'], packet['source_snapshot_sha256'], assessment)
    read_reference(reference_key, candidate_id, commit)
    check_projection(packet)
    comparison = {'protocol':COMPARISON_PROTOCOL,'candidate_id':candidate_id,'input_sha256':packet['input_sha256'],
                  'source_snapshot_sha256':packet['source_snapshot_sha256'],'proposal_revision':packet['proposal_revision'],
                  'reference_sha256':packet['reference_sha256'],**result}
    request_sha = sha({'protocol':COMPARISON_PROTOCOL,'candidate_id':candidate_id,'input_sha256':packet['input_sha256'],
                       'source_snapshot_sha256':packet['source_snapshot_sha256'],'proposal_revision':packet['proposal_revision'],
                       'reference_sha256':packet['reference_sha256'],'assessor':result['assessor']})
    checkpoint = {'protocol':COMPARISON_PROTOCOL,'candidate_id':candidate_id,'input_sha256':packet['input_sha256'],
                  'source_snapshot_sha256':packet['source_snapshot_sha256'],'proposal_revision':packet['proposal_revision'],
                  'reference_sha256':packet['reference_sha256'],'request_sha256':request_sha,'stage':'comparison',
                  'output':{'comparison':comparison}}
    call('development-checkpoint-put', expected_commit=commit, checkpoint=checkpoint)
    identity = {key: checkpoint[key] for key in ('protocol','candidate_id','input_sha256','source_snapshot_sha256','proposal_revision','reference_sha256','request_sha256','stage')}
    readback = call('development-checkpoint-get', expected_commit=commit, checkpoint=identity)
    if readback.get('status') != 'found' or sha(readback.get('checkpoint')) != sha(checkpoint):
        raise RuntimeError('comparison_checkpoint_readback_failed')
    # Preserve the immutable history if inputs changed during the write, but
    # never report a historical comparison as a current F3 transition.
    current_sources(reference_key, commit)
    check_projection(packet)
    if args.identity_output:
        private_write(args.identity_output, identity)
    print(canonical({'status':'independent_comparison_persisted_readback_verified','candidate_id':candidate_id,
                     'proposal_revision':packet['proposal_revision'],'reference_sha256':packet['reference_sha256'],
                     'source_snapshot_sha256':packet['source_snapshot_sha256'],'request_sha256':request_sha,
                     'assessment_frontier':'F3','scientific_validation':False,'assessment_completed':False}))


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='command', required=True)
    def common(q):
        q.add_argument('--candidate-id', required=True);q.add_argument('--expected-commit')
    q=sub.add_parser('source-packet');common(q);q.add_argument('--output',type=Path,required=True);q.set_defaults(func=source_packet)
    q=sub.add_parser('persist-reference');common(q);q.add_argument('--packet',type=Path,required=True);q.add_argument('--assessment',type=Path,required=True);q.add_argument('--identity-output',type=Path);q.set_defaults(func=persist_reference)
    q=sub.add_parser('comparison-packet');common(q);q.add_argument('--reference-identity',type=Path,required=True);q.add_argument('--output',type=Path,required=True);q.set_defaults(func=comparison_packet)
    q=sub.add_parser('persist-comparison');common(q);q.add_argument('--packet',type=Path,required=True);q.add_argument('--comparison',type=Path,required=True);q.add_argument('--identity-output',type=Path);q.set_defaults(func=persist_comparison)
    return p


def main() -> None:
    args=parser().parse_args();args.func(args)

if __name__=='__main__':
    try: main()
    except (RuntimeError, ValueError, KeyError, json.JSONDecodeError) as error: raise SystemExit(str(error)) from None
