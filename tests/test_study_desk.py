"""Private, portable PDF positions and read-only comparison links."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SETUP = """
import assert from 'node:assert/strict';
import {notebook, limits} from './site/study-marks.mjs';
const a='CAND-test-1',b='CAND-test-2', digest='a'.repeat(64), other='b'.repeat(64);
const signal=new AbortController().signal;
const reader={total:3,passage:async({start,end})=>'selected text'.slice(start,end)};
const span={page:2,start:0,end:8,text:'selected'};
const book=notebook(a,digest,reader);
"""


def run_node(source):
    subprocess.run(['node', '--input-type=module', '-e', SETUP+source], cwd=ROOT, check=True)


class StudyDeskTests(unittest.TestCase):
    def test_positions_exclude_excerpt_and_bind_to_both_record_and_pdf(self):
        run_node("""
const id=book.add(span,'method');
book.edit(id,'taxonomy','screening','My note');
const data=book.dump();
assert.ok(!data.includes('selected'));
assert.deepEqual(JSON.parse(data).positions,[
  {page:2,start:0,end:8,kind:'taxonomy',category:'screening',note:'My note'}
]);
for(const otherBook of [notebook(b,digest,reader),notebook(a,other,reader)]){
  assert.equal(otherBook.list().length,0);
  await assert.rejects(otherBook.restore(data,signal),/wrong_pdf/);
}
book.remove(id);
assert.equal(book.list().length,0);
assert.equal(await book.restore(data,signal),1);
assert.equal(book.get(id).text,'selected');
book.edit(id,'finding','','Newer');
assert.equal(await book.restore(data,signal),0);
assert.equal(notebook(a,digest,reader).get(id).note,'Newer');
""")

    def test_import_is_atomic_on_bad_or_duplicate_position_or_abort(self):
        run_node("""
const id=book.add(span,'method');
const saved=JSON.parse(book.dump());
book.remove(id);
const row=saved.positions[0];
for(const patch of [{page:2},{end:200},{page:4},{category:'diagnosis'},
                    {kind:'taxonomy'}, {kind:'taxonomy',category:'unknown'},
                    {note:'a'.repeat(limits.note+1)},{text:'injected'}]){
  const positions=[row,{...row,page:3,...patch}];
  await assert.rejects(book.restore(JSON.stringify({...saved,positions}),signal));
  assert.equal(book.list().length,0);
}
const controller=new AbortController();
const otherBook=notebook(a,digest,{total:3,passage:r=>{
  controller.abort();
  return reader.passage(r);
}});
await assert.rejects(otherBook.restore(JSON.stringify(saved),controller.signal),{name:'AbortError'});
assert.equal(otherBook.list().length,0);
assert.throws(()=>book.add(span,'taxonomy',''));
assert.throws(()=>book.add(span,'finding','diagnosis'));
""")

    def test_only_two_distinct_public_ids_round_trip(self):
        run_node("""
await import('./site/workspace.js');
await import('./site/study-pair.js');
const records=[{id:a},{id:b}],pair=a+','+b;
const {resolve,publicURL}=globalThis.CILEPair;
for(const value of [null, a, a+','+a, pair+',CAND-third', a+',CAND-missing',pair+'?x=1'])
  assert.equal(resolve(value,records),null);
const url=publicURL('https://example.test/books/index.html?q=test&token=secret#frag',records);
assert.equal(url,'https://example.test/books/?compare='+encodeURIComponent(pair));
const {readView}=globalThis.CILEWorkspace;
assert.deepEqual(resolve(readView(url).compare,records),records);
assert.equal(readView(url+'&compare='+pair).compare,undefined);
""")
