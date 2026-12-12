/* Observe transport failures in the deployed backup client without changing its
   code, request, response, cryptography or restore gate. Never log request data. */
export function diagnostic(input,options,status){
  let phase='other';
  try{
    const url=new URL(typeof input==='string'?input:input.url);
    if(url.origin==='https://criminal-infiltration-curator.colazeta-research.workers.dev'){
      if(url.pathname==='/version')phase='version';
      else if(url.pathname==='/api/paper-enrichment-machine'){
        const body=JSON.parse(options?.body||'{}');
        if(body.operation==='architecture-backup'&&['catalogue','sql','kv'].includes(body.backup?.part))phase=body.backup.part;
      }
    }
  }catch{}
  return {stage:'backup_transport',phase,status:Number.isInteger(status)&&status>=100&&status<=599?status:'transport_failure'};
}
export async function failureCode(response){
  try{
    if(!/^application\/json\b/i.test(response.headers.get('Content-Type')||''))return 'unclassified';
    const {error_code:code}=await response.clone().json();
    if(typeof code==='string'&&/^(?:service_auth_nonce_(?:get|put|commit|transaction|list|delete)_unavailable|service_authentication_required|architecture_backup_failed|architecture_audit_failed|stale_deployment)$/.test(code))return code;
  }catch{}
  return 'unclassified';
}
const original=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
  try{
    const response=await original(input,options);
    if(!response.ok)process.stderr.write(JSON.stringify({...diagnostic(input,options,response.status),reason:await failureCode(response)})+'\n');
    return response;
  }catch(error){process.stderr.write(JSON.stringify(diagnostic(input,options,null))+'\n');throw error}
};
