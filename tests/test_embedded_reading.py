"""Reader behaviour at the existing, public, read-only projection boundary."""
import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.curation.build_paper_register import render_page

ROOT = Path(__file__).resolve().parents[1]


class EmbeddedReadingTests(unittest.TestCase):
    def test_local_renderer_is_pinned_and_only_imported_after_a_request(self):
        for name, expected in {
            'pdf.min.mjs': '522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42',
            'pdf.worker.min.mjs': 'b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31',
            'LICENSE': '0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594',
        }.items():
            data = (ROOT / 'site/vendor/pdfjs' / name).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), expected)
        index = (ROOT / 'site/index.html').read_text()
        self.assertIn('src="./paper-reader.js?v=2"', index)
        self.assertNotRegex(index, r'pdf-pages|vendor/pdfjs|<iframe')
        code = (ROOT / 'site/paper-reader.js').read_text()
        self.assertIn("import('./pdf-pages.mjs?v=2')", code)
        self.assertIn("credentials:'omit'", code)
        self.assertIn("redirect:'error'", code)
        self.assertNotRegex(code, r'localStorage|sessionStorage|innerHTML|postMessage|XMLHttpRequest|sendBeacon')

    def test_release_keeps_noscript_bibliography_out_of_the_live_table(self):
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / 'index.html'
            page.write_text((ROOT / 'site/index.html').read_text())
            record = dict(title='A <study>', authors='A', year=2020, venue='V',
                          reviewStatus='pending', accessStatus='unknown', sourceLinks=[])
            render_page(page, {'records': [record]})
            before = page.read_bytes()
            render_page(page, {'records': [record]})
            self.assertEqual(page.read_bytes(), before)
            html = page.read_text()
            self.assertIn('A &lt;study&gt;', html.split('<noscript>')[1].split('</noscript>')[0])
            self.assertIn('<tbody id="registered-papers"></tbody>', html)

    def test_access_identity_scope_and_document_integrity(self):
        js = r"""
const assert=require('node:assert/strict');
const {createHash,webcrypto}=require('node:crypto');
globalThis.crypto ||= webcrypto;
globalThis.document={querySelector:()=>null};
require('./site/paper-reader.js');
require('./site/paper-register.js');
const {source,retained,check}=globalThis.CILEReader;
const href='https://docs.iza.org/dp1234.pdf';
const bib={title:'Paper',authors:'A',venue:'IZA',year:2020,doi:'10.1/abc'};
const record={...bib,id:'CAND-TEST',metadataStatus:'metadata_verified',sourceLinks:[href]};
const support={id:record.id,bibliography:bib,
  access:{url:href,kind:'public_full_text',status:'open',source:'Governed PDF fetch'},
  retrieval:{status:'full_text',fullTextUrl:href,matchConfidence:'medium',resolvedDoi:bib.doi}};
assert.equal(source(record,support).mode,'pages');
assert.equal(source({...record,metadataStatus:'pending'},support),null);
assert.equal(source({...record,sourceLinks:[]},support),null);
assert.equal(source(record,null),null);
for (const patch of [{id:'CAND-OTHER'}, {bibliography:{...bib,year:2021}},
  {retrieval:{...support.retrieval,resolvedDoi:'10.1/xyz'}},
  {retrieval:{...support.retrieval,fullTextUrl:'https://example.org/a.pdf'}},
  ...['restricted','unknown'].map(status=>({access:{...support.access,status}})),
  {access:{...support.access,kind:'doi'}},{access:{...support.access,source:'unverified'}}])
  assert.equal(source(record,{...support,...patch}),null);
function resolve(url) {
  return source({...record,sourceLinks:[url]},{...support,access:{...support.access,url},
    retrieval:{...support.retrieval,fullTextUrl:url}});
}
assert.equal(resolve('https://repository.essex.ac.uk/123/1/Paper%20Title.pdf').mode,'native');
Object.defineProperty(globalThis,'navigator',{value:{pdfViewerEnabled:false},configurable:true});
assert.equal(resolve('https://repository.essex.ac.uk/123/1/Paper%20Title.pdf'),null);
assert.equal(resolve(href).mode,'pages');
for (const url of [href+'?secret=a',href+'#params',href+'.html','http://docs.iza.org/dp1234.pdf',
  'https://docs.iza.org.evil.net/dp1234.pdf','https://a@docs.iza.org/dp1234.pdf','javascript:alert(1)',
  'https://repository.essex.ac.uk/123/1/../../other.pdf'])assert.equal(resolve(url),null);
const A=globalThis.CILEPaperProcessing;
assert.equal(A.matches({pdf:source(record,support)},'pdf'),true);
assert.equal(A.matches({summary:true,coverage:'full_text'},'pdf'),false);
const bytes=Buffer.from('%PDF-1.6 test');
const meta={document_id:'a'.repeat(64),byte_length:bytes.length,pdf_sha256:createHash('sha256').update(bytes).digest('hex')};
const pdf=retained(record,meta);
assert.equal(retained(record,{...meta,document_id:'../'}),null);
assert.equal(retained(record,{...meta,byte_length:4194305}),null);
assert.ok(pdf.url.endsWith('id=CAND-TEST&document='+meta.document_id));
(async()=>{
  assert.equal(await check(bytes,pdf),bytes);
  await assert.rejects(check(bytes,{...pdf,bytes:19}));
  await assert.rejects(check(bytes,{...pdf,digest:'f'.repeat(64)}));
  await assert.rejects(check(Buffer.from('<html>'),{}));
  const index=A.createIndex([record],{read:async()=>support,selectSupport:x=>x});
  await index.loadSupport();
  assert.ok(A.matches(index.rows.get(record.id),'pdf'));
  support.access.status='restricted';
  await index.loadSupport();
  assert.equal(A.matches(index.rows.get(record.id),'pdf'),false);
})().catch(err=>{console.error(err);process.exitCode=1;});
"""
        result = subprocess.run(['node', '-e', js], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
