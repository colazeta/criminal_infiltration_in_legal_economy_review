import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isolatedStore,captureBackup} from '../../scripts/architecture/private-backup.mjs';
import {archiveBackupPage} from '../src/archive-preservation.js';
import {syncTargets} from '../src/paper-enrichment.js';
import {ingestAnnotation,parseAnnotation,readPublicAnnotations,listPrivateAnnotations,readPrivateAnnotation,auditAnnotations,reconcileAnnotationCensus} from '../src/annotation-archive.js';
import {servePublicAnnotations} from '../src/public-annotations.js';
import {canonicalJson,sha256} from '../src/review-v2.js';
import {serviceSignature} from '../src/enrichment-store.js';

const now=Date.parse('2026-09-19T00:00:00Z'),secret='annotation-test-only-private-backup-key',commit='d'.repeat(40);
const repo='https://github.com/colazeta/criminal_infiltration_in_legal_economy_review';
const candidate='CAND-ANNOTATION-TEST';
function input(){return {action:'observe',issue:{id:10,number:1,body:'<!-- curator-candidate:'+candidate+' -->',html_url:repo+'/issues/1',created_at:'2026-09-01T00:00:00Z',updated_at:'2026-09-01T00:00:00Z',actor:'PRIVATE REVIEWER'},comment:{id:100,body:`<!-- manual-scientific-enrichment:fixture:${candidate} -->
## Manual scientific enrichment packet — schema-aligned, non-decisional
### Top-level scientific fields
- **summary — reported:** Describes an observed relation.
- contribution: The rationale mentions prevention but does not propose that class.
#### Study S1
- population: First independent population.
#### Study S2
- population: Second independent population.
### Clinical-contribution framework — analyst proposal only
- primary: diagnosis
- secondary: aetiology
- alternative: prevention
- rationale: Compares traits; therapy is only mentioned here.
### Datasets
- D1 is named in the annotation without a verified study link.
### Analyst-only working notes
PRIVATE INTERNAL NOTE; PRIVATE REVIEWER
### Sources consulted, versions and QA
https://example.org/publication
`,html_url:repo+'/issues/1#issuecomment-100',created_at:'2026-09-02T00:00:00Z',updated_at:'2026-09-02T00:00:00Z',actor:'PRIVATE REVIEWER'}}}
async function fixture(){const x=isolatedStore(secret,commit);await x.core.requireReady();x.env=await x.core.environment();x.env.CURATOR_LOGIN='PRIVATE REVIEWER';await syncTargets(x.env,{schemaVersion:1,records:[{id:candidate,title:'Synthetic annotation target',doi:'',sourceLinks:['https://example.org/publication']}]},now);return x}

test('original ingress, scoped annotation and explicit classes are saved once under concurrent replay',async()=>{
 const x=await fixture(),data=input(),result=await Promise.all([ingestAnnotation(x.env,data,now),ingestAnnotation(x.env,data,now)]);
 assert.equal(result[0].annotation_id,result[1].annotation_id);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_ingress_snapshots').get().n,2);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,1);
 const out=await readPublicAnnotations(x.env,candidate);assert.equal(out.annotations.length,1);
 assert.deepEqual(out.annotations[0].sections.filter(s=>s.scope==='studies').map(s=>s.group_label),['S1','S2']);
 assert.deepEqual(out.annotations[0].classes.map(c=>[c.role,c.category]),[['primary','diagnosis'],['secondary','aetiology'],['alternative','prevention']]);
 for(const privateText of ['PRIVATE REVIEWER','PRIVATE INTERNAL NOTE','storage_key','actor'])assert.ok(!JSON.stringify(out).includes(privateText));
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_proposals').get().n,0);
 assert.deepEqual((await auditAnnotations(x.env)).binding_states,{candidate_bound:1,unresolved:0,conflict:0,unregistered:0});x.db.close();
});
test('authenticated private provenance exposes every retained annotation version and original source with integrity metadata',async()=>{
 const x=await fixture(),data=input();await ingestAnnotation(x.env,data,now);
 const revised=structuredClone(data);revised.comment.updated_at='2026-09-03T00:00:00Z';revised.comment.body=revised.comment.body.replace('primary: diagnosis','primary: screening');await ingestAnnotation(x.env,revised,now+1);
 const target=x.db.prepare('SELECT target_id FROM enrichment_targets WHERE record_id=?').get(candidate).target_id;
 const listing=await listPrivateAnnotations(x.env,target);assert.equal(listing.annotations.length,2);
 assert.ok(listing.annotations.every(a=>a.receipt?.source_sha256&&a.graph?.sections?.length));
 const detail=await readPrivateAnnotation(x.env,target,listing.annotations[0].annotation_id);
 assert.equal(detail.source.entity.actor,'PRIVATE REVIEWER');assert.match(detail.source.entity.body,/PRIVATE INTERNAL NOTE/);
 assert.equal(detail.issue.entity.body,'<!-- curator-candidate:'+candidate+' -->');assert.ok(detail.events.length>=1);
 assert.equal(detail.source.redactions_applied,0);assert.match(detail.transparency_note,/Credential-shaped strings/);x.db.close();
});
test('conflicting markers are retained privately without inventing a candidate association',async()=>{
 const x=await fixture(),data=input();data.issue.body='<!-- curator-candidate:CAND-DIFFERENT -->';
 const receipt=await ingestAnnotation(x.env,data,now);assert.equal(receipt.binding_state,'conflict');
 assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,0);
 assert.equal(x.db.prepare('SELECT target_id FROM enrichment_manual_annotations').get().target_id,null);
 assert.equal((await auditAnnotations(x.env)).binding_states.conflict,1);x.db.close();
});
test('source revisions supersede only their own comment; different comments remain coexisting proposals',async()=>{
 const x=await fixture(),a=input();await ingestAnnotation(x.env,a,now);
 const revised=structuredClone(a);revised.comment.updated_at='2026-09-03T00:00:00Z';revised.comment.body=revised.comment.body.replace('primary: diagnosis','primary: screening');await ingestAnnotation(x.env,revised,now+1);
 await ingestAnnotation(x.env,a,now+2);
 let out=await readPublicAnnotations(x.env,candidate);assert.equal(out.annotations.length,1);assert.equal(out.annotations[0].classes[0].category,'screening');
 const other=structuredClone(a);other.comment.id=101;other.comment.html_url=repo+'/issues/1#issuecomment-101';await ingestAnnotation(x.env,other,now+3);
 out=await readPublicAnnotations(x.env,candidate);assert.equal(out.annotations.length,2);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,3);x.db.close();
});
test('withdrawal is durable and a repeated or newer source observation cannot republish it',async()=>{
 const x=await fixture(),a=input();await ingestAnnotation(x.env,a,now);
 await ingestAnnotation(x.env,{...a,action:'withdraw'},now+1);await ingestAnnotation(x.env,{...a,action:'withdraw'},now+2);
 const newer=structuredClone(a);newer.comment.updated_at='2026-09-04T00:00:00Z';newer.comment.body+='\nNew non-decisional text.';await ingestAnnotation(x.env,newer,now+3);
 assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,0);
 assert.equal(x.db.prepare('SELECT state FROM enrichment_annotation_heads').get().state,'withdrawn');
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,2);
 assert.throws(()=>x.db.exec("UPDATE enrichment_annotation_heads SET state='current',record_version=record_version+1"),/annotation_withdrawal_requires_human_restore/);x.db.close();
});
test('same source time with different content is a retained conflict, not latest-string selection',async()=>{
 const x=await fixture(),a=input();await ingestAnnotation(x.env,a,now);
 a.comment.body=a.comment.body.replace('primary: diagnosis','primary: therapy');await ingestAnnotation(x.env,a,now+1);
 const out=await readPublicAnnotations(x.env,candidate);assert.equal(out.annotations.length,0);assert.equal(out.conflicts,1);assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,2);x.db.close();
});
test('replaying a conflicted original or an observed withdrawal cannot clear the conflict or create endless versions',async()=>{
 const x=await fixture(),a=input();await ingestAnnotation(x.env,a,now);
 const b=structuredClone(a);b.comment.body=b.comment.body.replace('primary: diagnosis','primary: therapy');await ingestAnnotation(x.env,b,now+1);
 await ingestAnnotation(x.env,a,now+2);assert.equal((await readPublicAnnotations(x.env,candidate)).conflicts,1);
 const version=x.db.prepare('SELECT record_version FROM enrichment_annotation_heads').get().record_version;
 await ingestAnnotation(x.env,a,now+3);assert.equal(x.db.prepare('SELECT record_version FROM enrichment_annotation_heads').get().record_version,version);
 await ingestAnnotation(x.env,{...a,action:'withdraw'},now+4);await ingestAnnotation(x.env,a,now+5);
 const withdrawnVersion=x.db.prepare('SELECT record_version FROM enrichment_annotation_heads').get().record_version;
 await ingestAnnotation(x.env,a,now+6);assert.equal(x.db.prepare('SELECT record_version FROM enrichment_annotation_heads').get().record_version,withdrawnVersion);x.db.close();
});
test('failed relation transaction retains original ingress for recovery without a successful annotation receipt',async()=>{
 const x=await fixture(),db=x.env.REVIEW_DB,original=db.batchValidated;db.batchValidated=(writes,reads,verify,receipt)=>original(writes,reads,()=>false,receipt);
 await assert.rejects(ingestAnnotation(x.env,input(),now),/annotation_transaction_failed/);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,0);assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_ingress_snapshots').get().n,2);
 db.batchValidated=original;await ingestAnnotation(x.env,input(),now);assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,1);x.db.close();
});
test('parser abstains from free-text class inference and hides private/unsafe fields',()=>{
 const p=parseAnnotation('### Clinical-contribution framework\n- primary: could be diagnosis or therapy\n- rationale: screening and prevention mentioned.\n### Top-level scientific fields\n- summary: Bearer abcdefghijklmnopqrstuvwxyz\n');
 assert.equal(p.classes.length,0);assert.equal(p.sections.at(-1).fields.length,0);assert.ok(p.unparsed_lines>0);
});
test('an external commenter cannot grant public visibility through a copied candidate marker',async()=>{
 const x=await fixture(),data=input();data.comment.actor='untrusted-external-commenter';await ingestAnnotation(x.env,data,now);
 assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,0);
 assert.equal(x.db.prepare('SELECT authorised_display FROM enrichment_manual_annotations').get().authorised_display,0);assert.equal((await auditAnnotations(x.env)).annotations,1);x.db.close();
});
test('encrypted archive restoration includes every original input, annotation relation and withdrawal',async()=>{
 const x=await fixture(),data=input();await ingestAnnotation(x.env,data,now);await ingestAnnotation(x.env,{...data,action:'withdraw'},now+1);
 const {bundle,receipt}=await captureBackup(request=>archiveBackupPage(x.env,x.storage,request),secret,commit);
 assert.equal(receipt.isolated_restore_verified,true);assert.equal(receipt.integrity_verified,true);assert.ok(!JSON.stringify(bundle).includes('PRIVATE REVIEWER'));x.db.close();
});
test('isolated restart verifies a current annotation with the deployed curator configuration and discloses no identity',async t=>{
 const x=await fixture();t.after(()=>x.db.close());
 const configured=JSON.parse(readFileSync(new URL('../wrangler.example.jsonc',import.meta.url),'utf8')).vars.CURATOR_LOGIN;
 x.env=await x.core.environment();
 assert.ok(x.env.CURATOR_LOGIN===configured);
 const data=input();data.comment.actor=configured;
 await ingestAnnotation(x.env,data,now);
 assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,1);
 const {receipt}=await captureBackup(request=>archiveBackupPage(x.env,x.storage,request),secret,commit);
 assert.equal(receipt.integrity_verified,true);
 assert.equal(receipt.checked_public_targets,1);
 assert.deepEqual(receipt.issues,{});
 assert.ok(!JSON.stringify(receipt).includes(configured));
 assert.ok(!JSON.stringify(receipt).includes(data.issue.actor));
});
test('isolated restart rejects an otherwise intact archive authorised under a different curator',async t=>{
 const x=await fixture();t.after(()=>x.db.close());
 await ingestAnnotation(x.env,input(),now);
 assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,1);
 await assert.rejects(captureBackup(request=>archiveBackupPage(x.env,x.storage,request),secret,commit),
   {message:'archive_preservation_gate_failed'});
});
test('complete upstream census retires a missing comment once and defers a concurrent newer head',async()=>{
 const x=await fixture();await ingestAnnotation(x.env,input(),now);
 const value={comment_ids:[],source_sha256:'a'.repeat(64),observed_before:new Date(now-1).toISOString()};
 const deferred=await reconcileAnnotationCensus(x.env,value,now+1);assert.equal(deferred.deferred,1);assert.equal(deferred.withdrawn,0);
 value.observed_before=new Date(now+1).toISOString();assert.equal((await reconcileAnnotationCensus(x.env,value,now+2)).withdrawn,1);
 assert.equal((await reconcileAnnotationCensus(x.env,value,now+3)).withdrawn,0);assert.equal((await readPublicAnnotations(x.env,candidate)).annotations.length,0);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_manual_annotations').get().n,1);x.db.close();
});
test('machine ingress requires the signed deployed version and bounds each batch',async()=>{
 const x=await fixture();
 async function send(data,signed=true){const body=JSON.stringify(data),timestamp=String(Date.now()),nonce=crypto.randomUUID();return x.core.machine(new Request('https://enrichment.internal/machine',{method:'POST',body,headers:{'Content-Type':'application/json',...(signed?{'X-Enrichment-Timestamp':timestamp,'X-Enrichment-Nonce':nonce,'X-Enrichment-Signature':await serviceSignature(secret,timestamp,nonce,body)}:{})}}))}
 const data={operation:'archive-annotation-batch',expected_commit:commit,ingress:[input(),input()]};
 assert.equal((await send(data,false)).status,401);assert.equal((await send({...data,expected_commit:'e'.repeat(40)})).status,409);
 assert.equal((await send({...data,ingress:Array(26).fill(input())})).status,422);
 const response=await send(data);assert.equal(response.status,200);const receipts=(await response.json()).receipts;assert.equal(receipts.length,2);assert.equal(receipts[0].annotation_id,receipts[1].annotation_id);assert.equal(receipts[1].replayed,true);x.db.close();
});

const endpoint='https://worker.example/api/public-annotations';
const publicRequest=()=>new Request(endpoint+'?id='+candidate,{headers:{Cookie:'private',Authorization:'private'}});
async function publicFixture(t){
 const x=await fixture();t.after(()=>x.db.close());
 x.core.env.CURATOR_LOGIN=x.env.CURATOR_LOGIN;
 return x;
}

test('public route emits only sealed reading fields and no raw GitHub link, internal ids or private text',async t=>{
 const x=await publicFixture(t),data=input();
 data.comment.body+=[
   'https://unrelated.example/path','https://docs.iza.org/paper?download=private',
   'https://docs.iza.org/secret%2Fvalue','https://docs.iza.org/paper?%61pi_key=hidden',
   'https://doi.org/10.1234/fixture','### Findings',
   '- reviewer: hidden','- field_id: hidden','- PRIVATE REVIEWER','- token=hidden',
   '- github_pat_short','- client_secret=hidden','- https://unrelated.example/',
   '- Observed associations were heterogeneous.', '- analyst_limitations: hidden', '- hidden'
 ].join('\n');
 const receipt=await ingestAnnotation(x.env,data,now);
 const store={fetch:async req=>{
  assert.equal(req.url,'https://enrichment.internal/public-annotations?id='+candidate);
  assert.equal(req.method,'GET');assert.deepEqual([...req.headers],[]);
  return x.core.fetch(req);
 }};
 const response=await servePublicAnnotations(publicRequest(),store);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'no-store');
 assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://colazeta.github.io');
 assert.equal(response.headers.get('Access-Control-Allow-Credentials'),null);
 const {revision,...view}=await response.json();
 assert.equal(revision,await sha256(canonicalJson(view)));
 assert.equal(view.candidate_id,candidate);assert.equal(view.projection_version,'CILE-PUBLIC-ANNOTATIONS-1');
 const [first]=view.annotations;
 assert.deepEqual(Object.keys(first).sort(),['assessment_state','classes','sections','updated_at']);
 assert.equal(first.assessment_state,'unreviewed_manual_support');
 assert.deepEqual(first.sections.find(s=>s.scope==='sources').fields.map(f=>f.value),
   ['https://example.org/publication','https://doi.org/10.1234/fixture']);
 const raw=JSON.stringify(view);
 assert.match(raw,/Observed associations were heterogeneous/);
 for(const forbidden of [receipt.annotation_id,'annotation_id','unparsed_lines','issuecomment','PRIVATE',
   'hidden','github_pat','unrelated','secret','download','field_id','reviewer','storage_key','actor'])assert.ok(!raw.includes(forbidden),forbidden);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_proposals').get().n,0);
});

test('public route accepts only one bounded id and GET, and does not forward upstream errors',async()=>{
 let calls=0;
 const store={fetch:async()=>{calls++;return new Response('private error',{status:500})}};
 for(const query of ['', '?id=X','?id='+candidate+'&id='+candidate,'?id='+candidate+'&view=raw','?id=CAND-123%2Fextra'])
   assert.equal((await servePublicAnnotations(new Request(endpoint+query),store)).status,400);
 for(const method of ['POST','PUT','HEAD','DELETE'])
   assert.equal((await servePublicAnnotations(new Request(endpoint,{method}),store)).status,405);
 assert.equal((await servePublicAnnotations(new Request(endpoint,{method:'OPTIONS'}),store)).status,204);
 assert.equal(calls,0);
 const response=await servePublicAnnotations(publicRequest(),store);
 assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'annotations_temporarily_unavailable'});
 assert.equal((await servePublicAnnotations(publicRequest(),null)).status,503);
});

test('mismatched candidate, digest, scope, state and leaking fields are rejected even across the store boundary',async t=>{
 const x=await publicFixture(t);await ingestAnnotation(x.env,input(),now);
 const original=await readPublicAnnotations(x.env,candidate);
 for(const change of [
   d=>d.candidate_id='CAND-OTHER', d=>d.annotations[0].annotation_id='hidden',
   d=>d.annotations[0].assessment_state='approved', d=>d.annotations[0].classes[0].role='accepted',
   d=>d.annotations[0].sections[0].fields[0].field_name='analyst_limitations',
   d=>d.annotations[0].sections[0].fields[0].value='Bearer hidden',
   d=>d.annotations[0].sections[0].fields[0].actor='hidden',
   d=>d.annotations[0].sections[0].scope='unexpected'
 ]){
  const copy=structuredClone(original);delete copy.revision;change(copy);copy.revision=await sha256(canonicalJson(copy));
  const result=await servePublicAnnotations(publicRequest(),{fetch:async()=>Response.json(copy)});
  assert.equal(result.status,503);assert.doesNotMatch(await result.text(),/hidden/);
 }
 original.revision='0'.repeat(64);
 assert.equal((await servePublicAnnotations(publicRequest(),{fetch:async()=>Response.json(original)})).status,503);
});

test('a missing or altered source, graph or receipt cannot be served as an empty result',async t=>{
 for(const damage of [
   x=>x.db.exec("DROP TRIGGER enrichment_annotation_receipts_no_update; UPDATE enrichment_annotation_receipts SET source_sha256=lower(hex(randomblob(32)))"),
   x=>x.db.exec("DROP TRIGGER enrichment_annotation_fields_no_update; UPDATE enrichment_annotation_fields SET value='changed'"),
   x=>x.kv.clear(), x=>{x.core.env.CURATOR_LOGIN='different-login'}
 ]){
   const x=await publicFixture(t);await ingestAnnotation(x.env,input(),now);damage(x);
   const response=await servePublicAnnotations(publicRequest(),x.core);
   assert.equal(response.status,503);
   assert.deepEqual(await response.json(),{error:'annotations_temporarily_unavailable'});
 }
});

test('an in-flight withdrawal cannot return the annotation that was just withdrawn',async t=>{
 const x=await publicFixture(t);const data=input();await ingestAnnotation(x.env,data,now);
 const original=x.env.REVIEW_EVIDENCE.get;
 let withdrawn=false;
 x.env.REVIEW_EVIDENCE.get=async key=>{
   if(!withdrawn){withdrawn=true;await ingestAnnotation(x.env,{...data,action:'withdraw'},now+1)}
   return original(key);
 };
 assert.equal((await servePublicAnnotations(publicRequest(),x.core)).status,503);
 const subsequent=await servePublicAnnotations(publicRequest(),x.core);
 assert.equal(subsequent.status,200);assert.deepEqual((await subsequent.json()).annotations,[]);
});
