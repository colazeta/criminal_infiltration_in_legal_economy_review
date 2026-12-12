"""Public PDF reader range mapping, without network, PDF storage or a browser."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PdfTextTests(unittest.TestCase):
    def test_canonical_page_ranges_and_display_fragments(self):
        js = r"""
import assert from 'node:assert/strict';
import {pageText, selectionSpan, passageText, fragments} from './site/pdf-text.mjs';
const text = pageText([
  {str:'  Meto'}, {str:'do',hasEOL:true}, {str:'',hasEOL:true}, {str:'a 🧭 b '},
]);
assert.equal(text,'  Metodo\n\na 🧭 b ');
const mark = selectionSpan(text,0,text.length,3);
assert.deepEqual(mark,{page:3, start:2, end:16, text:'Metodo\n\na 🧭 b'});
assert.equal(passageText(text,mark.start,mark.end),mark.text);
assert.equal(passageText(text,12,14),'🧭');
const runs = [{node:'first',start:0,end:6},{node:'second',start:6,end:8},
              {node:'last',start:10,end:17}];
assert.deepEqual(fragments(runs,mark,text),[
  {node:'first',from:2,to:6}, {node:'second',from:0,to:2}, {node:'last',from:0,to:6},
]);
assert.deepEqual(fragments(runs,{start:6,end:8},text),[{node:'second',from:0,to:2}]);
assert.deepEqual(fragments(runs,{...mark,text:'a stale passage'},text),[]);
assert.deepEqual(fragments([{node:'paragraph',start:0,end:text.length}],mark,text),
                 [{node:'paragraph',from:2,to:16}]);
for(const [start,end] of [[-1,2],[5,4],[4,4],[2.5,4],[2,18],[NaN,3],[0,'8']]) {
  assert.equal(selectionSpan(text,start,end,1),null);
  assert.equal(passageText(text,start,end),null);
  assert.deepEqual(fragments(runs,{start,end},text),[]);
}
assert.equal(selectionSpan(text,8,10,1),null);
assert.equal(passageText(text,0,2),null);
assert.equal(pageText([]),'');
"""
        proc = subprocess.run(['node', '--input-type=module', '-e', js], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
