"""Private offline copies of provisional calibration readings. No service or registry writes."""
import argparse
import hashlib
import json
import os
import re
import sqlite3
from pathlib import Path

from scripts.curation.calibration_packets import ROOT, packets

SCHEMA = """CREATE TABLE IF NOT EXISTS drafts (
    sequence INTEGER PRIMARY KEY, candidate TEXT NOT NULL, revision INTEGER NOT NULL,
    previous TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
    UNIQUE(candidate, revision));
"""
FIELDS = set('batch id locator metadata questions input_sha256 instructions autori versione proposta contributo esiti domanda metodo risultati motivi limiti verifica riscontro titolo stato'.split())


def validate(r, current):
    if not isinstance(r, dict) or set(r) - FIELDS - {'tabella'} or not FIELDS <= set(r):
        raise ValueError('Invalid draft fields')
    p = current[r['id']]
    if r['questions'] != list(p['questions']) or any(r[k] != p[k] for k in ('batch', 'metadata', 'input_sha256')):
        raise ValueError('Input changed. Reconcile before importing.')
    if r['titolo'] != p['bibliography']['title'] or not r['locator'].startswith('https://'):
        raise ValueError('Check title or source')
    if not re.fullmatch('[SN?]{4}', r['esiti']) or not isinstance(r['motivi'], list) or len(r['motivi']) != 4:
        raise ValueError('Expected four answers')
    if any(not isinstance(x, str) or not x.strip() for x in r['motivi'] + [
            r[k] for k in ('metodo', 'risultati', 'limiti', 'verifica', 'proposta', 'versione')]):
        raise ValueError('Incomplete rationale')
    if r['proposta'] in ('Core', 'Core condizionato') and r['esiti'] != 'SSSS':
        raise ValueError('Unsupported core suggestion')


def fingerprint(key, revision, previous, body):
    return hashlib.sha256(json.dumps([key, revision, previous, body]).encode()).hexdigest()


def readback(db):
    if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise ValueError('SQLite integrity check failed')
    latest = {}
    for key, n, prev, digest, body in db.execute('SELECT candidate,revision,previous,digest,body FROM drafts ORDER BY sequence'):
        last, parent, _ = latest.get(key, (0, '', None))
        if (n != last+1 or prev != parent or digest != fingerprint(key, n, prev, body)
                or json.loads(body)['id'] != key):
            raise ValueError('History mismatch')
        latest[key] = (n, digest, body)
    return latest


def save(path, records):
    path = Path(path).resolve()
    if path.is_relative_to(ROOT) or not records or not isinstance(records, list):
        raise ValueError('Use a private path outside the repository and a non-empty list')
    current = {r['id']: r for r in packets(blind=True)}
    batch = {}
    for record in records:
        validate(record, current)
        if record['id'] in batch:
            raise ValueError('Duplicate draft')
        batch[record['id']] = json.dumps(record, sort_keys=True, ensure_ascii=False, allow_nan=False)
    if not path.exists():
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    if not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError('Private file permissions required')
    db = sqlite3.connect(path)
    try:
        with db:
            db.execute('BEGIN IMMEDIATE')
            db.execute(SCHEMA)
            history = readback(db)
            added = 0
            for key, body in batch.items():
                last, previous, old = history.get(key, (0, '', None))
                if old == body:
                    continue
                digest = fingerprint(key, last+1, previous, body)
                db.execute('INSERT INTO drafts(candidate,revision,previous,digest,body) VALUES(?,?,?,?,?)',
                           (key, last+1, previous, digest, body))
                added += 1
            readback(db)
    finally:
        db.close()
    check = sqlite3.connect(path.as_uri()+'?mode=ro', uri=True)
    try:
        stored = readback(check)
        if any(stored[key][2] != body for key, body in batch.items()):
            raise ValueError('Readback failed')
        return dict(candidates=len(stored), added=added, revisions=sum(x[0] for x in stored.values()))
    finally:
        check.close()


def export_latest(rows, path):
    path = path.resolve()
    if path.is_relative_to(ROOT):
        raise ValueError('Keep drafts outside the repository')
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w', encoding='utf-8') as out:
        json.dump([json.loads(v[2]) for v in rows.values()], out, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path)
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--import-json', type=Path)
    action.add_argument('--export-json', type=Path)
    args = parser.parse_args()
    if args.import_json:
        print(json.dumps(save(args.database, json.loads(args.import_json.read_text(encoding='utf-8')))))
    else:
        db = sqlite3.connect(args.database.resolve().as_uri()+'?mode=ro', uri=True)
        try:
            rows = readback(db)
            if args.export_json:
                export_latest(rows, args.export_json)
            print(json.dumps(dict(candidates=len(rows), revisions=sum(x[0] for x in rows.values()))))
        finally:
            db.close()
