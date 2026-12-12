import test from 'node:test';
import assert from 'node:assert/strict';
import {PINNED,capturePaged} from '../../scripts/architecture/paged-backup.mjs';
import {isolatedStore,restoreBackup} from '../../scripts/architecture/private-backup.mjs';
import {architectureSchema,databaseSnapshot} from '../src/architecture-audit.js';
import {archiveBackupPage,openBackupPage} from '../src/archive-preservation.js';
import {syncTargets} from '../src/paper-enrichment.js';

const key='temporary-key-for-local-preservation-test';
async function fixture(t){
  const x=isolatedStore(key,PINNED);
  t.after(()=>x.db.close());
  await x.core.requireReady();
  x.env=await x.core.environment();
  await syncTargets(x.env,{schemaVersion:1,records:Array.from({length:100},(_,i)=>({
    id:'CAND-RECOVERY-'+i,title:'Fixture '+i,doi:'',sourceLinks:['https://example.org/'+i]}))},Date.now());
  x.kv.set('retained:document',new Uint8Array([0,5,255]));
  x.kv.set('probe:omit','temporary');
  x.inventory=()=>architectureSchema(x.env);
  x.call=req=>archiveBackupPage(x.env,x.storage,req,x.core.backupPagination);
  return x;
}
test('two full encrypted scans reproduce the catalogue and reject damage',async t=>{
  const x=await fixture(t),requests=[];
  const {bundle,receipt}=await capturePaged(x.inventory,req=>{requests.push(req);return x.call(req)},key);
  const control=await databaseSnapshot(x.env.REVIEW_DB);
  assert.equal(receipt.state_sha256,control.state_sha256);
  assert.equal(receipt.alarm_observed,false);
  assert.equal(receipt.sql_tables,46);
  assert.equal(receipt.checked_public_targets,100);
  assert.equal(receipt.cutover_ready,false);
  assert.equal(receipt.integrity_verified,true);
  assert.equal(receipt.isolated_restore_verified,true);
  assert.equal(requests.some(r=>r.part==='catalogue'),false);
  assert.deepEqual(requests.filter(r=>r.table==='enrichment_targets').map(r=>r.offset),[0,100,0,100]);
  assert.ok(!JSON.stringify(bundle).includes('CAND-RECOVERY-'));
  const book=await openBackupPage(bundle.pages[0],key,PINNED,bundle.snapshot_id);
  assert.equal(book.catalogue_mode,'runner_double_scan_v1');
  assert.deepEqual(book.digests,control.digests);
  assert.equal((await restoreBackup(JSON.parse(JSON.stringify(bundle)),key)).kv_sha256,receipt.kv_sha256);
  bundle.pages[1].ciphertext=bundle.pages[1].ciphertext.slice(4);
  await assert.rejects(restoreBackup(bundle,key));
});
test('different deployment, table, schema, page offset or private bytes stop capture',async t=>{
  const x=await fixture(t);
  for(const delta of [{commit:'0'.repeat(40)},{expected_missing:['table']},{unknown_table_sha256:['0'.repeat(64)]},{platform_present:['_cf_OTHER']}]){
    await assert.rejects(capturePaged(async()=>({...await x.inventory(),...delta}),x.call,key),/paged_backup_gate_failed/);
  }
  let reads=0;
  await assert.rejects(capturePaged(async()=>({...await x.inventory(),...reads++?{schema_sha256:'1'.repeat(64)}:{}}),x.call,key));
  await assert.rejects(capturePaged(x.inventory,r=>x.call({...r,offset:100}),key));
  for(const change of [()=>x.db.exec("UPDATE enrichment_targets SET updated_at='changed'"),()=>x.kv.set('retained:document',1)]){
    let passes=0;
    await assert.rejects(capturePaged(x.inventory,r=>{
      if(r.part==='kv'&&!r.after&&++passes===2)change();
      return x.call(r);
    },key),/paged_backup_gate_failed/);
  }
});
