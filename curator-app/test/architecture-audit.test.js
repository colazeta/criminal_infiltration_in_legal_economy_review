import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,request} from './enrichment-store.test.js';
import {syncTargets,saveSource} from '../src/paper-enrichment.js';
import {ARCHIVE_TABLES,archiveSchema,auditArchitecture,databaseSnapshot} from '../src/architecture-audit.js';
import {archiveBackupPage,openBackupPage} from '../src/archive-preservation.js';
import {canonicalJson,sha256} from '../src/review-v2.js';

const record={id:'CAND-AUDIT-001',title:'Synthetic architecture fixture',doi:'',sourceLinks:['https://example.org/audit']};
async function fixture(){const x=setup();await x.core.ready;x.runtime=await x.core.environment();await syncTargets(x.runtime,{schemaVersion:1,records:[record]},Date.now());x.target=x.db.prepare('SELECT * FROM enrichment_targets').get();return x}

test('authenticated audit covers every target and returns no source or private row',async()=>{
 const x=await fixture();
 await saveSource(x.runtime,x.target,{provider:'Fixture',source_url:'https://example.org/audit',evidence_kind:'abstract',text:'Private source body never released in audit.'},Date.now());
 const before=x.db.prepare('SELECT COUNT(*) n FROM enrichment_sources').get().n;
 const response=await x.core.machine(await request({operation:'architecture-audit'}));
 assert.equal(response.status,200);const result=await response.json();
 assert.equal(result.complete,true);assert.equal(result.integrity_verified,true);assert.equal(result.checked_public_targets,1);
 assert.equal(result.cutover_ready,false);assert.equal(result.counts.enrichment_sources,1);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM enrichment_sources').get().n,before);
 const serial=JSON.stringify(result);
 for(const secret of [record.title,record.id,x.target.target_id,'Private source body','record_json','storage_key'])assert.ok(!serial.includes(secret));
});
test('damaged historical source is detected even when no current proposal uses it',async()=>{
 const x=await fixture();await saveSource(x.runtime,x.target,{provider:'Fixture',source_url:'https://example.org/audit',evidence_kind:'metadata',text:'Retained metadata.'},Date.now());
 const s=x.db.prepare('SELECT * FROM enrichment_sources').get();x.kv.delete('evidence:'+s.storage_key+':0');
 const audit=await auditArchitecture(x.runtime);assert.equal(audit.integrity_verified,false);assert.equal(audit.issues.source_object_unreadable,1);
});
test('all 294 current candidates are checked, including no-proposal records',async()=>{
 const x=await fixture();await syncTargets(x.runtime,{schemaVersion:1,records:Array.from({length:294},(_,i)=>({...record,id:'CAND-AUDIT-'+i}))},Date.now());
 const audit=await auditArchitecture(x.runtime);assert.equal(audit.checked_public_targets,294);assert.equal(audit.public_states.not_assessed,294);assert.equal(audit.integrity_verified,true);
});
test('schema drift blocks certification instead of ignoring an unexpected table',async()=>{
 const x=await fixture();x.db.exec('CREATE TABLE unexpected_private_store(id TEXT)');
 await assert.rejects(auditArchitecture(x.runtime),/architecture_schema_set_mismatch/);
 const r=await x.core.machine(await request({operation:'architecture-audit'}));assert.equal(r.status,503);assert.deepEqual(await r.json(),{error_code:'architecture_schema_set_mismatch'});
});
test('known Cloudflare KV tables are accessed through adapters and do not masquerade as application schema',async()=>{
 const x=await fixture();x.db.exec('CREATE TABLE _cf_KV(key TEXT,value BLOB); CREATE TABLE _cf_EXTERNALS(id INTEGER); CREATE TABLE __cf_kv(key TEXT); CREATE TABLE _cf_METADATA(key INTEGER,value BLOB)');
 const r=await auditArchitecture(x.runtime);assert.equal(r.integrity_verified,true);assert.equal(Object.keys(r.counts).length,46);
 x.db.exec('CREATE TABLE _cf_unknown_application(id TEXT)');
 await assert.rejects(auditArchitecture(x.runtime),/architecture_schema_set_mismatch/);
});
test('disabled foreign keys are a failed integrity gate',async()=>{
 const x=await fixture();x.db.exec('PRAGMA foreign_keys=OFF');
 const r=await auditArchitecture(x.runtime);assert.equal(r.integrity_verified,false);assert.equal(r.issues.foreign_keys_disabled,1);
});
test('schema census reveals only public names and hashes unknown private names',async()=>{
 const x=await fixture();x.db.exec('CREATE TABLE private_unmapped_name(secret TEXT); CREATE TABLE scholarly_works(work_id TEXT)');
 const response=await x.core.machine(await request({operation:'architecture-schema'}));assert.equal(response.status,200);
 const census=await response.json();assert.equal(census.expected_present.length,46);
 assert.deepEqual(census.expected_missing,[]);assert.deepEqual(census.other_mapped_present,['scholarly_works']);
 assert.deepEqual(census.unknown_table_sha256,[await sha256('private_unmapped_name')]);
 assert.ok(!JSON.stringify(census).includes('private_unmapped_name'));
 assert.equal((await x.core.machine(new Request('https://enrichment.internal/machine',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'architecture-schema'})}))).status,401);
});
test('concurrent data change cannot be certified as a single archive revision',async()=>{
 const x=await fixture();await saveSource(x.runtime,x.target,{provider:'Fixture',source_url:'https://example.org/audit',evidence_kind:'metadata',text:'Fixture'},Date.now());
 const original=x.runtime.REVIEW_EVIDENCE.get;let changed=false;
 x.runtime.REVIEW_EVIDENCE.get=async key=>{if(!changed){changed=true;x.db.exec("UPDATE enrichment_targets SET updated_at='changed' ")}return original(key)};
 await assert.rejects(auditArchitecture(x.runtime),/architecture_state_changed/);
});
test('failed private operation returns a closed code rather than private exception text',async()=>{
 const x=await fixture();const original=x.core.environment.bind(x.core);
 x.core.environment=async()=>{throw Error('PRIVATE source body and identity')};
 const response=await x.core.machine(await request({operation:'architecture-audit'}));
 assert.equal(response.status,503);assert.deepEqual(await response.json(),{error_code:'architecture_audit_failed'});x.core.environment=original;
});

test('selective retention preserves the previous canonical table, state and schema digests',async()=>{
 const x=await fixture();
 try{
  const insert=x.db.prepare("INSERT INTO enrichment_runs VALUES (?,'test',?,'now',NULL,'now','empty',NULL,NULL)");
  for(const id of ['z','È','e\u0300','a','A','雪','"','\n'])insert.run(id,id);
  const oldDigests={};
  for(const table of ARCHIVE_TABLES){
   const rows=x.db.prepare(`SELECT * FROM ${table}`).all();
   rows.sort((a,b)=>canonicalJson(a).localeCompare(canonicalJson(b),'en'));
   oldDigests[table]=await sha256(canonicalJson(rows));
  }
  const retained=await databaseSnapshot(x.runtime.REVIEW_DB,new Set(['enrichment_targets']));
  assert.deepEqual(Object.keys(retained.data),['enrichment_targets']);
  assert.deepEqual(retained.digests,oldDigests);
  assert.equal(retained.state_sha256,await sha256(canonicalJson(oldDigests)));
  const schema=await archiveSchema(x.runtime.REVIEW_DB);
  assert.deepEqual(schema.schema,retained.schema);
  assert.equal(schema.schema_sha256,await sha256(canonicalJson(retained.schema)));
  x.db.exec("UPDATE enrichment_runs SET status='failed'");
  const updated=await databaseSnapshot(x.runtime.REVIEW_DB,new Set());
  assert.deepEqual(updated.data,{});
  assert.notEqual(updated.state_sha256,retained.state_sha256);
 }finally{x.db.close()}
});

test('the encrypted catalogue and complete audit cover over 16M characters and reject over 32M in aggregate',async()=>{
 const x=await fixture();
 try{
  const text='x'.repeat(10_000);
  const run=x.db.prepare("INSERT INTO enrichment_runs VALUES (?,'test',?,'now',NULL,'now','empty',NULL,?)");
  for(let i=0;i<1600;i++)run.run(String(i),String(i),text);
  const snapshot_id=crypto.randomUUID();
  const envelope=await archiveBackupPage(x.runtime,x.storage,{part:'catalogue',snapshot_id});
  const catalogue=await openBackupPage(envelope,x.runtime.SESSION_SECRET,x.runtime.DEPLOY_COMMIT,snapshot_id);
  assert.deepEqual(Object.keys(catalogue.counts).sort(),ARCHIVE_TABLES);
  assert.equal(catalogue.counts.enrichment_runs,1600);
  const audit=await auditArchitecture(x.runtime);
  assert.equal(audit.integrity_verified,true);
  assert.equal(audit.state_sha256,catalogue.state_sha256);
  assert.deepEqual(audit.counts,catalogue.counts);
  // Neither table alone exceeds the cap. The joint census must still halt.
  const cite=x.db.prepare("INSERT INTO enrichment_citation_observations VALUES (?,?,?,'Fixture','incoming',?,'cited','snapshot',?,'now')");
  for(let i=0;i<1600;i++)cite.run(String(i),x.target.target_id,x.target.input_sha256,String(i),text);
  await assert.rejects(databaseSnapshot(x.runtime.REVIEW_DB,new Set()),/architecture_population_limit/);
 }finally{x.db.close()}
});

test('a table over the row limit stops the census before any partial digest is accepted',async()=>{
 const x=await fixture();
 try{
  const original=x.storage.sql.exec;
  x.storage.sql.exec=function(sql,...args){
   if(sql.startsWith('SELECT * FROM enrichment_runs ')){
    assert.match(sql,/LIMIT 100001$/);
    return {toArray:()=>new Array(100001).fill({})};
   }
   return original.call(this,sql,...args);
  };
  await assert.rejects(databaseSnapshot(x.runtime.REVIEW_DB,new Set()),/architecture_population_limit/);
 }finally{x.db.close()}
});
