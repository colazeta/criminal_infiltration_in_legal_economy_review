// Synthetic private console checks. No classification or calibration result is created.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {createDocument} from './frontend-dom-fixture.js';

const source=readFileSync(new URL('../../site/enrichment.js',import.meta.url),'utf8');
const candidate='CAND-TEST-1';
const revision='a'.repeat(64);
const state={candidate_id:candidate,status:'auto_final',primary:'aetiology',secondary:['diagnosis'],
  revision,can_correct:true,history:[]};
const endpoint='/api/paper-enrichment/taxonomy?id='+candidate;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const reply=(body,status=200)=>Response.json(body,{status});
function corrected(change,history=[]){
  const {revision:old,...event}=change;
  return {...state,status:event.action==='correct'?'corrected':'suspended',
    primary:event.primary,secondary:event.secondary,revision:old==='b'.repeat(64)?'c'.repeat(64):'b'.repeat(64),
    history:[...history,{...event,at:'2026-12-12T10:00:00Z'}]};
}

async function setup({initial=state,token='test-token',csrf='test-csrf',onRequest}={}){
  const document=createDocument(),calls=[],questions=[];
  const targets=[1,2].map(n=>({target_id:String(n).repeat(64),record_namespace:'candidate',
    record_id:'CAND-TEST-'+n,record_json:JSON.stringify({id:'CAND-TEST-'+n,title:'Paper '+n})}));
  const sessionStorage={getItem:key=>({'criminal-infiltration-curator-session':token,'criminal-infiltration-curator-csrf':csrf})[key]};
  const window={addEventListener(){},confirm(text){questions.push(text);return window.accept;}};
  for(const name of ['detail','candidates','scope','status','refresh','filter']){
    const node=document.createElement('div');node.id='enrich-'+name;
  }
  let current=initial;
  const fetch=async (path,options)=>{
    const url=new URL(path,'https://private.invalid');
    switch(url.pathname.split('/').pop()){
      case 'status':return reply({enabled:true,jobs:[],runs:[]});
      case 'targets':return reply({targets});
      case 'target':return reply({target:targets.find(t=>t.target_id===url.searchParams.get('id')),jobs:[],sources:[],proposals:[]});
      case 'documents':return reply({documents:[]});
      case 'provenance':return reply({annotations:[]});
      case 'taxonomy':{
        calls.push({path,options});
        if(onRequest)return onRequest(calls.length,path,options);
        if(options.method==='POST')current=corrected(JSON.parse(options.body),current.history);
        return reply(current);
      }
      default:throw Error('Unexpected console endpoint');
    }
  };
  vm.runInNewContext(source,{URL,document,window,sessionStorage,fetch,AbortController,setTimeout,clearTimeout,
    location:{href:'https://private.invalid/enrichment.html?candidate='+candidate}});
  await tick();
  const pane=document.getElementById('enrich-detail'),panel=()=>pane.querySelector('#enrich-taxonomy');
  const buttons=()=>panel().querySelectorAll('button');
  const edit=(reason=' Nuova motivazione privata ',code='screening')=>{
    const select=panel().querySelector('select');select.value=code;select.fire('change');
    panel().querySelector('textarea').value=reason;
  };
  return {document,pane,panel,calls,questions,window,buttons,edit};
}

test('reads the candidate ID privately and keeps the editor separate from provenance',async()=>{
  const v=await setup();
  assert.equal(v.calls.length,1);
  assert.equal(v.calls[0].path,endpoint);
  assert.equal(v.calls[0].options.method,'GET');
  assert.match(v.panel().textContent,/Eziologia.*Diagnosi/);
  assert.match(v.panel().textContent,/Ammissibilità, validazione scientifica e pubblicazione/);
  assert.equal(v.pane.querySelector('.full-provenance').querySelector('#enrich-taxonomy'),null);
  const codes=JSON.parse(readFileSync(new URL('../../ontology/vocabularies/clinical-contribution.json',import.meta.url))).categories;
  assert.deepEqual(v.panel().querySelectorAll('option').slice(1).map(o=>[o.value,o.textContent]),codes.map(c=>[c.code,c.label]));
  assert.equal(v.panel().querySelectorAll('input')[0].disabled,true);
  assert.equal(v.panel().querySelector('details').open,false);
});

test('only an authorised current classification, exception or suspension has controls',async()=>{
  const exception={...state,status:'exception',primary:null,secondary:[]};
  for(const initial of [{...state,can_correct:false},{...exception,can_correct:false},{...exception,revision:'bad'},
    ...['pending_calibration','stale','unavailable'].map(status=>({...state,status,primary:null,secondary:[]})),
    {...state,candidate_id:'CAND-OTHER'}, {...state,revision:'bad'}, {...state,secondary:['aetiology']},
    {...state,primary:'experimental'}, {...state,can_correct:'true'}, {...state,status:'toString'}]){
    const v=await setup({initial});
    assert.equal(v.buttons().length,0);
    assert.match(v.pane.textContent,/Proposte di estrazione.*Trasparenza completa.*Relazioni di citazione/s);
  }
  const noToken=await setup({token:''});
  assert.equal(noToken.calls.length,0);
  assert.equal((await setup({csrf:''})).buttons().length,0);
  const failed=await setup({onRequest:()=>reply({error_code:'DO_NOT_DISPLAY'},503)});
  assert.match(failed.panel().textContent,/non verificabile/);
  assert.doesNotMatch(failed.pane.textContent,/DO_NOT_DISPLAY/);
  assert.match(failed.pane.textContent,/Relazioni di citazione/);
});

test('a verified disagreement or superseded correction invites a fresh choice without reusing an old class',async()=>{
  const prior={action:'correct',primary:'therapy',secondary:[],reason:'Motivo precedente',at:'2026-12-11T09:00:00Z'};
  for(const history of [[],[prior]]){
    const v=await setup({initial:{...state,status:'exception',primary:null,secondary:[],history}});
    const editor=v.panel().querySelector('select').parentNode.parentNode.parentNode;
    assert.equal(editor.open,true);
    assert.equal(v.panel().querySelector('select').value,'');
    assert.equal(v.panel().querySelectorAll('input').every(c=>!c.checked),true);
    assert.equal(v.calls.length,1);
    v.window.accept=true;v.edit('Risoluzione motivata','');v.buttons()[0].fire('click');
    assert.equal(v.questions.length,0);
    v.edit('Risoluzione motivata','prognosis');v.buttons()[0].fire('click');await tick();
    assert.equal(v.calls.length,3);
    assert.deepEqual(JSON.parse(v.calls[1].options.body),{revision,action:'correct',primary:'prognosis',secondary:[],reason:'Risoluzione motivata'});
    assert.match(v.panel().textContent,/Classe principale · Prognosi.*Correzione registrata e verificata/);
    if(history.length)assert.match(v.panel().textContent,/Motivo precedente/);
  }
});

test('requires a changed class, a valid reason, explicit confirmation, one authenticated write and exact readback',async()=>{
  const v=await setup();
  const [save]=v.buttons();
  v.edit('Testo privato','aetiology');save.fire('click');
  v.edit(' 1234 ');save.fire('click');
  v.edit('x'.repeat(401));save.fire('click');
  v.edit('Prima riga\nSeconda riga');save.fire('click');
  assert.equal(v.questions.length,0);
  v.edit();save.fire('click');
  assert.match(v.questions[0],/Screening.*Diagnosi/);
  assert.equal(v.calls.length,1);
  v.window.accept=true;save.fire('click');save.fire('click');await tick();
  assert.deepEqual(v.calls.map(c=>[c.path,c.options.method]),['GET','POST','GET'].map(m=>[endpoint,m]));
  for(const {options} of v.calls){
    assert.equal(options.headers.Authorization,'Bearer test-token');
    assert.equal(options.mode,'same-origin');assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  }
  const {options}=v.calls[1];
  assert.equal(options.headers['X-CSRF-Token'],'test-csrf');
  assert.equal(options.headers['Content-Type'],'application/json');
  assert.deepEqual(JSON.parse(options.body),{revision,action:'correct',primary:'screening',secondary:['diagnosis'],reason:'Nuova motivazione privata'});
  assert.match(v.panel().textContent,/Nuova motivazione privata.*Correzione registrata e verificata/);
  save.fire('click');assert.equal(v.calls.length,3);
});

test('suspension clears classes, stores private text safely and permits a later correction',async()=>{
  const v=await setup();v.window.accept=true;
  const reason='<img src=x onerror=alert(1)>';
  v.edit(reason);v.buttons()[1].fire('click');await tick();
  assert.deepEqual(JSON.parse(v.calls[1].options.body),{revision,action:'suspend',primary:null,secondary:[],reason});
  assert.equal(v.panel().querySelector('img'),null);
  assert.ok(v.panel().textContent.includes(reason));
  assert.equal(v.buttons().length,1);
  v.edit('Un nuovo motivo','therapy');v.buttons()[0].fire('click');await tick();
  assert.equal(JSON.parse(v.calls[3].options.body).revision,'b'.repeat(64));
  assert.match(v.panel().textContent,/Classe principale · Terapia.*registrata e verificata/);
});

test('conflicts, failed reads, mismatched revisions, classes and missing history cannot attest a save',async()=>{
  for(const fault of ['conflict','failed','digest','class','missing']){
    let changed;
    const v=await setup({onRequest:(n,path,options)=>{
      if(n===1)return reply(state);
      if(n===2){
        changed=corrected(JSON.parse(options.body));
        return fault==='conflict'?reply({},409):reply(changed);
      }
      if(fault==='failed')return reply({},503);
      return reply({...changed,...(fault==='digest'?{revision:'d'.repeat(64)}:fault==='class'?{primary:'therapy'}:{history:[]})});
    }});
    v.window.accept=true;v.edit();v.buttons()[0].fire('click');await tick();
    assert.doesNotMatch(v.panel().textContent,/registrata e verificata/);
    assert.match(v.panel().textContent,/Riapri il paper/);
    assert.equal(v.buttons().length,0);
    assert.equal(v.calls.filter(c=>c.options.method==='POST').length,1);
  }
});

test('a late read and a detached editor cannot alter another candidate',async()=>{
  let finish;
  const v=await setup({onRequest:n=>n===1?new Promise(resolve=>{finish=resolve;}):reply({...state,candidate_id:'CAND-TEST-2'})});
  const candidates=v.document.getElementById('enrich-candidates').querySelectorAll('button');
  candidates[1].fire('click');await tick();finish(reply({...state,status:'corrected'}));await tick();
  assert.match(v.pane.textContent,/Paper 2.*automatica definitiva/);
  const old=v.buttons()[0];v.edit();v.window.accept=true;
  candidates[0].fire('click');old.fire('click');await tick();
  assert.equal(v.questions.length,0);
  assert.equal(v.calls.some(c=>c.options.method==='POST'),false);
});
