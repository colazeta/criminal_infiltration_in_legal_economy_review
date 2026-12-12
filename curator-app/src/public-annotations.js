/* One current, unreviewed reading view. This route never proxies a request to
   GitHub, reads a raw comment or grants access to the private curator API. */
import contract from '../../ontology/modules/annotation-archive.json' with {type:'json'};
import acquisition from '../../config/oa-acquisition.json' with {type:'json'};
import {safeResearchUrl,validCandidate} from './public-paper-research.js';
import {canonicalJson,sha256} from './review-v2.js';

export const PUBLIC_ANNOTATIONS_PATH = '/api/public-annotations';
const categories = ['aetiology','diagnosis','screening','therapy','prognosis','prevention'];
const roles = ['primary','secondary','alternative'];
const invalid = () => { throw Error('annotation_projection_invalid'); };
const exact = (obj,keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
const bounded = (items,max) => Array.isArray(items) && items.length <= max;

function safeText(value,actors) {
  if(typeof value !== 'string' || !value.trim() || value.length > 12000) return false;
  const text = value.normalize('NFKC').toLowerCase();
  return !actors.some(actor => actor && text.includes(actor.normalize('NFKC').toLowerCase()))
    && !/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069@]|[a-f0-9]{64}/u.test(text)
    && !/(?:-----begin|sk-(?:proj-)?[a-z0-9_-]{12,}|gh[pousr]_|github_pat_|\bbearer\s+|\beyj[\w-]+\.[\w-]+\.)/.test(text)
    && !/(?:^|[^a-z0-9])(?:api[ _-]?key|token|password|credentials?|secret|signature|authorization|cookie|session|storage_key|input_sha256|access_key|private_key)(?![a-z0-9])/.test(text)
    && !/\b(?:reviewer|analyst|internal|private|working)[ _-]+(?:only|identity|notes?|name|comments?|limitations|source|key|assessment)\b/.test(text)
    && !/\b(?:source|target|field|annotation|section|assertion|snapshot|proposal|receipt|reviewer|span)[ _-]ids?\b|\b(?:actor|reviewer|login|notes?)\s*[:=]/.test(text);
}

function safeSource(value,actors,links) {
  if(!safeResearchUrl(value)) return false;
  const url = new URL(value);
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { return false; }
  if(url.port || url.hash || /[\\%]/.test(decoded) || !safeText(decoded,actors)
      || /(^|\.)(github\.com|githubusercontent\.com|github\.io|local|localhost|internal)$/i.test(url.hostname)) return false;
  // Only bibliographic parameters. Do not copy signed, login or redirect links.
  for(const [key,val] of url.searchParams) {
    if(!['abstract_id','article','context','sequence','isAllowed','idPubblicazione','handle','ln'].includes(key)
        || !/^[\w.\/-]{1,80}$/.test(val)) return false;
  }
  return !links || links.has(value) || Object.hasOwn(acquisition.hosts,url.hostname)
    || (url.hostname === 'doi.org' && /^\/10\.\d{4,9}\/\S+$/i.test(url.pathname));
}

function visibleField(scope,field,actors,links) {
  if(!exact(field,['field_name','value']) || !Object.hasOwn(contract.field_names,scope)
      || !contract.field_names[scope].includes(field.field_name)) return false;
  if(scope === 'sources') return safeSource(field.value,actors,links);
  return safeText(field.value,actors) && !/(?::\/\/|www\.|javascript:|data:text|<\/?[a-z!])/i.test(field.value);
}

function groupAllowed(scope,label,actors) {
  return ['studies','methods'].includes(scope)
    ? safeText(label,actors) && /^[A-Za-z0-9_-]{1,100}$/.test(label)
    : label === '';
}

export function displayAnnotation(graph,updated_at,actors,links) {
  const sections = [], classes = [], byField = new Map();
  for(const {section,field,category,role} of graph.classes) {
    const key = section + ':' + field;
    if(!byField.has(key)) byField.set(key,[]);
    byField.get(key).push({category,role});
  }
  for(const [index,{scope,group_label,fields}] of graph.sections.entries()) {
    if(!groupAllowed(scope,group_label,actors)) continue;
    const visible = [];
    for(const [position,field] of fields.entries()) {
      // A malformed heading in a free-text section must not make its
      // following notes part of the preceding scientific field.
      if(field.field_name === 'annotation_text' && /^(?:#|(?:analyst|reviewer|internal|private|working)[ _-]+(?:only|notes?|comments?|limitations|assessment)\b)/i.test(field.value)) break;
      if(!visibleField(scope,field,actors,links)) continue;
      visible.push({field_name:field.field_name,value:field.value});
      if(scope === 'framework' && roles.includes(field.field_name)) {
        classes.push(...(byField.get(index + ':' + position) || []));
      }
    }
    if(visible.length) sections.push({scope,group_label,fields:visible});
  }
  if(!sections.length) return null;
  return {assessment_state:'unreviewed_manual_support',updated_at,sections,classes};
}

// Check the internal response independently, including its final, outward-only
// digest. Never pass through unknown fields, upstream headers or error text.
async function validated(data,id) {
  if(!exact(data,['schema_version','projection_version','candidate_id','annotations','conflicts','revision'])
      || data.schema_version !== 1 || data.projection_version !== 'CILE-PUBLIC-ANNOTATIONS-1' || data.candidate_id !== id
      || !bounded(data.annotations,100) || !Number.isSafeInteger(data.conflicts) || data.conflicts < 0
      || data.conflicts + data.annotations.length > 100) invalid();
  const {revision,...payload} = data;
  const body = canonicalJson(payload);
  if(body.length > 750000 || revision !== await sha256(body)) invalid();
  for(const a of data.annotations) {
    if(!exact(a,['assessment_state','updated_at','sections','classes']) || a.assessment_state !== 'unreviewed_manual_support'
        || typeof a.updated_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(a.updated_at)
        || !Number.isFinite(Date.parse(a.updated_at)) || !bounded(a.sections,100) || !a.sections.length || !bounded(a.classes,12000)) invalid();
    let count = 0;
    for(const s of a.sections) {
      if(!exact(s,['scope','group_label','fields']) || typeof s.scope !== 'string' || !Object.hasOwn(contract.field_names,s.scope)
          || !groupAllowed(s.scope,s.group_label,[]) || !bounded(s.fields,2000) || !s.fields.length
          || (count += s.fields.length) > 2000 || s.fields.some(f => !visibleField(s.scope,f,[]))) invalid();
    }
    for(const c of a.classes) {
      if(!exact(c,['category','role']) || !categories.includes(c.category) || !roles.includes(c.role)) invalid();
    }
  }
  return data;
}

export async function servePublicAnnotations(request,store) {
  const headers = {'Cache-Control':'no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff',
    'Access-Control-Allow-Origin':'https://colazeta.github.io','Vary':'Origin'};
  const response = (data,status) => Response.json(data,{status,headers});
  if(request.method === 'OPTIONS') return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET'}});
  if(request.method !== 'GET') return response({error:'method_not_allowed'},405);
  const url = new URL(request.url),id = url.searchParams.get('id');
  if(url.pathname !== PUBLIC_ANNOTATIONS_PATH || [...url.searchParams].length !== 1 || !validCandidate(id))
    return response({error:'invalid_candidate'},400);
  try {
    if(!store) invalid();
    const internal = await store.fetch(new Request('https://enrichment.internal/public-annotations?id=' + encodeURIComponent(id)));
    if(!internal.ok) invalid();
    return response(await validated(await internal.json(),id),200);
  } catch {
    return response({error:'annotations_temporarily_unavailable'},503);
  }
}
