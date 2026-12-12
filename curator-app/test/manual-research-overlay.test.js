/* Synthetic, non-decisional fixtures, including an actual Worker projection. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {canonicalJson, sha256} from '../src/review-v2.js';
import {parseAnnotation} from '../src/annotation-archive.js';
import {displayAnnotation, servePublicAnnotations} from '../src/public-annotations.js';

const source = fs.readFileSync(new URL('../../site/paper-sheet-manual.js', import.meta.url), 'utf8');
const id = 'CAND-ANNOTATION-TEST';
const endpoint = 'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-annotations?id=' + id;
const link = 'https://example.org/study';
const date = '2026-09-10T12:00:00Z';
const makeNote = summary => displayAnnotation(parseAnnotation(`### Top-level scientific fields
- summary: ${summary}
### Study S1
- population: Sample one
### Study S2
- population: Sample two
### Analysis A7
- method: Case study
### Clinical-contribution framework
- primary: diagnosis
- secondary: aetiology
- alternative: screening
- rationale: A mention of therapy does not propose a new class.
### Analyst-only working notes
Not for release
### Sources consulted
${link}
`), date, [], new Set([link]));

async function envelope(annotations = [makeNote('Evidenza e incertezza')], overrides = {}) {
  const data = {candidate_id:id, conflicts:0, schema_version:1, annotations,
    projection_version:'CILE-PUBLIC-ANNOTATIONS-1', ...overrides};
  return {...data, revision:await sha256(canonicalJson(data))};
}
class Element {
  constructor(tag) { this.tag = tag; this.own = ''; this.children = []; this.attributes = {}; }
  set textContent(value) { this.own = value; this.children = []; }
  get textContent() { return [this.own, ...this.children.map(child => child.textContent)].join(' '); }
  setAttribute(key, value) { this.attributes[key] = value; }
  getAttribute(key) { return this.attributes[key] ?? null; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.own = ''; this.children = children; }
  all(tag) { return [this, ...this.children.flatMap(child => child.all(tag))].filter(node => node.tag === tag); }
}
function setup(reply) {
  const panel = new Element('section');
  panel.setAttribute('data-annotation-panel', id);
  const calls = [];
  const context = vm.createContext({document:{createElement:tag => new Element(tag)},
    fetch:(url, options) => { calls.push({url, options}); return reply(url); },
    URL, crypto, TextEncoder, AbortController, setTimeout, clearTimeout});
  vm.runInContext(source, context);
  return {panel, calls, load:(current) => context.CILEManualResearch.load(panel, {id}, current)};
}
test('the client reads only the current authorised endpoint and preserves declared groups and class roles', async () => {
  const payload = await envelope();
  const view = setup(url => servePublicAnnotations(new Request(url), {
    fetch:async () => Response.json(payload),
  }));
  await view.load();
  assert.equal(view.calls.length, 1);
  assert.equal(view.calls[0].url, endpoint);
  assert.equal(view.calls[0].options.credentials, 'omit');
  assert.equal(view.calls[0].options.cache, 'no-store');
  assert.equal(view.calls[0].options.redirect, 'error');
  const text = view.panel.textContent;
  assert.match(text, /senza validazione scientifica/);
  assert.match(text, /Studio S1.*Sample one.*Studio S2.*Sample two.*Analisi A7.*Case study/);
  assert.match(text, /Proposta principale · Diagnosi.*Proposta secondaria · Eziologia.*Alternativa · Screening/);
  assert.doesNotMatch(text, /Terapia|Not for release/);
  assert.deepEqual(view.panel.all('a').map(a => a.href), [link]);
  assert.doesNotMatch(source, /api\.github\.com|search\/issues|comments_url|innerHTML|CILEPaperResearch|sessionStorage|localStorage/);
});
test('coexisting notes stay separate and conflicts never select a winner', async () => {
  const payload = await envelope([makeNote('Prima osservazione'), makeNote('Seconda osservazione')], {conflicts:1});
  const view = setup(() => Response.json(payload));
  await view.load();
  assert.match(view.panel.textContent, /in conflitto/);
  const notes = view.panel.children.filter(item => item.tag === 'details');
  assert.equal(notes.length, 2);
  assert.match(notes[0].textContent, /Nota 1 di 2.*Prima osservazione/);
  assert.doesNotMatch(notes[0].textContent, /Seconda osservazione/);
  assert.match(notes[1].textContent, /Nota 2 di 2.*Seconda osservazione/);
});
test('a withdrawn note disappears on reopen, with no negative scientific inference', async () => {
  const queue = [await envelope(), await envelope([]), await envelope([], {conflicts:2})];
  const view = setup(() => Response.json(queue.shift()));
  await view.load();
  assert.match(view.panel.textContent, /Evidenza e incertezza/);
  await view.load();
  assert.match(view.panel.textContent, /Nessuna nota di lettura pubblica/);
  assert.doesNotMatch(view.panel.textContent, /Evidenza e incertezza|ritirat|esclus/);
  await view.load();
  assert.match(view.panel.textContent, /2 note sono sospese/);
  assert.doesNotMatch(view.panel.textContent, /Nessuna nota/);
  assert.equal(view.calls.length, 3);
});
test('identity, schema, revision, unsafe fields and failed reads all fail closed without an upstream fallback', async () => {
  const bad = async mutate => {
    const note = makeNote('Testo da trattenere');
    mutate(note);
    return envelope([note]);
  };
  const broken = [
    () => { throw Error('private upstream text'); }, () => new Response('private upstream text', {status:503}),
    ...[
      await envelope(undefined, {candidate_id:'CAND-OTHER'}), await envelope(undefined, {schema_version:2}),
      await envelope(undefined, {conflicts:-1}), await envelope(undefined, {actor:'private attribution'}),
      {...await envelope(), revision:'0'.repeat(64)},
      await bad(note => { note.assessment_state='accepted'; }),
      await bad(note => { note.sections[0].fields[0].field_name='analyst_limitations'; }),
      await bad(note => { note.sections.at(-1).fields[0].value='https://example.org/study?token=redacted'; }),
      await bad(note => { note.classes[0].role='accepted'; }),
      await bad(note => { note.sections[1].group_label=''; }),
      await bad(note => { note.sections[1].scope='overview'; }),
      await bad(note => { note.source_url='https://example.org/private'; }),
    ].map(payload => () => Response.json(payload)),
  ];
  for (const reply of broken) {
    const view = setup(reply);
    await view.load();
    assert.match(view.panel.textContent, /Non è stato possibile verificare/);
    assert.doesNotMatch(view.panel.textContent, /Evidenza e incertezza|Testo da trattenere|private|Nessuna nota/);
    assert.equal(view.calls.length, 1);
    assert.equal(view.panel.getAttribute('aria-busy'), 'false');
  }
});
test('a late response cannot overwrite the next sheet', async () => {
  const payload = await envelope();
  const view = setup(() => Response.json(payload));
  let current = true;
  const loading = view.load(() => current);
  current = false;
  view.panel.textContent = 'Other sheet';
  await loading;
  assert.equal(view.panel.textContent, 'Other sheet');
});
