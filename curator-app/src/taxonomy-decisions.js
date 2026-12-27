/* A definitive taxonomy is a reproducible view over the immutable F3 pair and
   the current calibration receipt. It grants no other scientific privilege. */
import {canonicalJson,sha256} from './review-v2.js';
import {validCandidate} from './public-paper-research.js';
import {verifyTaxonomyEvidence} from './taxonomy-evidence.js';
import {validateDevelopmentCheckpoint,readDevelopmentCheckpoint, ASSESSMENT_REFERENCE_PROTOCOL as REF,
        ASSESSMENT_COMPARISON_PROTOCOL as CMP} from './calibration-development-checkpoint.js';
import cycle from '../../config/archive-cycle.json' with {type:'json'};
import codebook from '../../ontology/vocabularies/clinical-contribution.json' with {type:'json'};

const codes=new Set(codebook.categories.map(c=>c.code));
const hash=value=>sha256(canonicalJson(value));
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const requireThat=(ok,status=503)=>{if(!ok)throw Object.assign(Error('taxonomy_unavailable'),{status})};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&same(Object.keys(x).sort(),[...keys].sort());
const base=id=>'taxonomy:1:'+id+':';
const pairKey=(id,input)=>base(id)+'pairs:'+input;
const stateKey=id=>base(id)+'edit';
const roles=(p,s)=>codes.has(p)&&Array.isArray(s)&&s.length<6&&new Set([p,...s]).size===s.length+1&&s.every(k=>codes.has(k));
const empty={primary:null,secondary:[]};
const maxPairs=24, maxEdits=100;

const referenceKey=(id,input,ref,snapshot)=>base(id)+'ref:'+input+':'+ref+':'+snapshot;

export async function requireTaxonomyReference(storage,evidence,checkpoint) {
  if(checkpoint?.protocol!==CMP)return;
  validateDevelopmentCheckpoint(checkpoint,{stored:true});
  const {candidate_id:id,input_sha256:input,reference_sha256:ref,source_snapshot_sha256:snapshot}=checkpoint;
  const identity=await storage.get(referenceKey(id,input,ref,snapshot));
  requireThat(identity&&identity.candidate_id===id&&identity.input_sha256===input
    &&identity.protocol===REF&&identity.source_snapshot_sha256===snapshot,409);
  const current=await readDevelopmentCheckpoint(evidence,identity);
  requireThat(current.status==='found'&&ref===await hash(current.checkpoint.output.assessment),409);
}

// Only the existing authenticated checkpoint writer calls this function. Do
// not infer a comparison from notes, a synopsis, a title or a public label.
export async function indexTaxonomyCheckpoint(storage,evidence,checkpoint) {
  if(![REF,CMP].includes(checkpoint.protocol))return;
  const {output,...identity}=checkpoint;
  const current=await readDevelopmentCheckpoint(evidence,identity);
  requireThat(current.status==='found'&&same(current.checkpoint,checkpoint));
  const {candidate_id:id,input_sha256:input}=identity;
  requireThat(validCandidate(id));
  if(identity.protocol===REF){
    const ref=await hash(output.assessment);
    const key=referenceKey(id,input,ref,identity.source_snapshot_sha256);
    await storage.transaction(async tx=>{
      const prior=await tx.get(key);
      if(prior)requireThat(same(prior,identity),409);
      else await tx.put(key,identity);
    });
    requireThat(same(await storage.get(key),identity));
    return;
  }
  const lookup=referenceKey(id,input,identity.reference_sha256,identity.source_snapshot_sha256);
  const key=pairKey(id,input);
  const marker=await hash(identity),outcome=await hash(output.comparison);
  await storage.transaction(async tx=>{
    const ref=await tx.get(lookup);
    requireThat(ref,409);
    const pairs=(await tx.get(key))??[];
    if(pairs.some(p=>p.marker===marker))return;
    requireThat(pairs.length<maxPairs,409);
    await tx.put(key,[...pairs,{marker,outcome,reference:ref,comparison:identity}]);
  });
  const result=await storage.get(key);
  requireThat(result.some(p=>p.marker===marker&&p.outcome===outcome&&same(p.comparison,identity)));
}

async function currentProof(env,storage,id,verify){
  const target=await env.REVIEW_DB.prepare("SELECT input_sha256 FROM enrichment_targets WHERE cycle_id=? AND record_namespace='candidate' AND record_id=? AND active=1")
    .bind(cycle.review_id,id).first();
  requireThat(hex(target?.input_sha256),404);
  const input=target.input_sha256, key=pairKey(id,input);
  const pairs=(await storage.get(key))??[];
  requireThat(Array.isArray(pairs)&&pairs.length<=maxPairs);
  const verified=[];
  for(const p of pairs){
    requireThat(p.marker===await hash(p.comparison)&&p.comparison.input_sha256===input);
    requireThat(hex(p.outcome));
    const r=await verify(env,id,p.reference,p.comparison,p.outcome);
    verified.push(r);
  }
  requireThat(same(pairs,(await storage.get(key))??[]),409);
  const fallback={...empty,proposal_revision:null,proof_sha256:null,input_sha256:input};
  if(verified.some(v=>v.status==='stale'))return {...fallback,status:'stale'};
  requireThat(verified.every(v=>v.input_sha256===input&&hex(v.proposal_revision)
    &&v.proposal_revision===verified[0].proposal_revision),409);
  const active=verified.filter(v=>v.status!=='superseded');
  if(!active.length)return {...fallback,status:pairs.length?'stale':'unavailable'};
  if(active.length===1)return active[0];
  // Independent comparisons on a single proposal never compete by write time.
  const first=active[0];
  const allFinal=active.every(v=>v.status==='auto_final'&&v.primary===first.primary&&same(v.secondary,first.secondary));
  const proof=active.every(v=>hex(v.proof_sha256))?await hash(active.map(v=>v.proof_sha256).sort()):null;
  if(active.every(v=>v.status==='pending_calibration'))return first;
  if(allFinal&&proof)return {...first,proof_sha256:proof};
  return {...fallback,status:'exception',proposal_revision:first.proposal_revision,proof_sha256:proof};
}

function validAction(value) {
  return typeof value.reason==='string'&&value.reason===value.reason.trim()&&value.reason.length>=5&&value.reason.length<=400
    &&!/[\u0000-\u001f\u007f]|\bBearer\s|gh[pousr]_|github_pat_|sk-(?:proj-)?[A-Za-z0-9_-]{12,}/i.test(value.reason)
    &&(value.action==='suspend'?same([value.primary,value.secondary],[null,[]]):
      value.action==='correct'&&roles(value.primary,value.secondary));
}

async function historyFor(storage,id,head){
  const list=[];
  let next=head;
  while(next){
    requireThat(hex(next)&&list.length<maxEdits);
    const event=await storage.get(base(id)+'event:'+next);
    requireThat(event&&event.candidate_id===id&&hex(event.proof)&&validAction(event)&&await hash(event)===next);
    list.unshift(event);
    next=event.previous;
  }
  return list;
}

export async function resolveTaxonomy(env,storage,id,verify=verifyTaxonomyEvidence){
  requireThat(validCandidate(id),400);
  const head=(await storage.get(stateKey(id)))??null;
  const proof=await currentProof(env,storage,id,verify);
  const changes=await historyFor(storage,id,head);
  const latest=changes.at(-1);
  let {status,primary,secondary}=proof;
  const canEdit=hex(proof.proof_sha256)&&['auto_final','exception'].includes(status);
  if(status==='auto_final')requireThat(canEdit&&roles(primary,secondary));
  if(latest&&canEdit) {
    if(latest.proof!==proof.proof_sha256){
      // A replacement source/prompt must not silently erase an explicit edit.
      status='exception'; primary=null; secondary=[];
    } else {
      status=latest.action==='suspend'?'suspended':'corrected';
      primary=latest.primary;secondary=latest.secondary;
    }
  }
  const history=changes.map(({action,primary,secondary,reason,at})=>({action,primary,secondary,reason,at}));
  const revision=await hash({id,head,proof});
  requireThat(((await storage.get(stateKey(id)))??null)===head,409);
  return {head,proof,view:{candidate_id:id,status,primary,secondary,revision,can_correct:canEdit&&history.length<maxEdits,history}};
}

export async function correctTaxonomy(env,storage,id,value,verify=verifyTaxonomyEvidence,now=Date.now()){
  requireThat(exact(value,['revision','action','primary','secondary','reason'])&&hex(value.revision)&&validAction(value),422);
  const {head,proof,view}=await resolveTaxonomy(env,storage,id,verify);
  requireThat(view.can_correct&&value.revision===view.revision,409);
  requireThat(typeof env.CURATOR_LOGIN==='string'&&env.CURATOR_LOGIN);
  const event={...value,candidate_id:id,previous:head,proof:proof.proof_sha256,actor:env.CURATOR_LOGIN,at:new Date(now).toISOString()};
  const digest=await hash(event);
  const key=base(id)+'event:'+digest;
  await storage.transaction(async tx=>{
    requireThat(((await tx.get(stateKey(id)))??null)===head&&!(await tx.get(key)),409);
    await tx.put({[key]:event,[stateKey(id)]:digest});
  });
  const after=await resolveTaxonomy(env,storage,id,verify);
  requireThat(after.head===digest&&after.proof.proof_sha256===event.proof
    &&after.view.status===(event.action==='correct'?'corrected':'suspended'),409);
  return after.view;
}

// This route is accessible only behind the Worker's existing authenticated
// owner check, including its CSRF check for all non-GET operations.
export async function curatorTaxonomy(request,env,storage) {
  const reply=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  try{
    const url=new URL(request.url),id=url.searchParams.get('id');
    requireThat([...url.searchParams].length===1&&validCandidate(id),400);
    if(request.method==='GET')return reply((await resolveTaxonomy(env,storage,id)).view);
    requireThat(request.method==='POST',405);
    requireThat(request.headers.get('Content-Type')?.split(';')[0].trim()==='application/json',415);
    const len=Number(request.headers.get('Content-Length'));
    requireThat(Number.isSafeInteger(len)&&len>=0&&len<=4096,413);
    const reader=request.body?.getReader();requireThat(reader,400);
    const bytes=new Uint8Array(4096);let n=0;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      if(n+value.length>bytes.length){await reader.cancel();requireThat(false,413)}
      bytes.set(value,n);n+=value.length;
    }
    let body;
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.slice(0,n)))}catch{return reply({error:'invalid_correction'},400)}
    return reply(await correctTaxonomy(env,storage,id,body));
  }catch(e){return reply({error:'taxonomy_unavailable'},e.status||503)}
}

export async function publicTaxonomy(env,storage,id){
  const {view,proof}=await resolveTaxonomy(env,storage,id);
  const visible=['auto_final','corrected'].includes(view.status);
  const data={schema_version:1,candidate_id:id,status:visible?view.status:'unavailable',
    primary:visible?view.primary:null,secondary:visible?view.secondary:[],proposal_revision:visible?proof.proposal_revision:null};
  return {...data,revision:await hash(data)};
}
export async function servePublicTaxonomy(request,store){
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':'https://colazeta.github.io','Vary':'Origin'};
  const reply=(body,status=200)=>Response.json(body,{status,headers});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET'}});
  if(request.method!=='GET')return reply({error:'method_not_allowed'},405);
  const url=new URL(request.url),id=url.searchParams.get('id');
  if(url.pathname!=='/api/public-taxonomy'||[...url.searchParams].length!==1||!validCandidate(id))return reply({error:'invalid_candidate'},400);
  try{
    const upstream=await store.fetch(new Request('https://enrichment.internal/public-taxonomy?id='+encodeURIComponent(id)));
    requireThat(upstream.ok);
    const data=await upstream.json();
    requireThat(exact(data,['schema_version','candidate_id','status','primary','secondary','proposal_revision','revision']));
    const {revision,...rest}=data;
    requireThat(data.schema_version===1&&data.candidate_id===id&&revision===await hash(rest));
    requireThat(data.status==='unavailable'?same([data.primary,data.secondary,data.proposal_revision],[null,[],null]):
      ['auto_final','corrected'].includes(data.status)&&roles(data.primary,data.secondary)&&hex(data.proposal_revision));
    return reply(data);
  }catch{return reply({error:'taxonomy_unavailable'},503)}
}
