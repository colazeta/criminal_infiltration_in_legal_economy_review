import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {nativeAdapter} from './sqlite-adapter-fixture.js';
import {syncTargets} from '../src/paper-enrichment.js';
import {preloadPublicCoverage} from '../src/enrichment-adjudication.js';
import {readPublicIndex,readPublicResearch,readPublicCompletion,publicResearchAudit} from '../src/public-paper-research.js';

async function fixture(t,n=1){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for(const name of ['0003_paper_enrichment','0005_enrichment_adjudication','0006_enrichment_delivery_assets','0007_extraction_relations']){
    db.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
  }
  const adapter=nativeAdapter(db),env={REVIEW_DB:adapter};
  const records=Array.from({length:n},(_,i)=>({
    id:'CAND-COST-'+String(i).padStart(3,'0'),title:'Synthetic '+i,doi:'',sourceLinks:['https://example.org/'+i],
  }));
  await syncTargets(env,{schemaVersion:1,records},Date.now());
  const targets=db.prepare('SELECT * FROM enrichment_targets ORDER BY record_id').all();
  const statements=[],prepare=adapter.prepare;
  adapter.prepare=sql=>{statements.push(sql);return prepare(sql)};
  const insert=db.prepare("INSERT INTO enrichment_citation_coverage VALUES (?,?,?,'Fixture','outgoing','snapshot','https://example.org/',?,NULL,NULL,'partial',?)");
  const coverage=(target,count,time='2026-10-12')=>insert.run(crypto.randomUUID(),target.target_id,target.input_sha256,count,time);
  return {env,db,targets,statements,coverage};
}

test('295 candidates use one coverage read per page and one per audit with exact indexed lookups',async t=>{
  const {env,db,targets,statements,coverage}=await fixture(t,295);
  for(const [i,target] of targets.entries())coverage(target,i);
  const reads=()=>statements.filter(sql=>sql.includes('FROM enrichment_citation_coverage')&&!sql.includes('COUNT(*)'));
  let page=await readPublicIndex(env);
  const records=[...page.records];
  while(page.next_cursor!==null){
    page=await readPublicIndex(env,page.next_cursor,page.index_revision);
    records.push(...page.records);
  }
  assert.equal(reads().length,6);
  assert.deepEqual(records.map(r=>r.reference_coverage[0].returned_count),targets.map((_,i)=>i));
  statements.length=0;
  const audit=await publicResearchAudit(env);
  assert.equal(reads().length,1);
  assert.deepEqual(audit.records.map(r=>r.completion_revision),records.map(r=>r.completion.revision));
  assert.equal(statements.filter(sql=>sql.includes('COUNT(DISTINCT cited_identifier)')).length,0);
  const lookups=new Set(statements.filter(sql=>sql.startsWith('SELECT * FROM enrichment_targets WHERE record_id=')));
  assert.ok(lookups.size>0);
  for(const sql of lookups){
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(targets[0].record_id,targets[0].cycle_id);
    assert.ok(plan.some(r=>/SEARCH enrichment_targets.*cycle_id=.*record_namespace=.*record_id=/.test(r.detail)));
  }
});

test('coverage preserves single-record revisions, first ties and exact input and namespace boundaries',async t=>{
  const {env,db,targets:[target],coverage}=await fixture(t);
  const id=target.record_id;
  coverage(target,1);
  coverage(target,2);
  coverage({...target,input_sha256:'a'.repeat(64)},3,'2026-10-13');
  db.prepare("INSERT INTO enrichment_targets SELECT 'other',cycle_id,'canonical',record_id,input_sha256,record_json,active,first_seen_at,updated_at FROM enrichment_targets").run();
  coverage({...target,target_id:'other'},4,'2026-10-14');
  const first=await readPublicIndex(env);
  assert.equal(first.total,1);
  assert.equal(first.records[0].reference_coverage[0].returned_count,1);
  const single=await readPublicCompletion(env,id);
  assert.equal(first.records[0].completion.revision,single.revision);
  assert.equal(JSON.stringify(first.records[0].reference_coverage),JSON.stringify(single.reference_coverage));
  assert.equal((await publicResearchAudit(env)).counts.registered,1);
  coverage(target,5,'2026-10-15');
  await assert.rejects(readPublicIndex(env,0,first.index_revision),/index_changed/);
  const next=await readPublicIndex(env);
  assert.equal(next.records[0].reference_coverage[0].returned_count,5);
  assert.equal(next.records[0].completion.revision,(await readPublicCompletion(env,id)).revision);
  db.exec("UPDATE enrichment_targets SET active=0 WHERE record_namespace='candidate'");
  assert.equal((await readPublicResearch(env,id)).availability,'not_registered');
  assert.equal((await readPublicCompletion(env,id)).status,'not_registered');
});

test('count distinct outgoing references separately only at the 501-item sentinel',async t=>{
  const {env,db,targets:[target],statements}=await fixture(t);
  const insert=db.prepare("INSERT INTO enrichment_citation_observations VALUES (?,?,?,'Fixture','outgoing','self',?,?,'https://example.org/','now')");
  const add=(i,snapshot='first')=>insert.run(crypto.randomUUID(),target.target_id,target.input_sha256,'doi:'+i,snapshot);
  for(let i=0;i<500;i++)add(i);
  add(0,'second');
  const before=await readPublicCompletion(env,target.record_id);
  assert.equal(before.outgoing_references.total_observed,500);
  assert.equal(before.outgoing_references.truncated,false);
  assert.equal(statements.filter(sql=>sql.includes('COUNT(DISTINCT cited_identifier)')).length,0);
  add(500);add(501);
  const after=await readPublicCompletion(env,target.record_id);
  assert.equal(after.outgoing_references.total_observed,502);
  assert.equal(after.outgoing_references.identifiers.length,500);
  assert.equal(after.outgoing_references.truncated,true);
  assert.equal(statements.filter(sql=>sql.includes('COUNT(DISTINCT cited_identifier)')).length,1);
});

test('oversized and failed coverage reads never masquerade as empty coverage',async()=>{
  const overflow={REVIEW_DB:{prepare(sql){
    assert.match(sql,/LIMIT 100001/);
    return {bind(){return this},async all(){return {results:new Array(100001)}}};
  }}};
  await assert.rejects(preloadPublicCoverage(overflow),/public_coverage_limit/);
  await assert.rejects(preloadPublicCoverage(overflow,new Array(51)),/invalid_coverage_page/);
  const unavailable={REVIEW_DB:{prepare(){throw Error('quota_unavailable')}}};
  await assert.rejects(preloadPublicCoverage(unavailable),/quota_unavailable/);
});
