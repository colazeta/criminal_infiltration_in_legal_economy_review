/* One pinned deployment cannot materialise its own catalogue. Use the same
   signed, encrypted page operation twice and mark the derived catalogue's
   provenance explicitly. Never fall back to this after an arbitrary error. */
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {BACKUP_CONTRACT,openBackupPage,sealBackupPage,digestRows} from '../../curator-app/src/archive-preservation.js';
import {ARCHIVE_TABLES,archiveSchema} from '../../curator-app/src/architecture-audit.js';
import {serviceSignature} from '../../curator-app/src/enrichment-store.js';
import {canonicalJson,sha256} from '../../curator-app/src/review-v2.js';
import {ORIGIN,fetchJSON,isolatedStore,restoreBackup,kvDigest,readKv} from './private-backup.mjs';

export const PINNED='53d727e168110084471f4c988fa25b02aebc8b9b';
const SCHEMA='33ac1b4593ebcf9388d464b4c56e6de7eefca20952b50a00a7239c6d8eb45ca6';
const mode='runner_double_scan_v1';
const check=ok=>{if(!ok)throw Error('paged_backup_gate_failed')};
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const platform=['__cf_kv','_cf_KV','_cf_EXTERNALS','_cf_METADATA'];
function inventory(info){
  check(info.contract==='CILE-ARCHITECTURE-SCHEMA-1'&&info.commit===PINNED&&info.private_content_exported===false);
  check(same(info.expected_present,ARCHIVE_TABLES)&&same(info.expected_missing,[])&&same(info.other_mapped_present,[])&&same(info.unknown_table_sha256,[]));
  check(Array.isArray(info.platform_present)&&same(info.platform_present,platform.filter(t=>info.platform_present.includes(t))));
  check(/^[0-9a-f]{64}$/.test(info.schema_sha256));
  return info;
}

async function scan(getPage,accept){
  const counts={},digests={};
  let remaining=32_000_000;
  for(const table of ARCHIVE_TABLES){
    const rows=[];
    remaining-=2;
    for(let offset=0;offset<=100000;offset+=100){
      const {page,envelope}=await getPage({part:'sql',table,offset});
      check(page.part==='sql'&&page.table===table&&page.offset===offset&&Array.isArray(page.rows));
      check(page.rows.length<=100&&offset+page.rows.length<=100000);
      for(const row of page.rows){
        remaining-=canonicalJson(row).length+(rows.length?1:0);
        check(remaining>=0);
        rows.push(row);
      }
      // A trailing empty page proves EOF for an exact multiple of 100.
      if(page.rows.length)accept(envelope);
      if(page.rows.length<100)break;
    }
    check(remaining>=0);
    counts[table]=rows.length;
    digests[table]=await digestRows(rows);
  }
  return {counts,digests,state_sha256:await sha256(canonicalJson(digests))};
}

export async function capturePaged(readInventory,call,secret,progress=()=>{}){
  const commit=PINNED,snapshot_id=crypto.randomUUID();
  const local=isolatedStore(secret,commit);
  let schema;
  try{
    await local.core.requireReady();
    schema=await archiveSchema((await local.core.environment()).REVIEW_DB);
    check(schema.schema_sha256===SCHEMA&&ARCHIVE_TABLES.length===46);
  }finally{local.db.close()}
  const first=inventory(await readInventory());
  const pages=[];
  let total=0;
  const getPage=async request=>{
    const envelope=await call({...request,snapshot_id});
    total+=JSON.stringify(envelope).length;
    check(total<=600000000);
    return {envelope,page:await openBackupPage(envelope,secret,commit,snapshot_id)};
  };
  const retain=page=>pages.push(page);
  progress('first_sql');
  const before=await scan(getPage,retain);
  progress('key_value');
  const kv=await kvDigest(await readKv(getPage,retain));
  check(kv===await kvDigest(await readKv(getPage)));
  progress('second_sql');
  const after=await scan(getPage,()=>{});
  check(same(before,after));
  const last=inventory(await readInventory());
  check(same(first,last));
  const seal=(scan,info)=>sealBackupPage({
    part:'catalogue',catalogue_mode:mode,...schema,...scan,
    live_schema_sha256:info.schema_sha256,kv_sha256:kv,alarm_observed:false,
    kv_exclusions:['nonce:','probe:'],scope:'entire_enrichment_store',other_stores_included:false,
  },secret,commit,snapshot_id);
  pages.unshift(await seal(before,first));
  pages.push(await seal(after,last));
  const bundle={contract:BACKUP_CONTRACT,commit,snapshot_id,pages};
  check(JSON.stringify(bundle).length<=300000000);
  progress('isolated_restore');
  const receipt=await restoreBackup(bundle,secret);
  check(receipt.integrity_verified&&receipt.isolated_restore_verified&&receipt.kv_sha256===kv);
  return {bundle,receipt:{...receipt,catalogue_mode:mode,alarm_observed:false,concurrent_change_checked:true,
    live_schema_sha256:first.schema_sha256,ciphertext_sha256:await sha256(canonicalJson(bundle))}};
}

async function main(){
  const secret=process.env.CURATOR_SESSION_SECRET;
  check(typeof secret==='string'&&secret.length>=32&&process.env.GITHUB_SHA===PINNED);
  check(process.argv[2]==='capture'&&process.argv.length===4);
  check((await fetchJSON(ORIGIN+'/version')).commit===PINNED);
  const send=async fields=>{
    const body=JSON.stringify({...fields,expected_commit:PINNED}),timestamp=String(Date.now()),nonce=crypto.randomUUID();
    return fetchJSON(ORIGIN+'/api/paper-enrichment-machine',{method:'POST',body,headers:{
      'Content-Type':'application/json','Accept':'application/json',
      'X-Enrichment-Timestamp':timestamp,'X-Enrichment-Nonce':nonce,
      'X-Enrichment-Signature':await serviceSignature(secret,timestamp,nonce,body)}});
  };
  const {bundle,receipt}=await capturePaged(()=>send({operation:'architecture-schema'}),
    backup=>send({operation:'architecture-backup',backup}),secret,
    stage=>process.stdout.write(JSON.stringify({paged_preservation:stage})+'\n'));
  const bytes=JSON.stringify(bundle);
  writeFileSync(process.argv[3],bytes,{mode:0o600,flag:'wx'});
  const file=readFileSync(process.argv[3],'utf8');
  check(file===bytes);
  const verify=await restoreBackup(JSON.parse(file),secret);
  check(verify.integrity_verified&&verify.isolated_restore_verified&&verify.state_sha256===receipt.state_sha256&&verify.kv_sha256===receipt.kv_sha256);
  check((await fetchJSON(ORIGIN+'/version')).commit===PINNED);
  process.stdout.write(JSON.stringify({...receipt,file_readback_verified:true,file_sha256:createHash('sha256').update(file).digest('hex')},null,2)+'\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(()=>{process.stderr.write('paged_backup_gate_failed\n');process.exitCode=1});
