"""Indicative places in source-linked public reading aids, for navigation only.

No scientific study geography, affiliation, source excerpt, new bibliographic
identity or record state is produced. An unmatched scope remains unallocated.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
if not __package__:
    sys.path.insert(0, str(ROOT))

from scripts.curation import build_paper_register, build_paper_support, build_paper_taxonomy, taxonomy_rules

METHOD = 'CILE-SYNOPSIS-PLACES-1'
# Conservative vocabulary for explicit country names and local samples/sectors.
# No conversion from cities, regions, supranational units or ambiguous names.
NAMES = {
    'AU': ('australia', 'australian'), 'AT': ('austria', 'austrian'),
    'BE': ('belgium|belgio', 'belgian'), 'BR': ('brazil|brasile', 'brazilian'),
    'CA': ('canada', 'canadian'), 'CH': ('switzerland|svizzera', 'swiss'),
    'CN': ('china|cina', 'chinese'), 'CO': ('colombia', 'colombian'),
    'DE': ('germany|germania', 'german'), 'DK': ('denmark|danimarca', 'danish'),
    'ES': ('spain|spagna', 'spanish'), 'FI': ('finland|finlandia', 'finnish'),
    'FR': ('france|francia', 'french'), 'GB': ('united kingdom|regno unito', 'british'),
    'GR': ('greece|grecia', 'greek'), 'IE': ('ireland|irlanda', 'irish'),
    'IT': ('italy|italia', 'italian'), 'JP': ('japan|giappone', 'japanese'),
    'MX': ('mexico|messico', 'mexican'), 'NL': ('netherlands|paesi bassi', 'dutch'),
    'NO': ('norway|norvegia', 'norwegian'), 'PL': ('poland|polonia', 'polish'),
    'PT': ('portugal|portogallo', 'portuguese'), 'RO': ('romania', 'romanian'),
    'SE': ('sweden|svezia', 'swedish'), 'US': ('united states|stati uniti', 'u s'),
}
COUNTRY = {name: code for code, (names, _) in NAMES.items() for name in names.split('|')}
ADJECTIVE = {adj: code for code, (_, adj) in NAMES.items()}


def alternatives(terms):
    return '(?:' + '|'.join(re.escape(t) for t in sorted(terms, key=len, reverse=True)) + ')'


# A study verb and an explicit research setting must co-occur. In particular
# a nationality modifying an organised group or a data provider is insufficient.
ACTION = re.compile(
    r'\b(?:studies|studied|analyses|analyzes|analysis|estimates|examines|applies|'
    r'compares|tests|surveys|reviews|uses|using|draws on|builds|evaluates|assesses|'
    r'identifies|measures|reports|links|investigates|studia|analizza|esamina|'
    r'valuta|confronta|utilizza|indaga|stima|consider[as])\b')
CAUTION = re.compile(
    r'\b(?:not|no|never|excluding|except|without|possibly|potentially|probably|'
    r'could|might|would|should|future|examples?|background|mentions?|'
    r'affiliation|funded|commissioned|published|authors?|university|based at|'
    r'non|esclude|esempio|autori|universita)\b')
SECTOR = (
    r'(?:private )?firms?|companies|businesses|enterprises|local governments?|'
    r'municipalities|municipal councils?|cartel cases|preventive measures|'
    r'public (?:works procurement|procurement|subsidies)|transportation companies|'
    r'(?:commercial )?construction|securities markets?|(?:avocado|banking) sector|'
    r'(?:fishing|construction|waste) industry|legality rating|response to')
SAMPLE = re.compile(r'\b(' + alternatives(ADJECTIVE) + r') (?:' + SECTOR + r')\b')
PLACE = alternatives(COUNTRY)
NAMED = re.compile(
    r'\b(?:'
    r'(?:data|evidence|samples?|observations?|interviews?) from|'
    r'(?:firms?|companies|businesses|enterprises|governments?|municipalities|markets?|industries|'
    r'construction|measures|disposal|infiltration|waste management|gangsters|'
    r'imprese|aziende|mercati|appalti|comuni|infiltrazione|misure) in|'
    r'(?:case stud(?:y|ies)|casi di studio) (?:of [\w ]{1,40} )?in|'
    r'applies (?:it|the model|the framework) to|'
    r'dati (?:da|in)|esamina il caso (?:di|della)|'
    r'(?:industries|markets|firms) in (?:[a-z]+ ){1,2}and'
    r') (?:the |modern |northern |southern |eastern |western )?'
    r'(' + PLACE + r')\b(?: (?:and|e) (?:the )?(' + PLACE + r')\b)?'
    r'(?! (?:s |national )?(?:bureau|commission|agency|statistics|bank|university|ministry|institute)\b)')
POLICY = re.compile(r'\b(' + PLACE + r') s (?:' + SECTOR + r')\b')


def synopsis_places(synopsis):
    """Return one row per country with one-based synopsis sentence locators."""
    found = {}
    for number, sentence in enumerate(taxonomy_rules.sentences(synopsis), 1):
        clause = taxonomy_rules.normalise(sentence)
        # Keep cited background and illustrative examples out of the scope.
        clause = re.split(r'\b(?:cites?|citing|refers? to|referring to)\b', clause, maxsplit=1)[0]
        clause = re.sub(r'\bsuch as .*?(?:\bas well as\b|$)', ' ', clause)
        if CAUTION.search(clause) or not ACTION.search(clause):
            continue
        codes = {ADJECTIVE[m[1]] for m in SAMPLE.finditer(clause)}
        for rule in (NAMED, POLICY):
            codes.update(COUNTRY[name] for match in rule.finditer(clause)
                         for name in match.groups() if name)
        for code in codes:
            found.setdefault(code, []).append(number)
    return [dict(country=code, evidence=found[code]) for code in sorted(found)]


def build_payload(root=ROOT, register=None, support=None, taxonomy=None):
    if register is None:
        register = build_paper_register.build_payload(root)
    if support is None:
        support = build_paper_support.build_payload(root, register)
    if taxonomy is None:
        taxonomy = build_paper_taxonomy.build_payload(root, register, support)
    if taxonomy.get('method') != build_paper_taxonomy.METHOD or taxonomy.get('schemaVersion') != 1:
        raise ValueError('Unsupported orientation payload')
    rows = build_paper_support.index(register['records'], 'id')
    aids = build_paper_support.validate_payload(support)
    orientations = build_paper_support.index(taxonomy['records'], 'id')
    if rows.keys() != aids.keys() or rows.keys() != orientations.keys():
        raise ValueError('Atlas input set mismatch')
    records = []
    for cid, record in sorted(rows.items()):
        orientation, entry = orientations[cid], aids[cid]
        aid = entry['readingAid']
        fingerprint = build_paper_taxonomy.digest(dict(record=record, readingAid=aid))
        if (orientation['inputSha256'] != fingerprint or
                any(entry['bibliography'][key] != record[key] for key in build_paper_support.BIBLIOGRAPHY)):
            raise ValueError('Stale atlas inputs')
        if (orientation['status'] not in {'proposed', 'outside_framework', 'insufficient_evidence'}
                or orientation.get('review') == 'exception' or not build_paper_taxonomy.supported(aid)):
            continue
        places = synopsis_places(aid['synopsis'])
        if places:
            records.append(dict(id=cid, inputSha256=fingerprint, sourceUrl=aid['sourceUrl'], places=places))
    return dict(schemaVersion=1, method=METHOD, records=records)


def write_payload(root=ROOT, register=None, support=None, taxonomy=None):
    payload = build_payload(root, register, support, taxonomy)
    output = Path(root) / 'site/atlas-places.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if json.loads(output.read_text(encoding='utf-8')) != payload:
        raise ValueError('Atlas place readback failed')
    return payload


if __name__ == '__main__':
    write_payload()
