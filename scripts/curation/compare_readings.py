"""Private, offline pilot comparison. No scientific decisions or service writes."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
LABELS = ('Core', 'Core condizionato', 'Contestuale', 'Esclusione', 'Da completare')
COVERAGE = ('testo', 'parziale', 'abstract', 'non disponibile')
KEYS = ('id', 'titolo', 'locator', 'questions', 'versione')


def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def index(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError('Missing readings')
    result = {}
    for r in rows:
        key = r['id']
        if not re.fullmatch(r'CAND-[a-zA-Z0-9-]+', key) or key in result:
            raise ValueError('Invalid or duplicate candidate')
        result[key] = r
    return result


def blind(rows, *, legacy=False):
    keys = KEYS[:-1] if legacy else KEYS
    if not legacy and any(not r['versione'].strip() for r in rows):
        raise ValueError('Missing source edition')
    return [{k: r[k] for k in keys} for r in index(rows).values()]


def validate(r):
    if r['proposta'] not in LABELS or not re.fullmatch('[SN?]{4}', r['esiti']):
        raise ValueError('Invalid proposal or answers')
    if not isinstance(r['motivi'], list) or len(r['motivi']) != 4 or any(
            not isinstance(v, str) or not v.strip() for v in [*r['motivi'], r['versione']]):
        raise ValueError('Four evidence notes and a version are required')
    source = urlsplit(r['locator'])
    if source.scheme != 'https' or not source.hostname or source.username or source.password:
        raise ValueError('Expected an HTTPS source')


def metric(pairs):
    n = len(pairs)
    same = sum(x == y for x, y in pairs)
    a, b = Counter(x for x, _ in pairs), Counter(y for _, y in pairs)
    expected = sum(a[x]*b[x] for x in a)
    return dict(n=n, same=same, kappa=(same*n-expected)/(n*n-expected) if n*n != expected else None,
                transitions=[dict(a=x, b=y, count=m) for (x,y), m in sorted(Counter(pairs).items())])


def compare(a, b, packet, *, legacy=False):
    first, second = index(a), index(b)
    if first.keys() != second.keys() or packet != blind(a, legacy=legacy):
        raise ValueError('Different candidates or modified blind packet')
    details = []
    pairs = [[] for _ in range(4)]
    decisions = []
    for order, (key, old) in enumerate(first.items(), 1):
        new = second[key]
        for r in (old, new):
            validate(r)
        if new['copertura'] not in COVERAGE or not new['sintesi'].strip():
            raise ValueError('Missing coverage or reasoning')
        diff, uncertain = [], []
        for j, (x, y) in enumerate(zip(old['esiti'], new['esiti'])):
            pairs[j].append((x, y))
            if x != y:
                diff.append(j+1)
            if '?' in (x, y):
                uncertain.append(j+1)
        decisions.append((old['proposta'], new['proposta']))
        checks = ['packet_without_version'] if legacy else []
        if old['versione'].strip() != new['versione'].strip():
            checks.append('version')
        if old['locator'] != new['locator']:
            checks.append('URL')
        if new['copertura'] != 'testo':
            checks.append('coverage_B')
        if any(r['proposta'].startswith('Core') and r['esiti'] != 'SSSS' for r in (old, new)):
            checks.append('core_test')
        if any(r['proposta'] in ('Da completare','Core condizionato') for r in (old, new)):
            checks.append('conditional')
        details.append(dict(order=order, id=key, title=old['titolo'], different=diff,
                            uncertain=uncertain, checks=checks, different_label=decisions[-1][0]!=decisions[-1][1],
                            a={k: old[k] for k in ('esiti','proposta','motivi','versione','locator','limiti','verifica')},
                            b={k: new[k] for k in ('esiti','proposta','motivi','versione','locator','copertura','sintesi')}))
    all_pairs = [pair for column in pairs for pair in column]
    return dict(status='offline_screening_only', proposals=metric(decisions), criteria=list(map(metric, pairs)),
                answers=metric(all_pairs), determinate=metric([p for p in all_pairs if '?' not in p]),
                exact=sum(not d['different'] for d in details),
                exact_and_label=sum(not d['different'] and not d['different_label'] for d in details),
                records=details)


def write_private(path, raw):
    path = path.resolve()
    if path.is_relative_to(ROOT):
        raise ValueError('Keep readings outside the repository')
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    if path.read_bytes() != raw:
        raise ValueError('Readback failed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('first', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--packet', type=Path)
    parser.add_argument('--second', type=Path)
    parser.add_argument('--legacy-packet', action='store_true',
                        help='Compare an existing four-field packet and flag all versions for review')
    args = parser.parse_args()
    if args.legacy_packet and not (args.packet and args.second):
        parser.error('Legacy mode only applies to existing comparisons')
    first = args.first.read_bytes()
    if args.packet is None and args.second is None:
        raw = encode(blind(json.loads(first)))
    elif args.packet and args.second:
        packet, second = args.packet.read_bytes(), args.second.read_bytes()
        result = compare(json.loads(first), json.loads(second), json.loads(packet), legacy=args.legacy_packet)
        result['sha256'] = dict(first=digest(first), packet=digest(packet), second=digest(second))
        raw = encode(result)
    else:
        parser.error('Supply both --packet and --second or neither')
    write_private(args.output, raw)
    print('Verified local output', digest(raw))


if __name__ == '__main__':
    main()
