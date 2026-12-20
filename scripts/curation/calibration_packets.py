"""Offline screening aids from the reviewed pilot roster. No private writes."""
import argparse
import json
from hashlib import sha256
from pathlib import Path

from scripts.curation.build_paper_support import build_payload, csv_index, index

ROOT = Path(__file__).resolve().parents[2]
QUESTIONS = (
    "Is a criminal actor or interest identifiable?",
    "Is there a specific legal-economy object?",
    "Is sustained access, participation, influence, control or embeddedness supported?",
    "Is the relationship analysed substantively?",
)


def roster(markdown):
    rows = []
    for line in markdown.splitlines():
        if line.startswith('| ') and not line.startswith('| Batch '):
            batch, cid, reason = map(str.strip, line.strip('|').split('|'))
            if not cid.startswith('CAND-') or not reason:
                raise ValueError('Invalid pilot entry')
            rows.append((int(batch), cid, reason))
    if [n for n, _, _ in rows] != [1]*6 + [2]*6 + [3]*6 or len({c for _, c, _ in rows}) != 18:
        raise ValueError('Expected three blocks of six distinct candidates')
    return rows


def packets(root=ROOT, blind=False):
    selected = roster((root/'docs/operations/calibration-18.md').read_text(encoding='utf-8'))
    queue = csv_index(root/'data/curation/review_queue.csv')
    register = json.loads((root/'site/data/paper-register.json').read_text(encoding='utf-8'))
    support = index(build_payload(root, register)['records'], 'id')
    if set(queue) != set(support):
        raise ValueError('Reconcile register and queue before sampling')
    result = []
    for batch, cid, reason in selected:
        row, record = queue[cid], support[cid]
        bib = record['bibliography']
        if (row['current_status'] != 'pending' or row['current_decision']
                or row['metadata_conflict'] or row['possible_duplicate']
                or any(row[k].strip() != str(bib[k] or '').strip() for k in ('title', 'doi', 'year'))):
            raise ValueError('Reconcile changed pilot record: '+cid)
        locator = (record['retrieval'] or {}).get('fullTextUrl')
        aid = record['readingAid']
        if aid and (aid['kind'] not in {'verified_abstract_source', 'full_text_intro', 'publisher_summary'}
                    or not aid['sourceUrl'] or not aid['synopsis']):
            aid = None
        packet = dict(batch=batch, id=cid, bibliography=bib, locator=locator,
                      metadata=row['verification_status'], questions=QUESTIONS,
                      input_sha256=sha256(json.dumps(record, sort_keys=True).encode()).hexdigest(),
                      instructions='Check exact source first. Record yes/no/unclear, rationale and locator per question. No approval.')
        if not blind:
            packet.update(next_check=reason, reading_aid=aid)
        result.append(packet)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--batch', type=int, choices=[1, 2, 3])
    parser.add_argument('--blind', action='store_true')
    args = parser.parse_args()
    rows = packets(blind=args.blind)
    if args.batch:
        output = [r for r in rows if r['batch'] == args.batch]
    else:
        output = dict(selected=len(rows), full_text_locators=sum(bool(r['locator']) for r in rows),
                      verified_metadata=sum(r['metadata'] == 'metadata_verified' for r in rows))
        if not args.blind:
            output['attributed_aids'] = sum(bool(r['reading_aid']) for r in rows)
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
