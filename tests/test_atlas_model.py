"""Country, category, time and institution counts use distinct public candidates."""
from collections import Counter
import json
from pathlib import Path
import subprocess
import unittest

from scripts.curation import build_paper_register, build_paper_support, build_paper_taxonomy
from scripts.metrics import atlas_places, atlas_affiliations

ROOT = Path(__file__).resolve().parents[1]
HEADER = r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import './site/paper-taxonomy.js';
import './site/atlas-model.js';
const {prepare,counts,filter,pairs}=globalThis.ResearchAtlas;
const data=JSON.parse(fs.readFileSync(0,'utf8'));
const rows=await prepare(data);
"""


def fixture():
    register, support, taxonomy, places, affiliations = [], [], [], [], []
    for i, countries in enumerate([['IT','DE','IT','NL'],['DE','IT'],[None]]):
        cid = f'CAND-EXAMPLE-{i}'
        book = dict(title=f'Imprese e legalità {i}', authors='Anna Bianchi', year=[2024,2021,None][i],
                    venue='Test Journal', doi=f'10.1234/abc.{i}')
        record = dict(id=cid, **book, sourceLinks=[], metadataStatus='metadata_partial',
                      reviewStatus='pending', accessStatus='unknown', registeredAt='2026-09-10', topicCode='')
        register.append(record)
        aid = dict(kind='publisher_summary', sourceUrl=f'https://example.org/source/{i}',
                   sourceLabel='Example', checkedAt='2026-09-10',
                   synopsis='Lo studio esamina le imprese in Francia. La frase successiva riferisce il metodo di analisi.')
        support.append(dict(id=cid, bibliography=book, readingAid=aid))
        key = build_paper_taxonomy.digest(dict(record=record, readingAid=aid))
        taxonomy.append(dict(id=cid, inputSha256=key, rationale='Motivazione sintetica.',
                             evidence=[1], review='routine', status='proposed' if i < 2 else 'outside_framework',
                             primary=['diagnosis','therapy',None][i], secondary=['prevention'] if not i else []))
        places.append(dict(id=cid, inputSha256=key, sourceUrl=aid['sourceUrl'],
                           places=[dict(country='FR', evidence=[1])]))
        institutions = []
        for j, country in enumerate(countries):
            index = 1 if country == 'DE' else i*10+j+2
            institutions.append(dict(id=f'I{index}', name=f'Example {index}', type='education', country=country))
        affiliations.append(dict(id=cid, inputSha256=atlas_affiliations.digest(record), status='matched',
                                 sourceUrl=f'https://api.openalex.org/works/W{i+1}', institutions=institutions))
    return dict(register=dict(schemaVersion=1, records=register), support=dict(schemaVersion=1, records=support),
                taxonomy=dict(schemaVersion=1, method='CILE-ORIENTATION-1', codebook='1.0.0', records=taxonomy),
                places=dict(schemaVersion=1, method='CILE-SYNOPSIS-PLACES-1', records=places),
                affiliations=dict(schemaVersion=1, checkedAt='2026-12-12', records=affiliations))


class AtlasModelTests(unittest.TestCase):
    def execute(self, script, data=None):
        completed = subprocess.run(
            ['node', '--input-type=module', '-e', HEADER + script],
            cwd=ROOT, text=True, input=json.dumps(fixture() if data is None else data),
            capture_output=True, timeout=20)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        return completed.stdout

    def test_candidate_counting_and_pairs(self):
        self.execute(r"""
assert.deepEqual(rows[0].affCountries,['DE','IT','NL']);
assert.deepEqual(rows[0].places,['FR']);
assert.deepEqual(rows[0].placeEvidence,{FR:[1]});
assert.equal(rows[0].placeSource,'https://example.org/source/0');
assert.equal(rows[0].affSource,'https://api.openalex.org/works/W1');
assert.deepEqual(rows[0].secondary,['prevention']);
const repeated=[...rows,rows[0]];
assert.deepEqual(Object.fromEntries(counts(repeated,'country')),{IT:2,DE:2,NL:1});
assert.deepEqual(Object.fromEntries(counts(repeated,'category')),{diagnosis:1,therapy:1,unclassified:1});
assert.deepEqual(Object.fromEntries(counts(repeated,'place')),{FR:3});
assert.deepEqual(Object.fromEntries(counts(repeated,'year')),{'2021':1,'2024':1});
assert.equal(counts(repeated,'institution').get('I1'),2);
assert.equal(counts(repeated,'institution').get('I22'),1);
assert.deepEqual(pairs(repeated),[{a:'DE',b:'IT',count:2},{a:'DE',b:'NL',count:1},{a:'IT',b:'NL',count:1}]);
assert.throws(()=>counts(rows,'constructor'));
assert.deepEqual(pairs([]),[]);
assert.equal(counts([],'country').size,0);
""")

    def test_cross_filters(self):
        self.execute(r"""
const choose = query => filter(rows,query).map(row=>row.id.slice(-1)).join('');
assert.equal(choose({country:'IT',institution:'I1'}),'');
assert.equal(choose({country:'DE',institution:'I1'}),'01');
assert.equal(choose({place:'FR',category:'diagnosis',country:'IT',institution:'I2',international:true}),'0');
assert.equal(choose({place:'IT'}),'');
assert.equal(choose({country:'FR'}),'');
assert.equal(choose({category:'prevention'}),'');
assert.equal(choose({category:'unclassified'}),'2');
assert.equal(choose({international:true}),'01');
assert.equal(choose({undated:true,from:2020}),'2');
assert.equal(choose({from:'2021',to:'2021'}),'1');
assert.equal(choose({from:2024}),'0');
assert.equal(choose({to:'2023'}),'1');
assert.equal(choose({from:2024,to:2023}),'');
assert.equal(choose({q:' BIANCHI legalita   ABC.1  journal '}),'1');
assert.equal(choose({q:'Italia'}),'');
assert.equal(choose({from:'',to:'',q:'',category:''}),'012');
""")

    def test_invalid_fingerprints_and_sources_do_not_spread_to_other_papers(self):
        self.execute(r"""
for(const change of [
 x=>x.inputSha256='0'.repeat(64), x=>x.sourceUrl='https://example.org',
 x=>x.places[0].country='ZZ', x=>x.places[0].evidence=[0], x=>x.places[0].evidence=[1,3],
 x=>x.places[0].evidence=[1,1], x=>x.places[0].private='forbidden'
]){
 const bad=structuredClone(data);change(bad.places.records[0]);
 const checked=await prepare(bad);
 assert.deepEqual(checked[0].places,[]);
 assert.equal(checked[0].primary,'diagnosis');
 assert.equal(checked[0].affStatus,'matched');
 assert.deepEqual(checked[1],rows[1]);
}
for(const change of [
 x=>x.inputSha256='0'.repeat(64), x=>x.sourceUrl='https://api.openalex.org.evil/works/W1',
 x=>x.institutions[0].name='https://example.org', x=>x.institutions[0].id='U1',
 x=>x.institutions[0].country='ZZ', x=>x.institutions[0].type='unknown',
 x=>x.institutions[1].id=x.institutions[0].id, x=>x.private='forbidden'
]){
 const bad=structuredClone(data);change(bad.affiliations.records[0]);
 const checked=await prepare(bad);
 assert.deepEqual(checked[0].affCountries,[]);
 assert.equal(checked[0].affSource,null);
 assert.equal(checked[0].primary,'diagnosis');
 assert.deepEqual(checked[0].places,['FR']);
 assert.deepEqual(checked[1],rows[1]);
}
for (const change of [
 x=>x.support.records[0].readingAid.synopsis+=' Altered.',
 x=>x.taxonomy.records[0].primary='approved',
 x=>x.taxonomy.records[0].inputSha256='0'.repeat(64),
 x=>x.taxonomy.records.push(x.taxonomy.records[0]),
 x=>x.support.records.shift()
]){
 const bad=structuredClone(data);change(bad);
 const checked=await prepare(bad);
 assert.equal(checked[0].primary,null);
 assert.equal(checked[0].affStatus,'matched');
 assert.deepEqual(checked[0].places,[]);
 assert.deepEqual(checked[1],rows[1]);
}
""")

    def test_non_unique_dois_and_missing_snapshots(self):
        self.execute(r"""
const updated=structuredClone(data);
updated.register.records.push({...updated.register.records[0],id:'CAND-LATER',doi:'https://doi.org/10.1234/ABC.0'});
const checked=await prepare(updated);
assert.equal(checked.length,4);
for(const i of [0,3])assert.equal(checked[i].affStatus,'conflict');
assert.equal(checked[0].primary,'diagnosis');
assert.deepEqual(checked[1],rows[1]);
assert.equal(checked[3].primary,null);
const bare=await prepare({register:data.register});
assert.equal(bare.length,3);
assert.equal(counts(bare,'institution').size,0);
const missing=await prepare({...data,affiliations:null});
assert.deepEqual(missing[0].places,['FR']);
assert.equal(missing[0].primary,'diagnosis');
for (const change of [
 x=>x.register.records.push(x.register.records[0]), x=>x.register.records[0].private='forbidden',
 x=>x.taxonomy.codebook='other', x=>x.affiliations.checkedAt='2026-02-31',
 x=>x.places.method='other', x=>x.support.schemaVersion=0, x=>x.affiliations.records=null
]){
 const bad=structuredClone(data);change(bad);await assert.rejects(prepare(bad));
}
""")

    def test_build_inputs_are_compatible_with_browser(self):
        register = build_paper_register.build_payload(ROOT)
        support = build_paper_support.build_payload(ROOT, register)
        taxonomy = build_paper_taxonomy.build_payload(ROOT, register, support)
        places = atlas_places.build_payload(ROOT, register, support, taxonomy)
        affiliations = json.loads((ROOT / 'site/atlas-affiliations.json').read_text())
        data = dict(register=register, support=support, taxonomy=taxonomy, places=places,
                    affiliations=affiliations)
        result = json.loads(self.execute(r"""
console.log(JSON.stringify({n:rows.length,categories:Object.fromEntries(counts(rows,'category')),
 countries:Object.fromEntries(counts(rows,'place')),matched:rows.filter(r=>r.affStatus==='matched').map(r=>r.id)}));
""", data))
        self.assertEqual(len(register['records']), result['n'])
        current = {row['id']: row for row in register['records']}
        frequencies = Counter(atlas_affiliations.doi_key(row['doi']) for row in current.values())
        matched = [row['id'] for row in affiliations['records']
                   if row['status'] == 'matched' and row['id'] in current
                   and atlas_affiliations.digest(current[row['id']]) == row['inputSha256']
                   and frequencies[atlas_affiliations.doi_key(current[row['id']]['doi'])] == 1]
        self.assertCountEqual(result['matched'], matched)
        self.assertEqual(Counter(row['primary'] or 'unclassified' for row in taxonomy['records']), result['categories'])
        self.assertEqual(Counter(p['country'] for row in places['records'] for p in row['places']), result['countries'])


if __name__ == '__main__':
    unittest.main()
