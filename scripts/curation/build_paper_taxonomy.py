"""Recompute a provisional, source-linked reading aid with each Pages release."""
from collections import Counter, defaultdict
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

if __package__:
    from . import build_paper_register, build_paper_support, taxonomy_rules
else:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from scripts.curation import build_paper_register, build_paper_support, taxonomy_rules

ROOT = Path(__file__).resolve().parents[2]
METHOD = 'CILE-ORIENTATION-1'
CODEBOOK = '1.0.0'
FIELDS = {'id','inputSha256','status','primary','secondary','rationale','evidence','review'}
AIDS = {'verified_abstract_source','full_text_intro','publisher_summary'}


def digest(obj):
    return hashlib.sha256(json.dumps(obj,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()


def supported(aid):
    if (not aid or aid['kind'] not in AIDS or not aid['sourceLabel'].strip()
            or len(aid['synopsis'].strip()) < 70):
        return False
    try:
        date.fromisoformat(aid['checkedAt'][:10])
        u = urlsplit(aid['sourceUrl'])
        return (u.scheme == 'https' and bool(u.hostname) and not u.username and not u.password
                and not re.search(r'\s|[\x00-\x1f]',aid['sourceUrl'])
                and not re.search(r'(?i)(?:token|signature|secret|password|credential|key)=',u.query))
    except (ValueError,TypeError):
        return False


def suggestion(record, aid, restricted):
    if not supported(aid):
        return ('unavailable',None,[],'Manca una sintesi utilizzabile con fonte verificabile. Il titolo da solo non basta.',[],'await_source')
    if restricted:
        return ('conflict',None,[],'Prima di attribuire il contributo occorre chiarire a quale lavoro o versione si riferisce la sintesi.',[],'exception')
    if record.get('topicCode') or record.get('reviewStatus') not in {'pending','needs_full_text'}:
        return ('unavailable',None,[],'Il record ha già una decisione o un’etichetta. Resta prioritario il dato registrato.',[],'await_source')
    return taxonomy_rules.classify(aid['synopsis'])


def build_payload(root=ROOT, register=None, support=None):
    root = Path(root)
    if register is None:
        register = build_paper_register.build_payload(root)
    if support is None:
        support = build_paper_support.build_payload(root,register)
    by_id = build_paper_support.validate_payload(support)
    queue = build_paper_support.csv_index(root/'data/curation/review_queue.csv')
    records = build_paper_support.index(register['records'],'id')
    if by_id.keys() != records.keys() or records.keys() != queue.keys():
        raise ValueError('Taxonomy input set mismatch')
    repeated = Counter(taxonomy_rules.normalise(r['readingAid']['synopsis'])
                       for r in by_id.values() if supported(r['readingAid']))
    rows, groups = [], defaultdict(list)
    for cid, record in sorted(records.items()):
        row, info = queue[cid], by_id[cid]
        if any(record[k] != info['bibliography'][k] for k in build_paper_support.BIBLIOGRAPHY):
            raise ValueError('Taxonomy input version mismatch')
        aid = info['readingAid']
        blocked = any((row.get(k) or '').strip() for k in ('possible_duplicate','metadata_conflict'))
        if supported(aid) and repeated[taxonomy_rules.normalise(aid['synopsis'])] > 1:
            blocked = True
        key = digest(dict(record=record,readingAid=aid))
        status, primary, secondary, why, evidence, review = suggestion(record, aid, blocked)
        result = dict(id=cid,inputSha256=key,status=status,primary=primary,secondary=secondary,
                      rationale=why,evidence=evidence,review=review)
        rows.append(result)
        if review == 'routine':
            groups[primary or status].append(result)
    # A stable, deliberately small development sample for each populated stratum.
    for members in groups.values():
        members.sort(key=lambda r:r['inputSha256'])
        for member in members[:(len(members)+9)//10]:
            member['review']='sample'
    return dict(schemaVersion=1,method=METHOD,codebook=CODEBOOK,records=rows)


def write_payload(root, register, support):
    data = build_payload(root,register,support)
    output = Path(root)/'site/paper-taxonomy.json'
    output.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    if json.loads(output.read_text(encoding='utf-8'))!=data:
        raise ValueError('Taxonomy readback mismatch')
    print('[OK] Reading suggestions (preliminary):',dict(Counter(r['status'] for r in data['records'])))
    return data


if __name__ == '__main__':
    register=build_paper_register.build_payload(ROOT)
    write_payload(ROOT,register,build_paper_support.build_payload(ROOT,register))
