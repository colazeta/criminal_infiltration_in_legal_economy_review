"""Public orientation stays distinct from scientific classification and validation."""
import hashlib
import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
JS = r"""
import assert from 'node:assert/strict';
import {webcrypto as crypto} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import {createDocument} from './curator-app/test/frontend-dom-fixture.js';
import {indexRow,indexPage} from './curator-app/test/index-fixture.js';
const {records,supports,payload} = JSON.parse(fs.readFileSync(0,'utf8'));
const document = createDocument();
const reads = [];
let online = false;
const fetch = async (url,options) => {
  reads.push(url);
  assert.equal(options.cache,'no-store');
  assert.equal(options.credentials,'omit');
  if(url === './paper-support.json')return Response.json({schemaVersion:1,records:supports});
  if(url === './paper-taxonomy.json')return Response.json(payload);
  if(!online)throw Error('offline');
  const framework={status:'proposed',primary:'therapy',secondary:[]};
  const proposal={availability:'available',research:{source_coverage:'full_text',generation_kind:'automated',framework}};
  return Response.json(indexPage(records.map((record,i)=> i ? indexRow(record) : indexRow(record,proposal,true))));
};
const context=vm.createContext({document,URL,setTimeout,clearTimeout,TextEncoder,AbortController,Event,crypto,fetch});
for(const name of ['paper-taxonomy','workspace','paper-sheet-support','paper-register']){
  vm.runInContext(fs.readFileSync('site/'+name+'.js','utf8'),context);
}
const reader=context.CILETaxonomy, workspace=context.CILEWorkspace, processor=context.CILEPaperProcessing;
const byId=new Map(supports.map(s=>[s.id,s]));
const pause=async test=>{
  for(let n=0;n<200;n++) {
    if(test())return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('asynchronous UI did not settle');
};
"""

class TaxonomyReaderTests(unittest.TestCase):
    def exercise(self, body):
        items = dict(records=[], supports=[], payload=dict(
            schemaVersion=1, method='CILE-ORIENTATION-1', codebook='1.0.0', records=[]))
        for index, (status, review) in enumerate([
            ('proposed', 'sample'), ('conflict', 'exception'), ('outside_framework', 'routine'),
            ('insufficient_evidence', 'await_source'), ('unavailable', 'await_source')
        ]):
            bibliography = dict(title='Screening e prevenzione', authors='A. È', year=2020,
                                venue='Esempio', doi='')
            record = dict(bibliography, id=f'CAND-EXAMPLE-{index}', sourceLinks=['https://example.org'])
            aid = None if index == 4 else dict(
                kind='review_synopsis', synopsis='Una frase.  Una seconda frase!',
                sourceUrl='https://example.org/source', sourceLabel='Fonte', checkedAt='2026-09-11')
            plain = json.dumps(dict(record=record, readingAid=aid), ensure_ascii=False,
                               separators=(',', ':'), sort_keys=True).encode()
            items['records'].append(record)
            items['supports'].append(dict(id=record['id'], bibliography=bibliography, readingAid=aid))
            items['payload']['records'].append(dict(
                id=record['id'], status=status, inputSha256=hashlib.sha256(plain).hexdigest(),
                primary='diagnosis' if index == 0 else None, secondary=['screening'] if index == 0 else [],
                rationale='Motivazione di esempio.', evidence=[1, 2] if index < 3 else [], review=review))
        result = subprocess.run(['node', '--input-type=module', '-e', JS + body], cwd=ROOT,
                                text=True, input=json.dumps(items), capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_hash_identity_domains_and_bounds(self):
        self.exercise(r"""
assert.equal((await reader.verify(payload,records,byId)).size,records.length);
for(const change of [
  p=>p.records.pop(),p=>p.records[1]=p.records[0],p=>p.method='unknown',p=>p.codebook='2.0.0',
  p=>p.extra='private',p=>p.records[0].inputSha256='0'.repeat(64),p=>p.records[0].primary='fraud',
  p=>p.records[0].secondary=['diagnosis'],p=>p.records[0].secondary=['therapy','therapy'],
  p=>p.records[0].rationale='<img src=x>',p=>p.records[0].body='private',
  p=>p.records[0].evidence=[0],p=>p.records[0].evidence=[2,1],p=>p.records[0].evidence=[3],
  p=>p.records[0].evidence=[],p=>p.records[0].review='accepted',
  p=>p.records[1].primary='therapy',p=>p.records[2].review='await_source',
  p=>Object.assign(p.records[4],{status:'proposed',primary:'therapy',evidence:[1],review:'routine'}),
]){
  const altered=structuredClone(payload);change(altered);
  await assert.rejects(reader.verify(altered,records,byId));
}
for(const change of [
  m=>m.delete(records[0].id),m=>m.get(records[0].id).bibliography.title='Different',
  m=>m.get(records[0].id).readingAid.synopsis='Changed sentence. Same count.',
  m=>m.get(records[0].id).readingAid.sourceUrl='javascript:alert(1)'
]){
  const altered=structuredClone(byId);change(altered);
  await assert.rejects(reader.verify(payload,records,altered));
}
const changed=structuredClone(records);changed[0].sourceLinks.push('https://example.org/other');
await assert.rejects(reader.verify(payload,changed,byId));
""")

    def test_registration_filter_sheet_and_conflicting_research(self):
        self.exercise(r"""
const controls=document.createElement('form'), container=document.createElement('div');
container.id='register-taxonomy';controls.append(container);
const api=processor.mount({controls,records,onChange:()=>{},selectSupport:context.CILEPaperSheetSupport.selectRecord});
const select=container.querySelector('#register-taxonomy-filter');
select.dispatchEvent=e=>container.fire(e.type);
await pause(()=>container.querySelector('p').textContent.includes('Ipotesi provvisorie'));
assert.equal(reads.filter(r=>r==='./paper-support.json').length,1);
assert.equal(api.filterStatus(),'ready');
const count=()=>records.filter(api.matches).length;
for(const [key,n] of Object.entries({diagnosis:1,screening:1,therapy:0,prognosis:0,prevention:0,
  aetiology:0,proposed:1,sample:1,exception:1,outside_framework:1,await_source:2,all:5})){
  select.value=key;container.fire('change');assert.equal(count(),n);
  const url=workspace.viewURL('https://example.org/',{taxonomy:key});
  assert.equal(workspace.readView(url).taxonomy||'all',key);
}
assert.equal(workspace.readView('https://example.org/?taxonomy=sample&taxonomy=proposed').taxonomy,undefined);
container.querySelectorAll('button')[1].fire('click');
assert.equal(select.value,'exception');assert.equal(count(),1);
controls.fire('reset');assert.equal(count(),5);
const panel=document.createElement('section');
api.taxonomy.sheet(panel,records[0]);
assert.doesNotMatch(panel.textContent,/Ipotesi principale/);
const changed=structuredClone(supports[0]);
changed.readingAid.synopsis='A different visible synopsis.';
api.taxonomy.sheet(panel,records[0],changed);
assert.match(panel.textContent,/Impossibile confermare/);
api.taxonomy.sheet(panel,records[0],null);
assert.doesNotMatch(panel.textContent,/Ipotesi principale/);
const fresh=await context.CILEPaperSheetSupport.load(document.createElement('section'),records[0]);
api.taxonomy.sheet(panel,records[0],fresh);
assert.match(panel.textContent,/Ipotesi principale · Diagnosi.*Screening.*Motivazione.*Frasi 1, 2/);
assert.equal(panel.querySelector('a').href,'https://example.org/source');
assert.match(panel.textContent,/provvisorio/);
const category=controls.querySelector('#register-framework-filter');
category.value='diagnosis';category.fire('change');assert.equal(count(),0);
controls.fire('reset');
online=true;controls.following.querySelector('button').fire('click');
await pause(()=>api.describe(records[0]).includes('Analisi validata') && !api.taxonomy.pending()
  && container.querySelector('p').textContent.includes('Ipotesi provvisorie'));
api.taxonomy.sheet(panel,records[0]);
assert.match(panel.textContent,/Classe nell’analisi validata · Terapia.*discordante/);
assert.equal(reads.filter(url=>url==='./paper-taxonomy.json').length,1);
select.value='exception';container.fire('change');assert.equal(count(),2);
select.value='all';category.value='therapy';category.fire('change');assert.equal(count(),1);
category.value='diagnosis';category.fire('change');assert.equal(count(),0);
""")

    def test_stale_and_unavailable_never_mean_no_proposals(self):
        self.exercise(r"""
for(const read of [async()=>{throw Error('offline')},async()=>({...payload,records:[]})]){
  const container=document.createElement('div');
  const api=reader.mount(container,records,read,()=>{});
  const select=container.querySelector('select');select.value='proposed';
  await api.bind(byId);api.refresh(new Map());
  assert.equal(api.pending(),'error');
  assert.match(container.textContent,/non verificabile/);
  assert.ok(!container.textContent.includes('· 0'));
  assert.equal(api.matches(records[0]),false);
  api.reset();assert.equal(api.matches(records[0]),true);
}
""")
