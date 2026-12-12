from __future__ import annotations

from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"


class BibliometricArchiveUiTests(unittest.TestCase):
    def test_bibliometrics_default_to_reviewed_corpus_with_explicit_pending_toggle(self) -> None:
        source = (SITE / "stats.html").read_text(encoding="utf-8")
        self.assertIn('id="include-pending-toggle" type="checkbox"', source)
        self.assertNotIn('id="include-pending-toggle" type="checkbox" checked', source)
        self.assertIn('id="bibliometric-content"', source)
        self.assertIn('id="journal-evolution"', source)
        self.assertIn('id="author-evolution"', source)
        self.assertIn('src="./bibliometrics.js?v=reading-20261212"', source)
        self.assertIn('Includi record in attesa di valutazione scientifica', source)

    def test_pending_bibliometrics_do_not_include_terminal_review_states(self) -> None:
        source = (SITE / "bibliometrics.js").read_text(encoding="utf-8")
        self.assertIn('new Set(["pending", "needs_full_text"])', source)
        self.assertIn('state.includePending ? state.archive.concat(pending()) : state.archive', source)
        self.assertIn('record.year === null || record.year === undefined || record.year === ""', source)
        self.assertIn('year > 0 ? year : null', source)

    def test_statistics_read_only_requested_public_data(self) -> None:
        html = (SITE / "stats.html").read_text(encoding="utf-8")
        self.assertNotIn('<script src="./enrichment-statistics.js', html)
        self.assertIn('data-src="./enrichment-statistics.js?v=review-20261212"', html)
        script = r"""
import assert from 'node:assert/strict';
import {createDocument,Element} from './curator-app/test/frontend-dom-fixture.js';
import {indexRow,indexPage} from './curator-app/test/index-fixture.js';
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.dispatchEvent = events.dispatchEvent.bind(events);
globalThis.document = createDocument();
const make = document.createElement;
document.createElement = tag => Object.assign(make(tag),{style:{},dataset:{}});
document.head = document.createElement('head');
Object.defineProperty(Element.prototype,'firstChild',{get(){return this.children[0]}});
Element.prototype.closest = function(){return this};
const get = id => document.getElementById(id);
for (const id of ['include-pending-toggle','bibliometric-scope-note','bibliometric-total',
  'bibliometric-authors','bibliometric-venues','bibliometric-years','publications-by-year-body',
  'top-journals-body','journal-evolution','top-authors-body','author-evolution','author-evolution-title',
  'bibliometric-quality-note','bibliometric-empty','bibliometric-content','bibliometric-error']) {
  document.createElement('div').id = id;
}
const items = Array.from({length:15},(_,i) => ({
  id:'CAND-TEST-'+i,title:'Fixture '+i,year:2025,sourceLinks:[],reviewStatus:'pending'
}));
const available = {availability:'available',revision:'a'.repeat(64),research:{
  assessment_state:'unreviewed_proposal',source_coverage:'full_text',generation_kind:'automated',
  framework:{status:'proposed',primary:'diagnosis',secondary:[]},spans:[{id:'one'}],
  studies:[{geography:{value:'Italy',status:'reported',origin:'source',evidence_span_ids:['one']}}]
}};
const rows = items.map((record,i)=>indexRow(record,i===14 ? undefined : i===13 ?
  {availability:'withheld',research:null} : available));
const ok = data => ({ok:true,json:async()=>data});
const loaded = [];
let indexes = 0,revision = 'c'.repeat(64);
globalThis.fetch = async (url,options) => {
  if (url==='./data/archive.json') return ok({records:[]});
  if (url==='./data/paper-register.json') return ok({schemaVersion:1,records:items});
  assert.equal(options.credentials,'omit');
  assert.equal(options.cache,'no-store');
  const query = new URL(url).searchParams;
  if (query.get('view')==='index') {indexes++;return ok(indexPage(rows,{revision}))}
  const id = query.get('id');loaded.push(id);
  return ok({schema_version:1,projection_version:'CILE-PUBLIC-RESEARCH-1',
    candidate:items.find(r=>r.id===id),...available});
};
await import('./site/paper-register.js');
await import('./site/bibliometrics.js');
await import('./site/geography-statistics.js?v=reading-20261212');
await import('./site/categorisation-statistics.js?v=reading-20261212');
const toggle = get('include-pending-toggle');
const geo = get('study-geography').querySelector('button');
const categories = get('categorisation-statistics').querySelector('button');
assert.equal(get('bibliometric-total').textContent,'0');
assert.equal(categories.disabled,true);
toggle.checked = true;toggle.fire('change');
assert.equal(get('bibliometric-total').textContent,'15');
assert.equal(indexes,0);assert.deepEqual(loaded,[]);
assert.equal(get('journal-evolution').children.length,0);
assert.equal(get('categorisation-content').hidden,true);
categories.fire('click');
await geo.listeners.click[0]();
assert.equal(indexes,1);
assert.equal(get('categorisation-classified').textContent,'13');
assert.equal(get('categorisation-coverage').textContent,'—');
assert.match(get('study-geography-status').textContent,/Dati parziali/);
assert.equal(loaded.length,12);
await geo.listeners.click[0]();
assert.equal(indexes,1);
assert.deepEqual(loaded,items.slice(0,13).map(r=>r.id));
assert.match(get('study-geography-status').textContent,/^13 paper/);
toggle.checked = false;toggle.fire('change');
toggle.checked = true;toggle.fire('change');
assert.equal(indexes,1);assert.equal(loaded.length,13);
revision = 'd'.repeat(64);
rows.splice(0,rows.length,...items.map(r=>indexRow(r,{availability:'withheld',research:null})));
await geo.listeners.click[0]();
assert.equal(indexes,2);assert.equal(loaded.length,13);
assert.equal(get('study-geography-chart').children.length,0);
assert.match(get('study-geography-status').textContent,/Nessuna analisi geografica consultabile/);
"""
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, check=True)

    def test_archive_register_exposes_structured_filters(self) -> None:
        source = (SITE / "index.html").read_text(encoding="utf-8")
        for element_id in (
            "register-year-filter",
            "register-author-filter",
            "register-venue-filter",
            "register-review-filter",
            "register-access-filter",
            "register-sort-order",
            "author-filter",
            "venue-filter",
        ):
            with self.subTest(element_id=element_id):
                self.assertIn(f'id="{element_id}"', source)

    def test_bibliometric_skin_remains_flat(self) -> None:
        source = (SITE / "bibliometrics.css").read_text(encoding="utf-8")
        self.assertNotIn("linear-gradient", source)
        self.assertNotIn("radial-gradient", source)
        self.assertNotIn("border-radius", source)
        self.assertNotIn("box-shadow", source)
        self.assertIn("bibliometric-matrix", source)


if __name__ == "__main__":
    unittest.main()
