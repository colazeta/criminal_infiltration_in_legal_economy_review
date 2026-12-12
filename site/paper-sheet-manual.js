/* Read only the authorised, current projection. No client-side parsing of source
   comments, class inference, assignment of study relations or acceptance state. */
(() => {
  'use strict';
  const ENDPOINT = 'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-annotations';
  const CANDIDATE = /^CAND-[A-Za-z0-9-]{1,100}$/;
  const FIELDS = {
    overview: ['summary', 'contribution', 'research_question', 'infiltration_definition', 'infiltration_operationalisation', 'authors_limitations'],
    framework: ['status', 'primary', 'secondary', 'alternative', 'rationale', 'secondary_rationale', 'alternative_rationale'],
    studies: ['study_type', 'research_question', 'population', 'sampling', 'sample_size', 'observation_unit', 'analysis_unit', 'geography', 'period'],
    methods: ['design', 'method', 'comparison', 'identification', 'validation', 'robustness', 'findings'],
    datasets: ['annotation_text'], variables: ['annotation_text'], findings: ['annotation_text'], sources: ['source_url'],
  };
  const SECTION = {
    overview: 'Domanda e contributo', framework: 'Classificazione proposta', studies: 'Studio',
    methods: 'Analisi', datasets: 'Dati', variables: 'Variabili', findings: 'Risultati', sources: 'Fonti indicate',
  };
  const LABEL = {
    summary: 'Sintesi', contribution: 'Contributo principale', research_question: 'Domanda di ricerca',
    infiltration_definition: 'Definizione dell’infiltrazione', infiltration_operationalisation: 'Identificazione empirica',
    authors_limitations: 'Limiti dichiarati dagli autori', study_type: 'Tipo di studio', population: 'Popolazione',
    sampling: 'Campionamento', sample_size: 'Numerosità', observation_unit: 'Unità di osservazione',
    analysis_unit: 'Unità di analisi', geography: 'Territorio', period: 'Periodo', design: 'Disegno di ricerca',
    method: 'Metodo', comparison: 'Comparatore', identification: 'Strategia di identificazione',
    validation: 'Validazione del metodo', robustness: 'Robustezza', findings: 'Risultati',
    status: 'Stato della proposta', rationale: 'Motivazione', secondary_rationale: 'Motivazione della classe secondaria',
    alternative_rationale: 'Motivazione dell’alternativa', primary: 'Proposta principale',
    secondary: 'Proposta secondaria', alternative: 'Alternativa',
  };
  const CATEGORY = {
    aetiology: 'Eziologia', diagnosis: 'Diagnosi', screening: 'Screening',
    therapy: 'Terapia', prognosis: 'Prognosi', prevention: 'Prevenzione',
  };

  function check(condition) {
    if (!condition) throw Error('invalid_public_annotations');
  }
  function exact(value, keys) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  }
  function safeLink(text) {
    if (!/^https:\/\//i.test(text) || text.length > 2000 || /[\u0000-\u0020\u007f]/u.test(text)) return false;
    const url = new URL(text);
    return !url.username && !url.password && !url.port && !url.hash
      && !/(^|\.)(localhost|workers\.dev|r2\.dev|local|internal|github\.com|githubusercontent\.com|github\.io)$/i.test(url.hostname)
      && !/^\d+(\.\d+){3}$/.test(url.hostname) && !url.hostname.includes(':')
      && [...url.searchParams].every(([key, value]) =>
        ['abstract_id', 'article', 'context', 'sequence', 'isAllowed', 'idPubblicazione', 'handle', 'ln'].includes(key)
        && /^[\w.\/-]{1,80}$/.test(value));
  }

  // Match the canonical JSON used by the Worker without importing private modules.
  function canonical(value) {
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  async function verify(payload, id) {
    check(exact(payload, ['schema_version', 'projection_version', 'candidate_id', 'annotations', 'conflicts', 'revision']));
    const {revision, ...body} = payload;
    check(body.schema_version === 1 && body.projection_version === 'CILE-PUBLIC-ANNOTATIONS-1'
      && body.candidate_id === id && typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision));
    check(Array.isArray(body.annotations) && Number.isSafeInteger(body.conflicts)
      && body.conflicts >= 0 && body.annotations.length + body.conflicts <= 100);
    for (const note of body.annotations) {
      check(exact(note, ['assessment_state', 'updated_at', 'sections', 'classes'])
        && note.assessment_state === 'unreviewed_manual_support'
        && typeof note.updated_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(note.updated_at) && Number.isFinite(Date.parse(note.updated_at))
        && Array.isArray(note.sections) && note.sections.length && note.sections.length <= 100 && Array.isArray(note.classes));
      let fields = 0;
      for (const section of note.sections) {
        check(exact(section, ['scope', 'group_label', 'fields']) && typeof section.scope === 'string'
          && Object.hasOwn(FIELDS, section.scope) && Array.isArray(section.fields) && section.fields.length && typeof section.group_label === 'string');
        check(['studies', 'methods'].includes(section.scope)
          ? /^[A-Za-z0-9_-]{1,100}$/.test(section.group_label) : section.group_label === '');
        fields += section.fields.length;
        check(fields <= 2000);
        for (const field of section.fields) {
          check(exact(field, ['field_name', 'value']) && FIELDS[section.scope].includes(field.field_name)
            && typeof field.value === 'string' && field.value.trim() && field.value.length <= 12000);
          if (field.field_name === 'source_url') check(safeLink(field.value));
        }
      }
      check(note.classes.length <= fields * 6);
      for (const item of note.classes) {
        check(exact(item, ['category', 'role']) && typeof item.category === 'string' && Object.hasOwn(CATEGORY, item.category)
          && ['primary', 'secondary', 'alternative'].includes(item.role));
      }
    }
    const serialised = canonical(body);
    check(serialised.length <= 750000);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialised));
    check(Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === revision);
    return body;
  }

  function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function renderNote(note, index, total) {
    const box = el('details');
    box.open = total === 1;
    const label = total > 1 ? 'Nota ' + (index + 1) + ' di ' + total : 'Nota di lettura';
    box.append(el('summary', label + ' · ' + note.updated_at.slice(0, 10).split('-').reverse().join('/')));
    if (note.classes.length) {
      const proposed = el('ul');
      for (const item of note.classes) proposed.append(el('li', LABEL[item.role] + ' · ' + CATEGORY[item.category]));
      box.append(proposed);
    }
    // Preserve each declared group and the role of each field. No inferred joins
    // between a study, a method, a dataset or a finding.
    for (const {scope, group_label, fields} of note.sections) {
      const title = SECTION[scope] + (group_label ? ' ' + group_label : '');
      const section = el('details');
      section.open = scope === 'overview';
      section.append(el('summary', title));
      for (const {field_name, value} of fields) {
        const line = el('p');
        if (field_name === 'source_url') {
          const link = el('a', value);
          link.href = value;
          link.rel = 'noreferrer noopener';
          line.append(link);
        } else {
          if (field_name !== 'annotation_text') line.append(el('strong', LABEL[field_name] + ' · '));
          line.append(el('span', value));
        }
        section.append(line);
      }
      box.append(section);
    }
    return box;
  }
  function render(parent, body) {
    const nodes = [el('h3', 'Note di lettura')];
    if (body.conflicts > 0) nodes.push(el('p', body.conflicts === 1
      ? 'Una nota è sospesa perché le sue versioni sono in conflitto.'
      : body.conflicts + ' note sono sospese perché le loro versioni sono in conflitto.'));
    if (body.annotations.length) {
      const notice = el('p', 'Appunti di lettura senza validazione scientifica. Le classificazioni sono proposte da verificare.');
      notice.className = 'paper-manual-research-status';
      nodes.push(notice);
      body.annotations.forEach((note, i) => nodes.push(renderNote(note, i, body.annotations.length)));
    } else if (!body.conflicts) {
      // The projection intentionally makes withdrawn and absent notes indistinguishable.
      nodes.push(el('p', 'Nessuna nota di lettura pubblica per questa scheda.'));
    }
    parent.replaceChildren(...nodes);
  }

  async function load(parent, record, isCurrent = () => true) {
    if (parent.getAttribute('data-annotation-panel') !== record.id || !isCurrent()) return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    parent.setAttribute('aria-busy', 'true');
    parent.replaceChildren(el('p', 'Caricamento delle note di lettura…'));
    try {
      check(typeof record.id === 'string' && CANDIDATE.test(record.id));
      const response = await fetch(ENDPOINT + '?id=' + encodeURIComponent(record.id), {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      check(response.ok);
      const body = await verify(await response.json(), record.id);
      if (isCurrent()) render(parent, body);
    } catch {
      if (isCurrent()) parent.replaceChildren(el('h3', 'Note di lettura'),
        el('p', 'Non è stato possibile verificare le note. Riapri la scheda per riprovare.'));
    } finally {
      clearTimeout(timeout);
      if (isCurrent()) parent.setAttribute('aria-busy', 'false');
    }
  }

  globalThis.CILEManualResearch = Object.freeze({load});
})();
