/* All papers, model outputs and GitHub responses are synthetic and local. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {isolatedStore} from '../../scripts/architecture/private-backup.mjs';
import {importDocument} from '../src/enrichment-assets.js';
import {importCalibrationApproval} from '../src/enrichment-adjudication.js';
import {syncTargets,saveSource,storeExtraction} from '../src/paper-enrichment.js';
import {canonicalJson,sha256} from '../src/review-v2.js';
import {readPublicResearch} from '../src/public-paper-research.js';
import {writeDevelopmentCheckpoint} from '../src/calibration-development-checkpoint.js';
import {verifyTaxonomyEvidence} from '../src/taxonomy-evidence.js';

const now=Date.parse('2026-09-15T10:00:00Z');
const paper={id:'CAND-PROOF-1',title:'Synthetic study of local firms',doi:'',sourceLinks:['https://example.org/study.pdf']};
const full='The study describes ownership in connected companies. It tests a predictive rule on a separate sample. A third section explains criminal entry.';
const digest=x=>sha256(canonicalJson(x));
const missing={status:'not_reported',value:null,origin:'source',evidence_span_ids:[]};
const fact=(value,span='a',origin='analyst')=>({status:'reported',value,origin,evidence_span_ids:[span]});

async function calibrate(env,changes={}){
  const manifest={action:'approve_enrichment_calibration',calibration_id:'CAL-TEST-1',
    protocol_version:'CILE-ENRICH-1',codebook_version:'1.0.0',model:'fixture',prompt_sha256:'1'.repeat(64),
    benchmark_sha256:'e'.repeat(64),metrics_sha256:'f'.repeat(64),benchmark_size:12,reference_checked_cases:12,
    full_text_cases:4,hard_cases:1,heterogeneous_designs:true,source_fidelity_checked:true,omissions_checked:true,
    classification_agreement_checked:true,field_accuracy_checked:true,cost_limits_checked:true,...changes};
  const repo={full_name:env.GITHUB_REPOSITORY},sha='b'.repeat(40);
  const github=async path=>{
    if(path.includes('/reviews?'))return [{id:12,user:{login:env.CURATOR_LOGIN,type:'User'},commit_id:sha,
      state:'APPROVED',submitted_at:'2026-09-14T09:10:00Z'}];
    if(path.endsWith('/pulls/22'))return {base:{ref:'main',repo},head:{sha,repo},merged:true};
    assert.ok(path.includes('/contents/scientific-approvals/enrichment-calibration-'));
    const body=Buffer.from(JSON.stringify(manifest));
    return {encoding:'base64',size:body.length,content:body.toString('base64')};
  };
  await importCalibrationApproval(env,{calibration_id:manifest.calibration_id,pr_number:22},github,now);
}

async function fixture(t,opts={}){
  const x=isolatedStore('x'.repeat(48),'a'.repeat(40));
  t.after(()=>x.db.close());
  const env={...await x.core.environment(),GITHUB_REPOSITORY:'example/synthetic',CURATOR_LOGIN:'reviewer'};
  await syncTargets(env,{schemaVersion:1,records:[paper]},now);
  const target=x.db.prepare('SELECT * FROM enrichment_targets').get();
  const {target_id,input_sha256}=target;
  const source_id=await saveSource(env,target,{provider:'Fixture',source_url:paper.sourceLinks[0],
    evidence_kind:'full_text',text:full,version_label:'Manuscript A'},now);
  const abstract=await saveSource(env,target,{provider:'Fixture',source_url:'https://example.org/abstract',
    evidence_kind:'abstract',text:'Overview of business ownership and control.'},now+1);
  const pdf='%PDF-1.7\nSynthetic fixture\n%%EOF',pdf_sha256=await sha256(pdf);
  await importDocument(env,target_id,{input_sha256,source_id,pdf_sha256,source_text_sha256:await sha256(full),
    bytes_base64:btoa(pdf),retention_basis:'Synthetic private research',licence_status:'Synthetic private only',
    licence_url:null,attribution:'Fixture',visibility:'private',rights_verified:false},now+2);
  const proposal={schema_version:1,protocol_version:'CILE-ENRICH-1',codebook_version:'1.0.0',target_id,input_sha256,
    generated_by:{agent:'extractor',model:'fixture',prompt_sha256:'1'.repeat(64)},source_coverage:'full_text',
    source_ids:[source_id,abstract],
    spans:[{id:'a',source_id,start_offset:0,end_offset:51,locator:'p. 1'},
      {id:'b',source_id,start_offset:53,end_offset:99,locator:'p. 2'},
      {id:'c',source_id,start_offset:101,end_offset:full.length,locator:'p. 3'},
      {id:'d',source_id:abstract,start_offset:0,end_offset:25,locator:'Abstract'}],
    summary:fact('Company control patterns','a','source'),contribution:missing,research_question:missing,
    infiltration_definition:missing,infiltration_operationalisation:missing,authors_limitations:missing,
    analyst_limitations:missing,studies:[],datasets:[],analyses:[],variable_uses:[],findings:[],
    framework:{status:'proposed',primary:'diagnosis',rationale:fact('Profiles of known cases'),alternative:null,
      secondary:[{category:'screening',rationale:fact('Test on unseen cases','b')},
        {category:'aetiology',rationale:fact('Entry mechanisms','c')}]}};
  opts.proposal?.(proposal);
  await storeExtraction(env,target,proposal,now+3);
  const packet=await x.core.packet({target_id});
  const reference=structuredClone(proposal);
  reference.generated_by={agent:'independent-reference:reader',model:'fixture',prompt_sha256:'2'.repeat(64)};
  reference.framework.secondary.reverse();
  reference.framework.rationale=fact('Business characteristics after detection');
  opts.reference?.(reference);
  const fields=['source_id','content_sha256','evidence_kind','source_url','version_label','observed_at'];
  const sources=packet.sources.map(s=>Object.fromEntries(fields.map(k=>[k,s[k]])));
  sources.sort((a,b)=>canonicalJson(a)<canonicalJson(b)?-1:1);
  const snapshot=await digest({candidate_id:paper.id,input_sha256,sources});
  const base={candidate_id:paper.id,input_sha256,source_snapshot_sha256:snapshot};
  const ref={protocol:'CILE-ASSESSMENT-REFERENCE-1',...base};
  const reference_sha256=await digest(reference);
  const refId={...ref,stage:'reference',request_sha256:await digest({...ref,assessment_sha256:reference_sha256,
    generated_by:reference.generated_by})};
  if(opts.badRef)refId.request_sha256='0'.repeat(64);
  await writeDevelopmentCheckpoint(env.REVIEW_EVIDENCE,{...refId,output:{assessment:reference}});
  const projection=await readPublicResearch(env,paper.id);
  const cmp={protocol:'CILE-ASSESSMENT-COMPARISON-1',...base,reference_sha256,proposal_revision:projection.revision};
  const assessor={agent:'comparison',model:'fixture',prompt_sha256:'3'.repeat(64)};
  const comparison={...cmp,assessor,source_fidelity:'pass',omissions:'none',classification_agreement:'agree',
    field_accuracy:'pass',mandatory_disagreement_paths:[],optional_disagreement_paths:[],
    compared_at:new Date(now+5).toISOString(),...opts.comparison};
  const cmpId={...cmp,stage:'comparison',request_sha256:await digest({...cmp,assessor})};
  if(opts.badCmp)cmpId.request_sha256='0'.repeat(64);
  await writeDevelopmentCheckpoint(env.REVIEW_EVIDENCE,{...cmpId,output:{comparison}});
  if(!opts.pending)await calibrate(env,opts.calibration);
  const verify=()=>verifyTaxonomyEvidence(env,paper.id,refId,cmpId);
  return {...x,env,pdf_sha256,verify,target,proposal,refId,cmpId,reference,packet,projection};
}

test('current private concordance binds both checkpoints, exact manifest, matching secondary set and no acceptance writes',async t=>{
  const x=await fixture(t);
  const before=x.db.prepare('SELECT total_changes() n').get().n;
  const result=await x.verify();
  assert.equal(result.status,'auto_final');
  assert.equal(result.primary,'diagnosis');
  assert.deepEqual(result.secondary,['aetiology','screening']);
  assert.equal(result.proposal_revision,x.projection.revision);
  assert.match(result.proof_sha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(await x.verify(),result);
  assert.equal(x.db.prepare('SELECT total_changes() n').get().n,before);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_adjudication_receipts').get().n,0);
  assert.equal(JSON.stringify(result).includes('fixture'),false);
  // Cross-language check against the actual source-first CLI.
  const key=execFileSync('python3',['-B','-c',`import sys,json
from scripts.enrichment.assessment_comparison import reference_identity,source_snapshot
p,a=json.load(sys.stdin)
t=p['target']
print(json.dumps(reference_identity(t['record_id'],t['input_sha256'],source_snapshot(p),a)))`],
    {cwd:new URL('../../',import.meta.url),input:JSON.stringify([x.packet,x.reference])});
  assert.deepEqual(JSON.parse(key),x.refId);
  await calibrate(x.env,{calibration_id:'CAL-TEST-2'});
  assert.notEqual((await x.verify()).proof_sha256,result.proof_sha256);
});

test('missing or differently fingerprinted calibration leaves only a pending state',async t=>{
  for(const options of [{pending:true},{calibration:{model:'other'}},{calibration:{prompt_sha256:'a'.repeat(64)}}]){
    const x=await fixture(t,options),result=await x.verify();
    assert.equal(result.status,'pending_calibration');
    assert.equal(result.primary,null);assert.equal(result.proof_sha256,null);
  }
  const x=await fixture(t,{pending:true});
  await calibrate(x.env);
  assert.equal((await x.verify()).status,'auto_final');
  x.env.CURATOR_LOGIN='another-owner';
  assert.equal((await x.verify()).status,'stale');
});

test('grounded disagreements carry a correction proof only after calibration, never automatic classes',async t=>{
  for(const change of [
    r=>r.framework.primary='therapy',r=>r.framework.secondary.pop(),r=>r.framework.alternative='therapy',
    r=>r.framework={...r.framework,status:'outside_framework',primary:null,secondary:[]},
  ]){
    const x=await fixture(t,{reference:change,pending:true});
    const pending=await x.verify();
    assert.equal(pending.status,'exception');assert.equal(pending.proof_sha256,null);
    await calibrate(x.env);
    const result=await x.verify();
    assert.equal(result.status,'exception');assert.equal(result.primary,null);assert.deepEqual(result.secondary,[]);
    assert.match(result.proof_sha256,/^[a-f0-9]{64}$/);
  }
  const x=await fixture(t,{reference:r=>r.framework.primary='therapy',
    comparison:{classification_agreement:'disagree',mandatory_disagreement_paths:['framework.primary']}});
  assert.match((await x.verify()).proof_sha256,/^[a-f0-9]{64}$/);
});

test('unsupported classes and non-independent references cannot obtain a correction proof',async t=>{
  for(const change of [
    r=>r.generated_by.agent='independent-reference:extractor',r=>r.generated_by.prompt_sha256='1'.repeat(64),
    r=>r.framework.rationale.evidence_span_ids=['d'],r=>r.framework.secondary[0].rationale.evidence_span_ids=['d'],
    r=>{r.source_ids.pop();r.spans.pop()},
  ]){
    const x=await fixture(t,{reference:change}),result=await x.verify();
    assert.equal(result.status,'exception',String(change));
    assert.deepEqual(result.secondary,[]);assert.equal(result.primary,null);assert.equal(result.proof_sha256,null);
  }
});

test('F3 uncertainty, errors and material disagreements cannot finalise a category',async t=>{
  for(const comparison of [{classification_agreement:'partial'},{omissions:'material'},{source_fidelity:'uncertain'},
    {field_accuracy:'fail'},{mandatory_disagreement_paths:['summary']},{optional_disagreement_paths:['framework.primary']}]){
    const x=await fixture(t,{comparison}),result=await x.verify();
    assert.equal(result.status,'exception');
    if(!comparison.classification_agreement&&!comparison.optional_disagreement_paths)assert.equal(result.proof_sha256,null);
  }
});

test('spoofed request digests, incorrect spans, foreign checkpoints and withholding all fail closed',async t=>{
  for(const options of [{badRef:true},{badCmp:true},{reference:r=>r.spans[0].end_offset=9999},
    {proposal:p=>p.summary.value=full}]){
    const x=await fixture(t,options);
    if(options.proposal)assert.equal(x.projection.availability,'withheld');
    assert.equal((await x.verify()).status,'stale');
  }
  const x=await fixture(t);
  assert.equal((await verifyTaxonomyEvidence(x.env,'CAND-OTHER',x.refId,x.cmpId)).status,'stale');
  assert.equal((await verifyTaxonomyEvidence(x.env,paper.id,null,null)).status,'stale');
});

test('foreign candidate versions and damaged PDF bytes fail closed',async t=>{
  for(const mutate of [
    x=>syncTargets(x.env,{schemaVersion:1,records:[{...paper,title:'New revision'}]},now+1000),
    x=>x.kv.delete('document:'+x.pdf_sha256+':0'),
  ]){
    const x=await fixture(t);await mutate(x);const result=await x.verify();
    assert.equal(result.status,'stale',String(mutate));assert.equal(result.proof_sha256,null);
  }
});

test('only a verified checkpoint pair can be superseded by a new proposal or source packet',async t=>{
  for(const mutate of [
    x=>storeExtraction(x.env,x.target,{...x.proposal,summary:fact('Revised summary')},now+1000),
    x=>saveSource(x.env,x.target,{provider:'Fixture',source_url:'https://example.org/revision',
      evidence_kind:'abstract',text:'Updated abstract.'},now+1000),
  ]){
    const x=await fixture(t);await mutate(x);
    const latest=await readPublicResearch(x.env,paper.id);
    assert.deepEqual(await x.verify(),{status:'superseded',primary:null,secondary:[],proof_sha256:null,
      input_sha256:x.target.input_sha256,proposal_revision:latest.revision});
    const bad=await fixture(t,{badCmp:true});await mutate(bad);
    assert.equal((await bad.verify()).status,'stale');
  }
});

test('a missing or temporarily unreadable dissent is never considered superseded',async t=>{
  const x=await fixture(t,{reference:r=>r.framework.primary='therapy'});
  const evidence=x.env.REVIEW_EVIDENCE;
  assert.equal((await x.verify()).status,'exception');
  for(const fail of [()=>null,()=>{throw Error('temporarily unavailable')}]){
    let reads=0;
    x.env.REVIEW_EVIDENCE={get:key=>key.startsWith('assessment-frontier:')&&++reads===2?fail():evidence.get(key)};
    const result=await x.verify();
    assert.equal(reads,2);assert.equal(result.status,'stale');assert.equal(result.proof_sha256,null);
  }
});

import {readDevelopmentCheckpoint} from '../src/calibration-development-checkpoint.js';
import {serviceSignature} from '../src/enrichment-store.js';
import {resolveTaxonomy,servePublicTaxonomy} from '../src/taxonomy-decisions.js';

async function signedPut(x,identity){
  const found=await readDevelopmentCheckpoint(x.env.REVIEW_EVIDENCE,identity);
  assert.equal(found.status,'found');
  const body=JSON.stringify({operation:'development-checkpoint-put',expected_commit:x.env.DEPLOY_COMMIT,
    checkpoint:found.checkpoint});
  const ts=String(Date.now()),nonce=crypto.randomUUID();
  const req=new Request('https://enrichment.internal/machine',{method:'POST',body,headers:{
    'Content-Type':'application/json','X-Enrichment-Timestamp':ts,'X-Enrichment-Nonce':nonce,
    'X-Enrichment-Signature':await serviceSignature(x.env.SESSION_SECRET,ts,nonce,body)}});
  const res=await x.core.fetch(req);
  assert.equal(res.status,201,await res.text());
}
async function indexed(t,options={}){
  const x=await fixture(t,options);
  Object.assign(x.core.env,{PAPER_ENRICHMENT_ENABLED:'true',GITHUB_REPOSITORY:x.env.GITHUB_REPOSITORY,CURATOR_LOGIN:x.env.CURATOR_LOGIN});
  await x.storage.put('activation:enrichment',{commit:x.env.DEPLOY_COMMIT});
  await signedPut(x,x.refId);
  await signedPut(x,x.cmpId);
  const api='https://enrichment.internal/api/paper-enrichment/taxonomy?id='+paper.id;
  const get=async()=>await (await x.core.fetch(new Request(api))).json();
  const post=data=>x.core.fetch(new Request(api,{method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json'}}));
  const read=async()=>await (await servePublicTaxonomy(new Request('https://example.org/api/public-taxonomy?id='+paper.id),x.core)).json();
  return {...x,get,post,read};
}
test('signed pair and calibration trigger a definitive primary and secondary set without accepting the paper',async t=>{
  const x=await indexed(t,{pending:true});
  assert.equal((await x.get()).status,'pending_calibration');
  assert.equal((await x.read()).status,'unavailable');
  const proposed={revision:(await x.get()).revision,action:'correct',primary:'therapy',secondary:[],reason:'Private correction'};
  assert.equal((await x.post(proposed)).status,409);
  await calibrate(x.env);
  const result=await x.read();
  assert.equal(result.status,'auto_final');
  assert.equal(result.primary,'diagnosis');
  assert.deepEqual(result.secondary,['aetiology','screening']);
  assert.equal(result.proposal_revision,x.projection.revision);
  await signedPut(x,x.refId);await signedPut(x,x.cmpId);
  assert.deepEqual(await x.read(),result);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_adjudication_receipts').get().n,0);
});
test('owner edits survive readback and replay, stay private, and cannot follow an unverified replacement',async t=>{
  const x=await indexed(t);
  const first=await x.get();
  assert.equal(first.status,'auto_final');
  const edit={revision:first.revision,action:'correct',primary:'therapy',secondary:['diagnosis'],reason:'Private correction'};
  for(const patch of [{reason:''},{secondary:['therapy']},{actor:'spoofed'},{primary:'unknown'}]){
    assert.equal((await x.post({...edit,...patch})).status,422);
  }
  const corrected=await x.post(edit);
  assert.equal(corrected.status,200);
  const after=await corrected.json();
  assert.deepEqual(await x.get(),after);
  assert.equal(after.history[0].reason,edit.reason);
  assert.equal((await x.post(edit)).status,409);
  await signedPut(x,x.cmpId);
  const visible=await x.read();
  assert.equal(visible.status,'corrected');
  assert.equal(visible.primary,'therapy');
  assert.deepEqual(visible.secondary,['diagnosis']);
  assert.doesNotMatch(JSON.stringify(visible),/Private|reviewer|history|reason|proof|actor/);
  const susp={revision:after.revision,action:'suspend',primary:null,secondary:[],reason:'Verify version again'};
  assert.equal((await x.post(susp)).status,200);
  const hidden=await x.get();
  assert.equal(hidden.status,'suspended');
  assert.equal(hidden.history.length,2);
  assert.equal((await x.read()).status,'unavailable');
  await calibrate(x.env,{calibration_id:'CAL-TEST-2'});
  const conflict=await x.get();
  assert.equal(conflict.status,'exception');
  assert.equal(conflict.can_correct,true);
  assert.equal((await x.read()).primary,null);
  assert.equal((await x.post({...edit,revision:conflict.revision})).status,200);
  assert.equal((await x.get()).history.length,3);
  const event=[...x.kv.keys()].find(k=>k.includes(':event:'));
  x.kv.get(event).reason='Tampered private explanation';
  assert.deepEqual(await x.read(),{error:'taxonomy_unavailable'});
});
test('a current disagreeing assessment requires a traceable manual correction',async t=>{
  const x=await indexed(t,{reference:r=>r.framework.primary='therapy',
    comparison:{classification_agreement:'disagree',mandatory_disagreement_paths:['framework.primary']}});
  const state=await x.get();
  assert.equal(state.status,'exception');
  assert.equal((await x.read()).status,'unavailable');
  const res=await x.post({revision:state.revision,action:'correct',primary:'therapy',secondary:[],reason:'Resolved from full text'});
  assert.equal(res.status,200);
  assert.equal((await x.read()).status,'corrected');
});
test('one unreadable pair blocks another concordance until verified as superseded',async t=>{
  const x=await indexed(t);
  const pair=[...x.kv.keys()].find(k=>k.includes(':pairs:'));
  const [original]=x.kv.get(pair);
  const comparison={...original.comparison,request_sha256:'d'.repeat(64)};
  await x.storage.put(pair,[original,{...original,comparison,marker:await digest(comparison)}]);
  assert.equal((await x.get()).status,'stale');
  assert.equal((await x.read()).status,'unavailable');
  const verify=async (env,id,ref,cmp)=>cmp===comparison?{status:'superseded',input_sha256:x.target.input_sha256,
    proposal_revision:x.projection.revision}:x.verify();
  assert.equal((await resolveTaxonomy(x.env,x.storage,paper.id,verify)).view.status,'auto_final');
});
test('public endpoint rejects malformed requests and unexpected private fields',async()=>{
  const read=(suffix='',method='GET')=>servePublicTaxonomy(new Request('https://example.org/api/public-taxonomy?id='+paper.id+suffix,{method}),
    {fetch:async()=>Response.json({history:['Editorial comment']})});
  assert.equal((await read('&candidate=2')).status,400);
  assert.equal((await read('','POST')).status,405);
  const res=await read();
  assert.equal(res.status,503);
  assert.doesNotMatch(await res.text(),/history|Editorial/);
});
test('a comparison needs its retained reference before the first write and an intact outcome on every read',async t=>{
  const x=await indexed(t);
  const key=[...x.kv.keys()].find(k=>k.includes(':pairs:'));
  x.kv.get(key)[0].outcome='a'.repeat(64);
  assert.equal((await x.get()).status,'stale');
  const cmp=await readDevelopmentCheckpoint(x.env.REVIEW_EVIDENCE,x.cmpId);
  const {requireTaxonomyReference}=await import('../src/taxonomy-decisions.js');
  const reference=[...x.kv.keys()].find(k=>k.includes(':ref:'));
  await x.storage.delete(reference);
  await assert.rejects(requireTaxonomyReference(x.storage,x.env.REVIEW_EVIDENCE,cmp.checkpoint),{status:409});
});
test('the closed public and private decision mappings use the current profile and exclude acceptance',async t=>{
  const {readFileSync}=await import('node:fs');
  const read=path=>JSON.parse(readFileSync(new URL('../../ontology/'+path,import.meta.url)));
  const map=read('modules/taxonomy-decision.json'),profile=read('cile-review-profile.yaml');
  assert.equal(map.profile_version,profile.version);
  for(const name of map.classes)assert.ok(profile.classes[name]);
  for(const field of [map.private_fields,map.public_fields,map.internal_links]){
    for(const slot of Object.values(field))assert.ok(profile.slots[slot]||/^(schema|prov):/.test(slot));
  }
  assert.ok(profile.enums[map.category_enum]);
  const x=await indexed(t);
  const pub=await x.read(),priv=await x.get();
  assert.deepEqual(Object.keys(pub).sort(),Object.keys(map.public_fields).sort());
  assert.ok(Object.keys(priv).every(k=>Object.hasOwn(map.private_fields,k)));
  assert.deepEqual(map.public_states,['auto_final','corrected','unavailable']);
  for(const k of ['scientific_acceptance','automatic_inclusion','automatic_identity'])assert.equal(map[k],false);
});
