"""Portable bibliographies from a filtered, provisional register."""
import csv
from io import StringIO
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SETUP = r"""
import assert from 'node:assert/strict';
await import('./site/reading-export.js');
const {serialise} = globalThis.CILEExport;
const first = Object.freeze({
  id:'CAND-a', title:'Test "A"; revisione', authors:'Ada Rossi; Nicola Verdi', year:2024,
  venue:'Quaderni', doi:'10.1111/example', sourceLinks:['https://example.org/a','https://example.org/b'],
  metadataStatus:'metadata_partial', accessStatus:'unknown', reviewStatus:'pending', registeredAt:'2026-09-10',
  abstract:'PRIVATE', reviewer:'PRIVATE', notes:'PRIVATE', analysis:'PRIVATE', evidence:'PRIVATE'
});
const second = {...first,id:'CAND-b',title:'Second',authors:'',year:null,venue:'',sourceLinks:[]};
"""


def run_node(source):
    return subprocess.run(['node', '--input-type=module', '-e', SETUP+source], cwd=ROOT,
                          check=True, stdout=subprocess.PIPE, encoding='utf-8').stdout


class ReadingExportTests(unittest.TestCase):
    def test_ris_keeps_same_doi_distinct_and_omits_missing_fields(self):
        run_node(r"""
const ris=serialise([second,first],'ris');
assert.equal((ris.match(/^TY  - GEN\r?$/gm)||[]).length,2);
assert.equal((ris.match(/^DO  - 10.1111\/example/gm)||[]).length,2);
assert.ok(ris.indexOf('AN  - CAND-b')<ris.indexOf('AN  - CAND-a'));
assert.ok(ris.includes('AU  - Ada Rossi\r\nAU  - Nicola Verdi\r\nPY  - 2024\r\nT2  - Quaderni'));
assert.ok(ris.includes('UR  - https://example.org/a\r\nUR  - https://example.org/b'));
assert.ok(!/^(AU|PY|T2|UR)  -/m.test(ris.split('ER  -')[0]));
for(const field of ['metadata_partial','unknown','pending','Registro provvisorio'])
  assert.equal(ris.split(field).length-1,2);
assert.ok(!ris.includes('PRIVATE'));
assert.ok(!serialise([second],'ris').includes('CAND-a'));
""")

    def test_csv_quotes_cells_and_guards_formulas_without_exposing_other_fields(self):
        text = run_node(r"""
process.stdout.write(serialise([first,{...second,title:'\t=SUM(1,2)',authors:'@author',doi:'-12'}],'csv'));
""")
        self.assertTrue(text.startswith('\ufeff'))
        self.assertNotIn('PRIVATE', text)
        header, a, b = list(csv.reader(StringIO(text[1:]), delimiter=';'))
        self.assertEqual(len(header), len(a))
        self.assertEqual(len(a), len(b))
        self.assertEqual(a[:4], ['CAND-a', 'Test "A"; revisione', 'Ada Rossi; Nicola Verdi', '2024'])
        self.assertEqual(a[7:10], ['metadata_partial', 'unknown', 'pending'])
        self.assertEqual(b[1:6], ["'=SUM(1,2)", "'@author", '', '', "'-12"])

    def test_rejects_bad_selections_and_isolates_ris_fields(self):
        run_node(r"""
for(const fmt of ['ris','csv']) {
  for(const rows of [[],[first,first],[{...second,reviewStatus:''}],[{...second,id:'not-a-record'}]])
    assert.throws(()=>serialise(rows,fmt));
  for(const url of ['javascript:x','https://name:secret@example.org','https://example.org/\nL1  - file:///path'])
    assert.throws(()=>serialise([{...second,sourceLinks:[url]}],fmt));
}
const ris=serialise([{...second,title:'Title\r\nER  -\nTY  - JOUR\u2028L1  - file:///path'}],'ris');
assert.equal((ris.match(/^TY  -/gm)||[]).length,1);
assert.equal((ris.match(/^ER  -/gm)||[]).length,1);
assert.ok(!/^L1  -/m.test(ris));
assert.throws(()=>serialise([first],'pdf'));
""")
