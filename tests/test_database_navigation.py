"""Public database transitions. All requests use synthetic local fixtures."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SETUP = """
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocument} from './curator-app/test/frontend-dom-fixture.js';
import {indexRow,indexPage} from './curator-app/test/index-fixture.js';
globalThis.document = createDocument();
const make = document.createElement;
document.createElement = tag => Object.assign(make(tag), {dataset:{}, classList:{add(){}}});
for (const [,tag,id] of readFileSync('site/database.html','utf8').matchAll(/<(\\w+)[^>]*? id="(database-[^"]+)"/g)) {
  document.createElement(tag).id = id;
}
const el = id => document.getElementById('database-'+id);
const click = id => el(id).fire('click');
const select = tableId => el('table-list').children.find(b => b.dataset.tableId===tableId).fire('click');
const row = i => el('body').children[i].fire('click');
const wait = () => new Promise(resolve => setImmediate(resolve));
const records = ['A','B'].map(v => ({id:'CAND-'+v,title:'Paper '+v,sourceLinks:[]}));
const pending = [];
// Complete stale requests even when their network signal was cancelled.
globalThis.fetch = (url,options) => new Promise(resolve=>{
  assert.equal(options.credentials,'omit');
  pending.push({url,signal:options.signal,finish:(payload,ok=true)=>resolve({ok,status:ok?200:503,json:async()=>payload})});
});
const projection = candidate => ({
  schema_version:1,projection_version:'CILE-PUBLIC-RESEARCH-1',candidate,
  availability:'not_assessed',research:null,
});
await import('./site/paper-sheet-research.js?v=review-20261212');
await import('./site/database.js');
assert.ok(el('download-csv').disabled);
pending.shift().finish({records});
await wait();
assert.equal(el('body').children.length,2);
assert.equal(el('download-json').disabled,false);
"""


def run_node(source):
    subprocess.run(['node', '--input-type=module', '-e', SETUP+source], cwd=ROOT, check=True)


class DatabaseNavigationTests(unittest.TestCase):
    def test_selected_paper_survives_late_response_and_rejects_mismatches(self):
        run_node("""
row(0);
assert.equal(el('open-register').href,'./index.html?paper=CAND-A');
click('load-research');
await wait();
const first = pending.shift();
row(1);
assert.ok(first.signal.aborted);
assert.equal(el('load-research').disabled,false);
assert.equal(el('open-register').href,'./index.html?paper=CAND-B');
click('load-research');
await wait();
first.finish(projection(records[0]));
await wait();
assert.equal(el('research-json').textContent,'—');
assert.ok(el('load-research').disabled);
pending.shift().finish(projection(records[0]));
await wait();
assert.equal(el('research-json').textContent,'—');
assert.match(el('research-status').textContent,/Impossibile verificare/);
click('load-research');
await wait();
pending.shift().finish(projection(records[1]));
await wait();
assert.equal(JSON.parse(el('research-json').textContent).candidate.id,'CAND-B');
el('search').value='Paper A';
el('search').fire('input');
assert.equal(el('open-register').href,'./index.html#register');
assert.equal(el('research-json').textContent,'—');
assert.ok(el('open-console').hidden);
""")

    def test_switching_tables_clears_rows_links_and_exports_even_on_failure(self):
        run_node("""
row(1);
select('reading_support');
assert.equal(el('open-register').href,'./index.html#register');
assert.equal(el('body').children.length,0);
assert.ok(el('download-csv').disabled);
assert.ok(el('download-json').disabled);
const old = pending.shift();
select('candidate_records');
await wait();
assert.ok(old.signal.aborted);
row(0);
old.finish(null,false);
await wait();
assert.equal(el('body').children.length,2);
assert.equal(el('open-register').href,'./index.html?paper=CAND-A');
select('reading_support');
pending.shift().finish(null,false);
await wait();
el('controls').fire('reset');
await new Promise(r=>setTimeout(r,5));
assert.equal(el('row-count').textContent,'—');
assert.equal(el('body').children.length,0);
assert.ok(el('download-json').disabled);
assert.ok(el('download-csv').disabled);
assert.match(el('status').textContent,/Dati non disponibili/);
select('reading_support');
pending.shift().finish({records:[{id:'CAND-A',bibliography:{title:'Paper A'}}]});
await wait();
row(0);
assert.equal(el('open-register').href,'./index.html?paper=CAND-A');
assert.equal(el('download-csv').disabled,false);
""")

    def test_index_pagination_cannot_leave_partial_results_or_continue_after_switch(self):
        run_node("""
const rows = records.map(r=>indexRow(r));
select('research_index');
pending.shift().finish(indexPage([rows[0]],{total:2}));
await wait();
assert.ok(el('download-json').disabled);
assert.equal(el('body').children.length,0);
select('research_index');
const cancelled = pending.shift();
select('candidate_records');
cancelled.finish(indexPage([rows[0]],{total:2,next:1}));
await wait();
assert.equal(pending.length,0);
select('research_index');
pending.shift().finish(indexPage([rows[0]],{total:2,next:1}));
await wait();
assert.equal(el('body').children.length,0);
const second = pending.shift();
assert.match(second.url,/cursor=1&revision=/);
second.finish(indexPage([rows[1]],{total:2}));
await wait();
row(1);
assert.equal(el('open-register').href,'./index.html?paper=CAND-B');
assert.equal(el('download-json').disabled,false);
""")


if __name__ == '__main__':
    unittest.main()
