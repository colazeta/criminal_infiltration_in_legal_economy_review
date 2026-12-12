"""Refresh a bounded, bibliographic-only snapshot from anonymous OpenAlex DOI records.

Run with --refresh --checked-at YYYY-MM-DD. Existing matches stay untouched
unless --recheck is requested. --check is offline. The snapshot date is its
assembly date. Only the institutions attached to a publication's authorships
are read, never the authors' current profiles or a paper's geographical scope.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
import hashlib
from http.client import HTTPException
import html
import json
from pathlib import Path
import re
from threading import Event
import time
from tempfile import NamedTemporaryFile
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import build_opener, HTTPRedirectHandler, Request

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT = ROOT / 'site/atlas-affiliations.json'
REGISTER = ROOT / 'site/data/paper-register.json'
QUEUE = ROOT / 'data/curation/review_queue.csv'
API = 'https://api.openalex.org/works/'
DOI = re.compile(r'10\.\d{4,9}/[-a-z0-9._;()/:]+')
TYPES = {'education', 'healthcare', 'company', 'archive', 'nonprofit', 'government',
         'facility', 'other', 'funder'}
OUTCOMES = {'matched', 'no_doi', 'unavailable', 'conflict', 'no_affiliation'}
MAX_REQUESTS = 150
COUNTRIES = set((
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS '
    'BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE '
    'EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM '
    'HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC '
    'LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA '
    'NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW '
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO '
    'TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW '
).split())


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def digest(record):
    raw = json.dumps(record, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(raw.encode()).hexdigest()


def title_key(title):
    if not isinstance(title, str):
        return ''
    text = re.sub(r'</?(?:i|b|em|sup|sub|strong)>', '', html.unescape(title), flags=re.I)
    return ''.join(ch for ch in unicodedata.normalize('NFKD', text.casefold()) if ch.isalnum())


def doi_key(value):
    return re.sub(r'^https?://(?:dx\.)?doi\.org/', '', value.lower().strip()) if isinstance(value, str) else ''


def safe_name(name):
    return (isinstance(name, str) and name == name.strip() and 1 < len(name) <= 180
            and not re.search(r'[<>@\x00-\x1f\x7f]|https?://|github_pat_|gh[pousr]_|Bearer\s', name, re.I))


def clean_institution(raw):
    if not isinstance(raw, dict):
        return None
    match = re.fullmatch(r'https://openalex.org/(I[1-9]\d{0,14})', str(raw.get('id')))
    name, kind, country = raw.get('display_name'), raw.get('type'), raw.get('country_code')
    if not match or not safe_name(name) or not isinstance(kind, str) or kind not in TYPES:
        return None
    if not isinstance(country, str) or country not in COUNTRIES:
        country = None
    return {'id': match[1], 'name': name, 'country': country, 'type': kind}


def outcome(record, status, url=None, institutions=None):
    return {'id': record['id'], 'inputSha256': digest(record), 'status': status,
            'sourceUrl': url, 'institutions': institutions or []}


def interpret(record, work):
    if not isinstance(work, dict) or not isinstance(work.get('authorships'), list):
        return outcome(record, 'unavailable')
    match = re.fullmatch(r'https://openalex.org/(W[1-9]\d{0,14})', str(work.get('id')))
    if not match:
        return outcome(record, 'unavailable')
    title = title_key(record['title'])
    if (not title or title != title_key(work.get('title')) or not doi_key(record['doi'])
            or doi_key(record['doi']) != doi_key(work.get('doi'))):
        return outcome(record, 'conflict')
    found = {}
    for author in work['authorships']:
        if not isinstance(author, dict) or not isinstance(author.get('institutions'), list):
            return outcome(record, 'unavailable')
        for item in author['institutions']:
            institution = clean_institution(item)
            if institution is None:
                continue
            key = institution['id']
            if key in found and found[key] != institution:
                return outcome(record, 'conflict')
            found[key] = institution
    return outcome(record, 'matched' if found else 'no_affiliation',
                   API + match[1], [found[k] for k in sorted(found)])


def fetch(record, stop):
    if stop.is_set():
        return outcome(record, 'unavailable')
    url = API + 'https://doi.org/' + quote(doi_key(record['doi']), safe='/')
    req = Request(url, headers={'Accept': 'application/json', 'User-Agent': 'CILE-affiliation-atlas/1.0'})
    try:
        with build_opener(NoRedirect).open(req, timeout=16) as response:
            if response.status != 200 or response.geturl() != url:
                return outcome(record, 'unavailable')
            if response.headers.get('x-ratelimit-cost-usd', '0') not in {'0', '0.0', '0.00'}:
                stop.set()
                return outcome(record, 'unavailable')
            body = response.read(2_000_001)
            if len(body) > 2_000_000:
                return outcome(record, 'unavailable')
            return interpret(record, json.loads(body))
    except HTTPError as exc:
        if exc.code in {401, 402, 403, 429}:
            stop.set()
    except (OSError, URLError, HTTPException, ValueError, RecursionError):
        pass
    return outcome(record, 'unavailable')


def build(records, blocked, previous, checked_at, limit, recheck=False, reader=fetch):
    if type(limit) is not int or not 1 <= limit <= MAX_REQUESTS:
        raise ValueError('invalid request budget')
    frequencies = Counter(doi_key(record['doi']) for record in records)
    old = {row['id']: row for row in previous['records']}
    rows, pending, revisit = {}, [], []
    for record in sorted(records, key=lambda x: x['id']):
        cid, doi = record['id'], doi_key(record['doi'])
        prior = old.get(cid)
        if not doi:
            rows[cid] = outcome(record, 'no_doi')
        elif cid in blocked or frequencies[doi] != 1 or not DOI.fullmatch(doi):
            rows[cid] = outcome(record, 'conflict')
        else:
            if prior and prior['inputSha256'] == digest(record):
                rows[cid] = prior
                if prior['status'] == 'unavailable' or recheck:
                    revisit.append(record)
            else:
                rows[cid] = outcome(record, 'unavailable')
                pending.append(record)
    # Reserve the bounded budget for new or changed inputs ahead of revisits.
    pending.extend(revisit)
    stop, streak, useful = Event(), 0, False
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i in range(0, min(len(pending), limit), 4):
            if stop.is_set() or streak >= 8:
                break
            batch = pending[i:min(i+4, limit)]
            for result in pool.map(lambda x: reader(x, stop), batch):
                if result['status'] == 'unavailable':
                    streak += 1
                    continue
                streak, useful = 0, True
                rows[result['id']] = result
            if i + 4 < min(limit, len(pending)):
                time.sleep(0.5)
    if pending and not useful:
        raise RuntimeError('No usable provider responses. The previous snapshot remains in place.')
    return {'schemaVersion': 1, 'checkedAt': checked_at, 'records': list(rows.values())}


def inputs():
    records = json.loads(REGISTER.read_text(encoding='utf-8'))['records']
    with QUEUE.open(encoding='utf-8', newline='') as stream:
        queue = {x['candidate_id']: x for x in csv.DictReader(stream)}
    if len(records) != len(queue) or {r['id'] for r in records} != queue.keys():
        raise ValueError('inconsistent register')
    blocked = {cid for cid, row in queue.items() if row['possible_duplicate'] or row['metadata_conflict']}
    return records, blocked


def validate_snapshot(payload):
    """Check only the closed format. Readers join on the current row digest."""
    def expect(condition):
        if not condition:
            raise ValueError('Invalid affiliation snapshot')

    expect(isinstance(payload, dict) and set(payload) == {'schemaVersion', 'checkedAt', 'records'})
    expect(type(payload['schemaVersion']) is int and payload['schemaVersion'] == 1)
    expect(isinstance(payload['checkedAt'], str) and
           date.fromisoformat(payload['checkedAt']).isoformat() == payload['checkedAt'])
    expect(isinstance(payload['records'], list) and 0 < len(payload['records']) <= 10_000)
    seen, organisations = set(), {}
    for row in payload['records']:
        expect(isinstance(row, dict) and set(row) ==
               {'id', 'inputSha256', 'status', 'sourceUrl', 'institutions'})
        cid, status = row['id'], row['status']
        expect(isinstance(cid, str) and re.fullmatch('CAND-[A-Za-z0-9-]{1,100}', cid) and cid not in seen)
        seen.add(cid)
        expect(isinstance(row['inputSha256'], str) and re.fullmatch('[a-f0-9]{64}', row['inputSha256']))
        expect(isinstance(status, str) and status in OUTCOMES)
        if status in {'matched', 'no_affiliation'}:
            expect(isinstance(row['sourceUrl'], str) and
                   re.fullmatch(re.escape(API)+r'W[1-9]\d{0,14}', row['sourceUrl']))
        else:
            expect(row['sourceUrl'] is None)
        institutions = row['institutions']
        expect(isinstance(institutions, list) and bool(institutions) == (status == 'matched'))
        identifiers = set()
        for item in institutions:
            expect(isinstance(item, dict) and set(item) == {'id', 'name', 'country', 'type'})
            expect(isinstance(item['id'], str) and re.fullmatch(r'I[1-9]\d{0,14}', item['id'])
                   and item['id'] not in identifiers)
            identifiers.add(item['id'])
            expect(safe_name(item['name']) and isinstance(item['type'], str) and item['type'] in TYPES)
            expect(item['country'] is None or
                   (isinstance(item['country'], str) and item['country'] in COUNTRIES))
            # Never render an inconsistent country or label by last-write wins.
            expect(organisations.setdefault(item['id'], item) == item)
    return payload


def save_snapshot(payload, path=SNAPSHOT):
    # Never replace good data with an unchecked or half-written export.
    content = json.dumps(validate_snapshot(payload), ensure_ascii=False, indent=2) + '\n'
    with NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', delete=False) as file:
        tmp = Path(file.name)
        file.write(content)
    try:
        if validate_snapshot(json.loads(tmp.read_text(encoding='utf-8'))) != payload:
            raise ValueError('Affiliation readback failed')
        tmp.chmod(0o644)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check', action='store_true', help='Validate the existing snapshot offline')
    mode.add_argument('--refresh', action='store_true', help='Visit new, changed or previously unavailable records')
    parser.add_argument('--checked-at', help='Snapshot assembly date, YYYY-MM-DD')
    parser.add_argument('--recheck', action='store_true', help='Also revisit previous matches, conflicts and missing affiliation reports')
    parser.add_argument('--limit', type=int, default=20, help='Maximum requests per run, 1–150')
    args = parser.parse_args()
    if args.check and (args.recheck or args.checked_at):
        parser.error('Refresh flags cannot be supplied in offline mode')
    if args.refresh and (not args.checked_at or
                         date.fromisoformat(args.checked_at).isoformat() != args.checked_at):
        parser.error('--refresh requires a valid --checked-at YYYY-MM-DD')
    payload = {'records': []}
    if SNAPSHOT.is_file() or args.check:
        payload = validate_snapshot(json.loads(SNAPSHOT.read_text(encoding='utf-8')))
    if args.refresh:
        if payload.get('checkedAt', '') > args.checked_at:
            parser.error('Cannot backdate a snapshot')
        current = build(*inputs(), payload, args.checked_at, args.limit, args.recheck)
        if current['records'] != payload['records'] or args.recheck:
            save_snapshot(current)
            payload = current
    print('Affiliations', payload['checkedAt'], dict(Counter(x['status'] for x in payload['records'])))


if __name__ == '__main__':
    main()
