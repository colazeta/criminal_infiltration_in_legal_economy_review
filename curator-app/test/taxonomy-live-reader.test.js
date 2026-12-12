/* Synthetic transport and UI tests. No scientific decisions or approvals. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createDocument} from './frontend-dom-fixture.js';
import {canonicalJson,sha256} from '../src/review-v2.js';

const source=fs.readFileSync(new URL('../../site/paper-sheet-research.js',import.meta.url),'utf8');
const candidate={id:'CAND-CONSENSUS-1',title:'Synthetic case',doi:'',sourceLinks:['https://example.org/study']};
const seal=async body=>({...body,revision:await sha256(canonicalJson(body))});
async function example(){
  const research={
    protocol_version:'CILE-ENRICH-1',codebook_version:'1.0.0',assessment_state:'unreviewed_proposal',
    generation_kind:'automated',source_coverage:'full_text',updated_at:'2026-09-11T00:00:00Z',
    sources:[],spans:[],studies:[],datasets:[],analyses:[],variable_uses:[],findings:[],
    framework:{status:'proposed',primary:'diagnosis',secondary:[{category:'therapy'},{category:'screening'}],alternative:null}
  };
  return seal({schema_version:1,projection_version:'CILE-PUBLIC-RESEARCH-1',candidate,availability:'available',research});
}
const decision=(data,changes={})=>seal({schema_version:1,candidate_id:candidate.id,status:'auto_final',
  primary:'diagnosis',secondary:['screening','therapy'],proposal_revision:data.revision,...changes});
const unavailable=data=>decision(data,{status:'unavailable',primary:null,secondary:[],proposal_revision:null});
async function until(test){
  for(let i=0;i<200;i++){
    if(test())return;
    await delay(5);
  }
  assert.fail('classification did not settle');
}

async function open(data,answer){
  const document=createDocument(),panel=document.createElement('section'),calls=[];
  let active=true;
  const fetch=async (url,options)=>{
    const endpoint=new URL(url);
    if(endpoint.pathname==='/api/public-taxonomy'){
      calls.push({url,options});
      return Response.json(await answer());
    }
    if(endpoint.pathname==='/api/public-paper-research'&&!endpoint.searchParams.has('view'))return Response.json(data);
    return new Response(null,{status:503});
  };
  const ctx=vm.createContext({document,URL,setTimeout,clearTimeout,fetch,AbortController,TextEncoder,crypto:webcrypto});
  vm.runInContext(source,ctx);
  await ctx.CILEPaperResearch.load(panel,candidate,()=>active);
  return {panel,calls,close(){active=false}};
}

test('definitive classes require verified extraction and public revision, with no change to eligibility or validation',async()=>{
  const data=await example();
  const {panel,calls}=await open(data,()=>decision(data));
  await until(()=>panel.textContent.includes('Classificazione definitiva'));
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-taxonomy?id=CAND-CONSENSUS-1');
  const {credentials,cache,redirect}=calls[0].options;
  assert.deepEqual([credentials,cache,redirect],['omit','no-store','error']);
  assert.match(panel.textContent,/Classificazione definitiva · concordanza dopo la calibrazione.*Classe principale · Diagnosi.*Screening, Terapia/);
  assert.match(panel.textContent,/Ammissibilità e validazione del paper restano separate/);
  assert.match(panel.textContent,/Classe principale proposta: Diagnosi/);
  assert.match(panel.textContent,/non validata scientificamente/);
  assert.equal(panel.querySelectorAll('script').length,0);
});

test('a current curator correction can override the existing proposal without rewriting it',async()=>{
  const data=await example();
  const {panel}=await open(data,()=>decision(data,{status:'corrected',primary:'prevention',secondary:[]}));
  await until(()=>panel.textContent.includes('Classificazione definitiva'));
  assert.match(panel.textContent,/Classificazione definitiva · corretta dal curatore.*Classe principale · Prevenzione/);
  assert.match(panel.textContent,/Classe principale proposta: Diagnosi/);
});

test('unavailable, withheld, stale and altered public research have separate outcomes',async()=>{
  const data=await example();
  const {panel}=await open(data,()=>unavailable(data));
  await until(()=>panel.textContent.includes('Nessuna decisione tassonomica attestata'));
  assert.doesNotMatch(panel.textContent,/Classificazione definitiva/);
  for(const availability of ['not_assessed','stale','withheld']){
    const view=await open({...data,availability,research:null},()=>decision(data));
    await delay(5);
    assert.equal(view.calls.length,0);
  }
  const drifted=await open({...data,research:{...data.research,updated_at:'changed'}},()=>decision(data));
  await until(()=>drifted.panel.textContent.includes('classificazione non verificabile'));
  assert.equal(drifted.calls.length,0);
  assert.doesNotMatch(drifted.panel.textContent,/Classificazione definitiva/);
});

test('offline, stale, malformed and discordant responses cannot grant final status',async()=>{
  const data=await example();
  for(const answer of [
    ()=>{throw Error('offline')},
    async()=>({...await decision(data),revision:'0'.repeat(64)}),
    ()=>decision(data,{candidate_id:'CAND-OTHER'}),
    ()=>decision(data,{proposal_revision:'0'.repeat(64)}),
    ()=>decision(data,{status:'corrected',proposal_revision:'0'.repeat(64)}),
    ()=>decision(data,{status:'corrected',primary:'__proto__'}),
    ()=>decision(data,{status:'accepted'}),
    ()=>decision(data,{status:'unavailable'}),
    ()=>decision(data,{status:'corrected',secondary:['therapy','therapy']}),
    ()=>decision(data,{status:'corrected',secondary:['diagnosis']}),
    ()=>decision(data,{primary:'aetiology'}),
    ()=>decision(data,{secondary:['therapy']}),
    ()=>decision(data,{private_context:'NEVER_SHOW'}),
  ]){
    const {panel}=await open(data,answer);
    await until(()=>panel.textContent.includes('classificazione non verificabile'));
    assert.doesNotMatch(panel.textContent,/Classificazione definitiva|NEVER_SHOW/);
    assert.match(panel.textContent,/Classe principale proposta: Diagnosi/);
  }
});

test('a delayed classification cannot alter a different paper',async()=>{
  const data=await example();
  let resolve;
  const pending=new Promise(done=>{resolve=done});
  const view=await open(data,()=>pending);
  await until(()=>view.calls.length===1);
  view.close();
  resolve(await decision(data));
  await delay(15);
  assert.doesNotMatch(view.panel.textContent,/Classificazione definitiva/);
});
