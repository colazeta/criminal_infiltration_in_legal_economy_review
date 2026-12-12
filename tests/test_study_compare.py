"""Public comparison of two exact candidate records, without live service reads."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = r"""
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createDocument} from './curator-app/test/frontend-dom-fixture.js';

const document = createDocument();
const requests = [];
let response;
const fetch = async (url,options)=>{
  assert.equal(options.cache,'no-store');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.referrerPolicy,'no-referrer');
  requests.push({url,signal:options.signal});
  return {ok:true,json:async()=>response(url)};
};
const env=vm.createContext({document,fetch,URL,Intl,crypto:webcrypto,TextEncoder,AbortController,setTimeout,clearTimeout});
for (const name of ['paper-sheet-support','paper-taxonomy','paper-sheet-research','study-compare']) {
  vm.runInContext(fs.readFileSync('site/'+name+'.js','utf8'),env);
}
const host=document.createElement('div'), controller=new AbortController();
const register=['A','B'].map((key,i)=>({id:'CAND-'+key,title:'Title '+key,authors:'Writer '+key,venue:'Journal',
  doi:'10.0/'+key,year:2020+i,sourceLinks:['https://example.test/'+key],metadataStatus:'metadata_verified',reviewStatus:'pending'}));
const support={schemaVersion:1,records:register.map(record=>({id:record.id,bibliography:{...record},
  readingAid:{kind:'verified_abstract_source',synopsis:'Summary '+record.id,sourceUrl:record.sourceLinks[0],
    sourceLabel:'Source',checkedAt:'2026-03-01'}}))};
const canonical=x=>typeof x!=='object'||x===null?JSON.stringify(x):
  Array.isArray(x)?'['+x.map(canonical).join(',')+']':
  '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const {createHash}=await import('node:crypto');
const taxonomy={schemaVersion:1,method:'CILE-ORIENTATION-1',codebook:'1.0.0',records:register.map((record,i)=>({
  id:record.id,inputSha256:createHash('sha256').update(canonical({record,readingAid:support.records[i].readingAid})).digest('hex'),
  status:'proposed',primary:i?'diagnosis':'screening',secondary:[],rationale:'Rationale '+record.id,evidence:[1],review:'routine'
}))};
let opened,removed;
const options={register,records:register,signal:controller.signal,onOpen:r=>opened=r,onReplace:r=>removed=r};
const local=url=>{
  if (url==='./paper-support.json') return support;
  if (url==='./paper-taxonomy.json') return taxonomy;
  throw Error('unexpected_request');
};
const projected=(i,availability='available')=>{
  const fact=value=>({status:'reported',origin:'source',value,evidence_span_ids:['s1']});
  return {schema_version:1,projection_version:'CILE-PUBLIC-RESEARCH-1',candidate:register[i],availability,
    research:availability!=='available'?null:{
      assessment_state:'unreviewed_proposal',generation_kind:'automated',source_coverage:'partial_text',
      framework:{status:'insufficient_evidence'},studies:[{id:'one',population:fact('Test population')}],
      analyses:[{id:'a',study_id:'one',method:fact('Test method')}],
      findings:[{analysis_id:'a',statement:fact('Test finding'),caveat:{status:'not_reported',value:null}}],
      sources:[{id:'source',url:'https://example.test/research'}],
      spans:[{id:'s1',source_id:'source',locator:'Page 9'}],datasets:[],
      authors_limitations:fact('Stated caveat'),analyst_limitations:'PRIVATE',source_text:'PRIVATE',
      contribution:{...fact('UNGROUNDED'),evidence_span_ids:['other']},
    }};
};
const tick=()=>new Promise(res=>setImmediate(res));
const render=async opts=>env.CILECompare.mount(host,opts||options);
response=local;
"""

class StudyComparisonTests(unittest.TestCase):
    def exercise(self, source):
        result = subprocess.run(['node', '--input-type=module', '-e', SCRIPT + source],
                                cwd=ROOT, capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_exact_record_pair_and_on_demand_reads(self):
        self.exercise(r"""
for(const records of [[],[register[0]],[register[0],register[0]],[register[0],{id:'unknown'}]]){
  await render({...options,records});
  assert.equal(requests.length,0);
  assert.doesNotMatch(host.textContent,/Summary/);
}
await render();
assert.equal(requests.length,2);
assert.match(host.textContent,/Summary CAND-A/);
assert.match(host.textContent,/Summary CAND-B/);
assert.match(host.textContent,/Screening/);
assert.match(host.textContent,/Diagnosi/);
host.querySelector('.cmp-actions').querySelectorAll('button')[1].fire('click');
assert.equal(removed,register[0]);
host.querySelector('.cmp-actions').querySelectorAll('button')[2].fire('click');
assert.equal(opened,register[1]);
support.records[1].bibliography.title='different';
await render();
assert.match(host.textContent,/Summary CAND-A/);
assert.doesNotMatch(host.textContent,/Summary CAND-B|Diagnosi/);
assert.match(host.textContent,/verificare la versione/);
""")

    def test_status_grounding_and_separate_analysis_scope(self):
        self.exercise(r"""
await render();
response=url=>url.endsWith('CAND-A')?projected(0):projected(1,'withheld');
const trigger=host.querySelector('.cmp-prompt').querySelector('button');
trigger.fire('click');trigger.fire('click');
await tick();
assert.equal(requests.length,4);
assert.ok(requests.slice(2).every(r=>new URL(r.url).pathname==='/api/public-paper-research'));
assert.match(host.textContent,/Test method/);
assert.match(host.textContent,/Test finding/);
assert.match(host.textContent,/Stated caveat/);
assert.match(host.textContent,/Pagina 9|Page 9/);
assert.match(host.textContent,/Non riportato nella fonte consultata/);
assert.match(host.textContent,/Testo parziale/);
assert.match(host.textContent,/Analisi trattenuta/);
assert.doesNotMatch(host.textContent,/PRIVATE|UNGROUNDED/);
""")

    def test_mismatch_and_aborted_navigation(self):
        self.exercise(r"""
await render();
response=url=>url.endsWith('CAND-A')?projected(1):projected(1,'stale');
const button=host.querySelector('.cmp-prompt').querySelector('button');
button.fire('click');await tick();
assert.match(host.textContent,/Analisi non caricata/);
assert.match(host.textContent,/versione precedente/);
assert.doesNotMatch(host.textContent,/Test method/);
assert.equal(button.disabled,false);
response=url=>projected(url.endsWith('CAND-A')?0:1);
button.fire('click');
controller.abort();
await tick();
assert.ok(requests.slice(-2).every(r=>r.signal.aborted));
assert.doesNotMatch(host.textContent,/Test method/);
""")

    def test_swap_works_while_loading_and_preserves_bindings(self):
        self.exercise(r"""
assert.equal(env.CILECompare.swap(host),false);
const promise=render();
assert.equal(env.CILECompare.swap(host),true);
await promise;
const cells=cls=>host.querySelector(cls).querySelectorAll('.cmp-cell');
assert.match(cells('.cmp-titles')[0].textContent,/Title B/);
assert.match(cells('.cmp-labels')[0].textContent,/^A /);
assert.equal(host.querySelectorAll('.cmp-tag')[0].textContent,'Diagnosi');
assert.equal(cells('.cmp-actions')[0].querySelector('button').getAttribute('aria-label'),'Apri scheda A');
cells('.cmp-actions')[0].querySelectorAll('button')[1].fire('click');
assert.equal(removed,register[1]);
cells('.cmp-actions')[1].querySelector('button').fire('click');
assert.equal(opened,register[0]);
response=url=>url.endsWith('CAND-A')?projected(0):projected(1,'withheld');
host.querySelector('.cmp-prompt').querySelector('button').fire('click');
await tick();
assert.match(cells('.cmp-research')[0].textContent,/trattenuta/);
assert.equal(env.CILECompare.swap(host),true);
assert.equal(requests.length,4);
assert.match(cells('.cmp-research')[0].textContent,/Estrazione automatica/);
controller.abort();
assert.equal(env.CILECompare.swap(host),false);
""")
