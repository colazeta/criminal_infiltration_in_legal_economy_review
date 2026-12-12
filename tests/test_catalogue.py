"""Public catalogue counts and local bookmarks are independent of scientific data."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
PRELUDE = """
import assert from 'node:assert/strict';
await import('./site/workspace.js');
await import('./site/navigation.js');
await import('./site/catalogue.js');
const {parse, list} = globalThis.CILEReadingList;
const {years, classes} = globalThis.CILECatalogue;
const {readView,viewURL,paperURL} = globalThis.CILEWorkspace;
"""


def check(source):
    subprocess.run(['node','--input-type=module','-e', PRELUDE+source], cwd=ROOT, check=True)


class CatalogueTests(unittest.TestCase):
    def test_bookmarks_contain_only_distinct_public_ids_and_no_implicit_writes(self):
        check("""
let value=null, writes=0;
const storage=()=>({
  getItem:()=>value,setItem:(key,v)=>{value=v;writes+=1;},removeItem:()=>{value=null;writes+=1;}
});
const a=list(storage),b=list(storage);
assert.equal(writes,0);
assert.throws(()=>a.toggle('CAND-x?paper=1'));
assert.equal(a.toggle('CAND-first'),true);
assert.equal(b.toggle('CAND-second'),true);
assert.deepEqual(JSON.parse(value),['CAND-first','CAND-second']);
assert.equal(a.toggle('CAND-second'),false);
assert.deepEqual(JSON.parse(value),['CAND-first']);
b.update(value);
assert.equal(b.has('CAND-second'),false);
assert.equal(b.toggle('CAND-first'),false);
assert.equal(value,null);
assert.deepEqual([...parse('["CAND-a","CAND-a","other","<b>",7]')],['CAND-a']);
assert.equal(parse('not JSON').size,0);
""")

    def test_storage_denied_or_quota_full_falls_back_to_memory(self):
        check("""
for(const storage of [()=>{throw Error('denied');},()=>({
  getItem:()=>null,setItem:()=>{throw Error('quota');}
})]){
  const saved=list(storage);
  saved.toggle('CAND-a');
  assert.equal(saved.transient,true);
  saved.update('[]');
  assert.equal(saved.has('CAND-a'),true);
  assert.equal(saved.toggle('CAND-a'),false);
}
""")

    def test_year_chart_uses_fixed_domain_and_variable_counts(self):
        check("""
const records=[{year:null},{year:2000},{year:2024},{year:2026},{year:2026}];
const chart=years(records,records.slice(2));
assert.equal(chart.length,12);
assert.deepEqual(chart.slice(-3),[{year:2024,count:1},{year:2025,count:0},{year:2026,count:2}]);
assert.equal(years(records,[]).length,chart.length);
assert.deepEqual(years([{year:null}],[]),[]);
assert.equal(classes(records,{ready:()=>false}),null);
const categories=classes(records,{ready:()=>true,matches:(r,k)=>r.year===2024&&['screening','therapy'].includes(k)});
assert.equal(categories.length,6);
assert.deepEqual(categories.map(c=>c.count),[0,0,1,1,0,0]);
""")

    def test_shared_paper_link_drops_saved_state_and_search(self):
        check("""
const base='https://example.test/library/?q=abc&saved=1';
assert.equal(readView(base).saved,'1');
assert.equal(viewURL(base,readView(base)).href,base);
assert.equal(readView(base+'&saved=1').saved,undefined);
assert.equal(readView('https://example.test/library/?saved=CAND-a').saved,undefined);
assert.equal(paperURL(base,'CAND-a'),'https://example.test/library/?paper=CAND-a');
""")
