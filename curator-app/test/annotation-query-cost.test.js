import test from 'node:test';
import assert from 'node:assert/strict';
import {isolatedStore} from '../../scripts/architecture/private-backup.mjs';
import {syncTargets} from '../src/paper-enrichment.js';
import {ingestAnnotation,readAnnotationGraph,readPublicAnnotations,auditAnnotations} from '../src/annotation-archive.js';

const now = Date.parse('2026-09-20T00:00:00Z');
const repo = 'https://github.com/colazeta/criminal_infiltration_in_legal_economy_review';
const candidate = i => 'CAND-QUERY-'+i;
function observation(i,actor) {
  const url = repo+'/issues/'+i;
  const stamp = {actor,created_at:'2026-09-01T00:00:00Z',updated_at:'2026-09-01T00:00:00Z'};
  return {
    action:'observe',
    issue:{...stamp,id:i,number:i,html_url:url,body:'<!-- curator-candidate:'+candidate(i)+' -->'},
    comment:{...stamp,id:i,html_url:url+'#issuecomment-'+i,body:`<!-- manual-scientific-enrichment:test:${candidate(i)} -->
### Top-level scientific fields
- summary: Synthetic annotation ${i}.
### Clinical-contribution framework
- primary: diagnosis
- secondary: therapy, aetiology
- alternative: screening
#### Study S1
- population: Fictional firms.`},
  };
}

async function fixture(t,n=2) {
  const x = isolatedStore('x'.repeat(48),'f'.repeat(40));
  t.after(()=>x.db.close());
  await x.core.requireReady();
  x.env = await x.core.environment();
  const records = Array.from({length:n},(_,i)=>({id:candidate(i+1),title:'Fixture '+i,doi:'',sourceLinks:[]}));
  await syncTargets(x.env,{schemaVersion:1,records},now);
  x.notes = [];
  for(let i=1;i<=n;i++) {
    const data = observation(i,x.env.CURATOR_LOGIN);
    const {annotation_id} = await ingestAnnotation(x.env,data,now);
    x.notes.push({data,annotation_id});
  }
  return x;
}

test('replay, whole-store audit and public readback seek from the existing section and comment keys',async t=>{
  const x = await fixture(t,24);
  // A temporary automatic index must not hide a regression.
  x.db.exec('PRAGMA automatic_index=OFF');
  const plans = new Map(), run = x.storage.sql.exec;
  x.storage.sql.exec = (sql,...values)=>{
    if(!plans.has(sql) && /enrichment_annotation_(?:classes c|heads h)\b/.test(sql))
      plans.set(sql,x.db.prepare('EXPLAIN QUERY PLAN '+sql).all(...values).map(row=>row.detail).join('; '));
    return run(sql,...values);
  };
  const {data} = x.notes[0];
  assert.equal((await ingestAnnotation(x.env,data,now+1)).replayed,true);
  assert.equal((await auditAnnotations(x.env)).annotations,24);
  const out = await readPublicAnnotations(x.env,candidate(1));
  assert.deepEqual(out.annotations[0].classes.map(({role,category})=>[role,category]),[
    ['primary','diagnosis'],['secondary','aetiology'],['secondary','therapy'],['alternative','screening'],
  ]);
  const classes = [...plans].find(([sql])=>sql.includes('enrichment_annotation_classes c'))?.[1];
  const heads = [...plans].find(([sql])=>sql.includes('enrichment_annotation_heads h') && sql.includes('authorised_display'))?.[1];
  assert.match(classes,/SEARCH s .*\(annotation_id=\?\)/);
  assert.match(classes,/SEARCH f .*\(section_id=\?\)/);
  assert.match(classes,/SEARCH c .*\(field_id=\?\)/);
  assert.match(heads,/SEARCH a .*\(target_id=\?\)/);
  assert.match(heads,/SEARCH h .*\(external_id=\?\)/);
  for(const plan of [classes,heads])assert.doesNotMatch(plan,/\bSCAN\b|AUTOMATIC/);
});

test('indexed history serves only the current revision, including when a later edit loses authority',async t=>{
  const x = await fixture(t);
  const edited = structuredClone(x.notes[0].data);
  edited.comment.updated_at='2026-09-02T00:00:00Z';
  edited.comment.body=edited.comment.body.replace('primary: diagnosis','primary: prognosis');
  await ingestAnnotation(x.env,edited,now+1);
  const view = await readPublicAnnotations(x.env,candidate(1));
  assert.equal(view.annotations.length,1);
  assert.equal(view.annotations[0].classes[0].category,'prognosis');
  edited.comment.updated_at='2026-09-03T00:00:00Z';
  edited.comment.actor='untrusted-fixture';
  await ingestAnnotation(x.env,edited,now+2);
  assert.deepEqual((await readPublicAnnotations(x.env,candidate(1))).annotations,[]);
  assert.equal((await readPublicAnnotations(x.env,candidate(2))).annotations.length,1);
});

test('a class with a different annotation owner fails even if the category and position still match',async t=>{
  const x = await fixture(t);
  const [first,second] = x.notes;
  x.db.exec('DROP TRIGGER enrichment_annotation_classes_no_update');
  x.db.prepare("UPDATE enrichment_annotation_classes SET annotation_id=? WHERE annotation_id=? AND role='primary'")
    .run(second.annotation_id,first.annotation_id);
  await assert.rejects(readAnnotationGraph(x.env.REVIEW_DB,first.annotation_id),/annotation_archive_invalid/);
  await assert.rejects(readPublicAnnotations(x.env,candidate(1)),/annotation_archive_invalid/);
  await assert.rejects(auditAnnotations(x.env),/annotation_archive_invalid/);
});

test('a missing or cross-comment head cannot appear as an empty public result',async t=>{
  const x = await fixture(t);
  x.db.prepare("UPDATE enrichment_annotation_heads SET annotation_id=?,record_version=record_version+1 WHERE external_id='1'")
    .run(x.notes[1].annotation_id);
  await assert.rejects(readPublicAnnotations(x.env,candidate(1)),/annotation_archive_invalid/);
  await assert.rejects(auditAnnotations(x.env),/annotation_archive_invalid/);
  x.db.prepare("UPDATE enrichment_annotation_heads SET annotation_id=?,record_version=record_version+1 WHERE external_id='1'")
    .run(x.notes[0].annotation_id);
  assert.equal((await auditAnnotations(x.env)).integrity_verified,true);
  x.db.exec("DROP TRIGGER enrichment_annotation_heads_no_delete; DELETE FROM enrichment_annotation_heads WHERE external_id='2'");
  await assert.rejects(readPublicAnnotations(x.env,candidate(2)),/annotation_archive_invalid/);
  await assert.rejects(auditAnnotations(x.env),/annotation_archive_invalid/);
});

test('one bounded census catches an extra head outside all candidate lookups',async t=>{
  const x = await fixture(t);
  x.db.prepare("INSERT INTO enrichment_annotation_heads VALUES ('999',?,'current',1,?)")
    .run(x.notes[0].annotation_id,new Date(now).toISOString());
  await assert.rejects(auditAnnotations(x.env),/annotation_archive_invalid/);
});
