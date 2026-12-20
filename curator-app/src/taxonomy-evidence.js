/* Private, read-only proof of a class assignment. This is separate from
   eligibility, completion, scientific acceptance and the public projection. */
import cycle from '../../config/archive-cycle.json' with {type:'json'};
import {canonicalJson,sha256} from './review-v2.js';
import {validateExtraction} from './paper-enrichment.js';
import {inspectCompletionFacts,validateFrameworkAssessment} from './completion-policy.js';
import {proposalState,sourceSnapshot,calibrationFor} from './enrichment-adjudication.js';
import {projectResearch,validCandidate} from './public-paper-research.js';
import {
  ASSESSMENT_REFERENCE_PROTOCOL as REFERENCE, ASSESSMENT_COMPARISON_PROTOCOL as COMPARISON,
  readDevelopmentCheckpoint
} from './calibration-development-checkpoint.js';

const digest=value=>sha256(canonicalJson(value));
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const requireCurrent=ok=>{if(!ok)throw Error('taxonomy_evidence_stale')};
const targetRow=(db,id)=>db.prepare(`SELECT t.* FROM enrichment_targets t JOIN enrichment_inputs i
  ON i.target_id=t.target_id AND i.input_sha256=t.input_sha256 AND i.record_json=t.record_json
  WHERE t.cycle_id=? AND t.record_namespace='candidate' AND t.record_id=? AND t.active=1`).bind(cycle.review_id,id).first();

// Keep this selection identical to EnrichmentStore.packet, including other
// abstracts/excerpts. The reference binds the entire packet, not just cited rows.
async function packetRows(db,target){
  const result=await db.prepare(`SELECT * FROM enrichment_sources WHERE target_id=? AND input_sha256=?
    AND evidence_kind IN ('abstract','full_text','full_text_excerpt')
    ORDER BY CASE evidence_kind WHEN 'full_text' THEN 0 ELSE 1 END,observed_at DESC LIMIT 3`)
    .bind(target.target_id,target.input_sha256).all();
  return result.results;
}
async function verifiedPacket(env,target,rows){
  const sources=[],summaries=[];
  for(const row of rows){
    const {source_id,content_sha256,evidence_kind,source_url,version_label,observed_at}=row;
    const body=await env.REVIEW_EVIDENCE.get(row.storage_key);
    const text=await body?.text();
    requireCurrent(typeof text==='string'&&text.trim()&&await sha256(text)===content_sha256);
    requireCurrent(source_id===await digest([target.target_id,target.input_sha256,row.provider,source_url,evidence_kind,content_sha256]));
    sources.push({...row,text});
    summaries.push({source_id,content_sha256,evidence_kind,source_url,version_label,observed_at});
  }
  requireCurrent(sources.some(s=>s.evidence_kind==='full_text'));
  // Python comparison client sorts canonical JSON by code point, never by locale.
  summaries.sort((a,b)=>canonicalJson(a)<canonicalJson(b)?-1:canonicalJson(a)>canonicalJson(b)?1:0);
  return {sources,snapshot:await digest({candidate_id:target.record_id,input_sha256:target.input_sha256,sources:summaries})};
}

async function verifiedCheckpoints(env,binding,referenceIdentity,comparisonIdentity,proposalRevision){
  const reference=await readDevelopmentCheckpoint(env.REVIEW_EVIDENCE,referenceIdentity);
  requireCurrent(reference.status==='found');
  const assessment=reference.checkpoint.output.assessment;
  const reference_sha256=await digest(assessment);
  const ref={protocol:REFERENCE,...binding};
  const refRequest=await digest({...ref,assessment_sha256:reference_sha256,generated_by:assessment.generated_by});
  requireCurrent(same(referenceIdentity,{...ref,request_sha256:refRequest,stage:'reference'}));
  const result=await readDevelopmentCheckpoint(env.REVIEW_EVIDENCE,comparisonIdentity);
  requireCurrent(result.status==='found');
  const comparison=result.checkpoint.output.comparison;
  const cmp={protocol:COMPARISON,...binding,proposal_revision:proposalRevision,reference_sha256};
  const cmpRequest=await digest({...cmp,assessor:comparison.assessor});
  requireCurrent(same(comparisonIdentity,{...cmp,request_sha256:cmpRequest,stage:'comparison'}));
  return {assessment,comparison};
}

// The approval importer stores the checklist as a commitment. Rebuild all
// mandatory true flags to verify the retained human-reviewed manifest.
async function approvedCalibration(env,input){
  let row;
  try{row=await calibrationFor(env,input)}
  catch(e){if(e.message==='accepted_calibration_required')return null;throw e}
  const {calibration_id,protocol_version,codebook_version,model,prompt_sha256,benchmark_sha256,
    metrics_sha256,benchmark_size,reference_checked_cases,full_text_cases,hard_cases}=row;
  const manifest={action:'approve_enrichment_calibration',calibration_id,protocol_version,codebook_version,
    model,prompt_sha256,benchmark_sha256,metrics_sha256,benchmark_size,reference_checked_cases,full_text_cases,
    hard_cases,heterogeneous_designs:true,source_fidelity_checked:true,omissions_checked:true,
    classification_agreement_checked:true,field_accuracy_checked:true,cost_limits_checked:true};
  requireCurrent(/^[A-Za-z0-9-]{8,100}$/.test(calibration_id)&&hex(benchmark_sha256)&&hex(metrics_sha256)
    &&Number.isSafeInteger(benchmark_size)&&benchmark_size>=12&&benchmark_size<=18
    &&reference_checked_cases===benchmark_size
    &&[hard_cases,full_text_cases].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=benchmark_size)
    &&row.manifest_sha256===await digest(manifest));
  requireCurrent(env.GITHUB_REPOSITORY&&row.repository===env.GITHUB_REPOSITORY
    &&env.CURATOR_LOGIN&&row.human_login===env.CURATOR_LOGIN&&/^[1-9]\d*$/.test(row.human_review_id)
    &&Number.isSafeInteger(row.pr_number)&&row.pr_number>0&&/^[0-9a-f]{40}$/.test(row.reviewed_commit)
    &&Number.isFinite(Date.parse(row.approved_at))&&Number.isFinite(Date.parse(row.imported_at)));
  return row;
}

const secondary=assessment=>assessment.framework.secondary.map(s=>s.category).sort();
function classSources(assessment,sources){
  const spans=new Map(assessment.spans.map(s=>[s.id,s]));
  const roles=[assessment.framework,...assessment.framework.secondary];
  return sources.filter(s=>s.evidence_kind==='full_text'&&roles.every(({rationale})=>
    rationale.evidence_span_ids.some(id=>spans.get(id)?.source_id===s.source_id))).map(s=>s.source_id);
}
function independentReadings(proposal,reference,sources){
  const generator=proposal.generated_by,reader=reference.generated_by;
  const normal=value=>value.normalize('NFKC').trim().toLowerCase();
  const agent=normal(reader.agent.slice('independent-reference:'.length));
  if(!reader.agent.startsWith('independent-reference:')||!agent||!normal(generator.agent)
    ||agent===normal(generator.agent)||normal(generator.agent).startsWith('independent-reference:')
    ||!reader.model?.trim()||!hex(reader.prompt_sha256)||reader.prompt_sha256===generator.prompt_sha256)return false;
  if(!same([...proposal.source_ids].sort(),[...reference.source_ids].sort()))return false;
  // A shared full-text source must support every class on both sides. A
  // full-text id somewhere in the packet cannot upgrade abstract-only coding.
  const cited=classSources(proposal,sources);
  return classSources(reference,sources).some(id=>cited.includes(id));
}
function taxonomyOutcome(proposal,reference,comparison,sources){
  const a=proposal.framework,b=reference.framework;
  const classPath=path=>/^(?:[$][./]|[/])?(?:framework|classification|taxonomy)(?:[./[]|$)/i.test(path);
  const supported=independentReadings(proposal,reference,sources)
    &&comparison.source_fidelity==='pass'&&comparison.field_accuracy==='pass'
    &&['none','nonmaterial'].includes(comparison.omissions)
    &&comparison.mandatory_disagreement_paths.every(classPath);
  if(!supported)return 'unsupported';
  if(a.status!=='proposed'||b.status!=='proposed'){
    return a.status!==b.status?'disagreement':'unsupported';
  }
  if(a.primary!==b.primary||!same(secondary(proposal),secondary(reference))
    ||a.alternative!==null||b.alternative!==null||comparison.classification_agreement!=='agree'
    ||comparison.mandatory_disagreement_paths.length
    ||comparison.optional_disagreement_paths.some(path=>/framework|class|taxonom|primary|secondary|alternative|rationale/i.test(path)))
    return 'disagreement';
  return 'concordant';
}

export async function verifyTaxonomyEvidence(env,candidateId,referenceIdentity,comparisonIdentity,expectedOutcome=null){
  const empty={primary:null,secondary:[],input_sha256:null,proposal_revision:null,proof_sha256:null};
  try{
    requireCurrent(validCandidate(candidateId)&&referenceIdentity?.protocol===REFERENCE&&comparisonIdentity?.protocol===COMPARISON
      &&referenceIdentity.candidate_id===candidateId&&comparisonIdentity.candidate_id===candidateId);
    const db=env.REVIEW_DB,target=await targetRow(db,candidateId);
    requireCurrent(target&&target.target_id===await sha256(cycle.review_id+':candidate:'+candidateId)
      &&target.input_sha256===referenceIdentity.input_sha256&&target.input_sha256===comparisonIdentity.input_sha256);
    const state=await proposalState(env,target);
    requireCurrent(state);
    const {input,proposal}=state;
    requireCurrent(proposal.proposal_id===await sha256(target.target_id+target.input_sha256+proposal.payload_sha256)
      &&same(JSON.parse(proposal.generated_by),input.generated_by));
    const rows=await packetRows(db,target);
    const {sources,snapshot}=await verifiedPacket(env,target,rows);
    validateExtraction(input,target,sources);
    const selected=sources.filter(s=>input.source_ids.includes(s.source_id));
    const projection=await projectResearch(target,{...proposal,payload_json:canonicalJson(input)},selected);
    requireCurrent(projection.availability==='available'&&projection.research?.source_coverage==='full_text'
      &&await digest(projection.candidate)===target.input_sha256);
    // Verify both stored checkpoints against their own binding before deciding
    // they refer to a different version. An unreadable pair may be a dissent.
    const binding={candidate_id:candidateId,input_sha256:target.input_sha256,
      source_snapshot_sha256:referenceIdentity.source_snapshot_sha256};
    const {assessment,comparison}=await verifiedCheckpoints(env,binding,referenceIdentity,comparisonIdentity,comparisonIdentity.proposal_revision);
    if(expectedOutcome!==null)requireCurrent(await digest(comparison)===expectedOutcome);
    requireCurrent(assessment.target_id===target.target_id&&assessment.input_sha256===target.input_sha256);
    const current={...empty,input_sha256:target.input_sha256,proposal_revision:projection.revision};
    async function checkSelectors(){
      const latest=await db.prepare(`SELECT proposal_id FROM enrichment_proposals WHERE target_id=? AND input_sha256=?
        ORDER BY created_at DESC,proposal_id DESC LIMIT 1`).bind(target.target_id,target.input_sha256).first();
      requireCurrent(latest?.proposal_id===proposal.proposal_id&&same(rows,await packetRows(db,target))
        &&same(target,await targetRow(db,candidateId)));
    }
    if(comparison.proposal_revision!==projection.revision||binding.source_snapshot_sha256!==snapshot){
      await checkSelectors();
      return {...current,status:'superseded'};
    }
    validateExtraction(assessment,target,sources);
    validateFrameworkAssessment(assessment.framework);
    requireCurrent(assessment.protocol_version===input.protocol_version&&assessment.codebook_version===input.codebook_version
      &&assessment.source_coverage==='full_text'&&!inspectCompletionFacts(assessment).unresolved);
    // Also rehash retained PDF bytes when this manifestation requires them.
    const retained=await sourceSnapshot(env,target,input);
    const calibration=await approvedCalibration(env,input);
    const proof=await digest({binding,retained,proposal_sha256:proposal.payload_sha256,
      referenceIdentity,comparisonIdentity,comparison,calibration});
    // Recheck the mutable selectors after the private asynchronous reads.
    requireCurrent(same(calibration,await approvedCalibration(env,input)));
    await checkSelectors();
    const outcome=taxonomyOutcome(input,assessment,comparison,sources);
    if(outcome!=='concordant')return {...current,status:'exception',
      proof_sha256:calibration&&outcome==='disagreement'?proof:null};
    if(!calibration)return {...current,status:'pending_calibration'};
    return {...current,status:'auto_final',primary:input.framework.primary,secondary:secondary(input),proof_sha256:proof};
  }catch{
    // Do not leak identities, internal errors or stale assignments to callers.
    return {...empty,status:'stale'};
  }
}
