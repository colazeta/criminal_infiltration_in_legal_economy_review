import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnostic} from '../../scripts/architecture/backup-diagnostics.mjs';
test('backup transport diagnostics reveal only allowlisted phase and HTTP status',()=>{
 const url='https://criminal-infiltration-curator.colazeta-research.workers.dev/api/paper-enrichment-machine';
 const options={body:JSON.stringify({operation:'architecture-backup',backup:{part:'sql',table:'PRIVATE'},secret:'PRIVATE'})};
 assert.deepEqual(diagnostic(url,options,403),{stage:'backup_transport',phase:'sql',status:403});
 assert.deepEqual(diagnostic('https://PRIVATE',options,'PRIVATE'),{stage:'backup_transport',phase:'other',status:'transport_failure'});
 assert.ok(!JSON.stringify(diagnostic(url,{body:'PRIVATE'},503)).includes('PRIVATE'));
});

test('failure detail includes only a closed transport diagnosis',async()=>{
 const {failureCode}=await import('../../scripts/architecture/backup-diagnostics.mjs');
 assert.equal(await failureCode(Response.json({error_code:'service_auth_nonce_get_unavailable',other:'PRIVATE'})),'service_auth_nonce_get_unavailable');
 assert.equal(await failureCode(Response.json({error_code:'architecture_backup_failed'})),'architecture_backup_failed');
 assert.equal(await failureCode(Response.json({error_code:'PRIVATE'})),'unclassified');
 assert.equal(await failureCode(new Response('PRIVATE')),'unclassified');
});
