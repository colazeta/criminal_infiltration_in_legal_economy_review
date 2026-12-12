/* Reading aid only. Never write these hypotheses into the research index,
   eligibility, curator labels or validation counts. */
(() => {
  'use strict';
  const labels = Object.freeze({
    aetiology:'Eziologia', diagnosis:'Diagnosi', screening:'Screening',
    therapy:'Terapia', prognosis:'Prognosi', prevention:'Prevenzione',
  });
  const filters = {
    all:'Tutti i contributi', ...labels, proposed:'Con proposta', exception:'Da esaminare',
    sample:'Campione di controllo', outside_framework:'Fuori tassonomia', await_source:'In attesa di fonti',
  };
  const names = {
    outside_framework:'Fuori tassonomia', insufficient_evidence:'Evidenza insufficiente',
    conflict:'Indicazioni discordanti', unavailable:'Nessuna sintesi utilizzabile',
  };
  const reviews = {
    exception:'Caso da esaminare', sample:'Campione di controllo',
    routine:'Proposta ordinaria', await_source:'In attesa di fonti',
  };
  const check = valid => { if (!valid) throw Error('unverified_taxonomy'); };
  const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
  const canonical = value => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  };
  async function digest(value) {
    const bytes = new TextEncoder().encode(canonical(value));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
  }

  // Verify a complete release before rendering. The source URL may ONLY come
  // from the same identity-checked synopsis that produced the sentence numbers.
  async function verify(payload, records, supports) {
    check(exact(payload,['schemaVersion','method','codebook','records']) && payload.schemaVersion === 1
      && payload.method === 'CILE-ORIENTATION-1' && payload.codebook === '1.0.0'
      && Array.isArray(payload.records) && payload.records.length === records.length
      && records.length <= 10000 && supports.size === records.length);
    const byId = new Map(records.map(record => [record.id,record]));
    const out = new Map();
    const category = k => typeof k === 'string' && Object.hasOwn(labels,k);
    check(byId.size === records.length);
    for (const raw of payload.records) {
      check(exact(raw,['id','inputSha256','status','primary','secondary','rationale','evidence','review']));
      const {id,inputSha256,status,primary,secondary,rationale,evidence,review} = raw;
      check(typeof id === 'string' && /^CAND-[A-Za-z0-9-]{1,100}$/.test(id)
        && byId.has(id) && !out.has(id) && typeof inputSha256 === 'string' && /^[a-f0-9]{64}$/.test(inputSha256));
      check(typeof status === 'string' && (status === 'proposed' || Object.hasOwn(names,status))
        && typeof review === 'string' && Object.hasOwn(reviews,review));
      check(typeof rationale === 'string' && rationale.trim() && rationale.length <= 2000
        && !/[<>\u0000-\u001f\u007f]|(?:javascript|https?|data):/i.test(rationale));
      check(Array.isArray(secondary) && secondary.every(category) && new Set(secondary).size === secondary.length);
      check(status === 'proposed' ? category(primary) && !secondary.includes(primary)
        : primary === null && !secondary.length);
      check(Array.isArray(evidence));
      if (status === 'proposed' || status === 'outside_framework') {
        check(evidence.length && (['routine','sample'].includes(review) || status === 'proposed' && review === 'exception'));
      } else if (status === 'unavailable') {
        check(review === 'await_source' && !evidence.length);
      } else check(['exception','await_source'].includes(review));

      const record = byId.get(id), support = supports.get(id);
      check(support?.id === id && support.bibliography
        && ['title','authors','year','venue','doi'].every(k => record[k] === support.bibliography[k]));
      const readingAid = support.readingAid;
      let href = '';
      if (readingAid !== null) {
        check(exact(readingAid,['kind','sourceLabel','sourceUrl','synopsis','checkedAt']));
        if (readingAid.sourceUrl) {
          check(typeof readingAid.sourceUrl === 'string' && readingAid.sourceUrl.length <= 2000
            && !/[\s\u0000-\u001f\u007f]/.test(readingAid.sourceUrl));
          const url = new URL(readingAid.sourceUrl);
          check(url.protocol === 'https:' && !url.username && !url.password);
          href = url.href;
        }
      }
      if (evidence.length) {
        check(href && ['full_text_intro','review_synopsis','verified_abstract_source','publisher_summary'].includes(readingAid.kind)
          && typeof readingAid.synopsis === 'string' && readingAid.synopsis.trim());
        const count = readingAid.synopsis.trim().split(/(?<=[.!?])\s+/u).length;
        check(evidence.every((n,i) => Number.isInteger(n) && n > (i ? evidence[i-1] : 0) && n <= count));
      }
      check(inputSha256 === await digest({record,readingAid}));
      out.set(id, {...raw, href, sourceStamp:canonical(readingAid)});
    }
    return out;
  }

  // Comparisons only use visible, identity-checked analytical rows. Missing or
  // withheld evidence cannot establish either agreement or disagreement.
  function compare(row, current) {
    if (current?.research !== 'available' || !current.completionVerified) return null;
    const classes = current.classes;
    const hasClass = classes.length > 0;
    const official = hasClass ? classes.map(k => labels[k]).join(' · ') : names[current.frameworkStatus];
    if (!official) return null;
    const mismatch = row.status === 'proposed' && (
      hasClass ? row.primary !== classes[0] || row.secondary.length !== classes.length-1
        || row.secondary.some(code => !classes.slice(1).includes(code))
      : current.frameworkStatus === 'outside_framework'
    ) || row.status === 'outside_framework' && hasClass;
    return {official, validated:current.completion.completed, mismatch};
  }

  const el = (tag,text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const title = row => row.primary ? [row.primary,...row.secondary].map(k => labels[k]).join(' · ') : names[row.status];
  function renderSheet(panel,row,comparison) {
    const header = el('h3','Tassonomia automatica');
    const nodes = [header];
    if (comparison) {
      const prefix = comparison.validated ? 'Classe nell’analisi validata' : 'Proposta dell’analisi dettagliata';
      nodes.push(el('strong', prefix + ' · ' + comparison.official));
      if (comparison.mismatch) {
        const warning = el('p', comparison.validated
          ? 'L’ipotesi automatica è discordante. Fa fede l’eventuale classificazione definitiva mostrata nella scheda.'
          : 'Le due proposte divergono. Il caso è segnalato per un controllo.');
        warning.className = 'sheet-boundary';
        nodes.push(warning);
      }
    }
    nodes.push(el('h4',row.primary ? 'Ipotesi principale · ' + labels[row.primary] : names[row.status]));
    if (row.secondary.length) nodes.push(el('p','Contributi secondari · ' + row.secondary.map(k => labels[k]).join(', ')));
    nodes.push(el('p',row.rationale));
    if (row.evidence.length) {
      const source = el('p');
      source.append(el('strong', (row.evidence.length === 1 ? 'Frase ' : 'Frasi ') + row.evidence.join(', ') + ' della sintesi · '));
      const link = el('a','Consulta la fonte della sintesi');
      link.href = row.href; link.rel = 'noreferrer noopener';
      source.append(link);
      nodes.push(source);
    }
    const note = el('p', (comparison?.mismatch ? reviews.exception : reviews[row.review])
      + (row.status === 'unavailable'
        ? '. Senza una sintesi utilizzabile il sistema sospende la classificazione.'
        : '. Il suggerimento automatico è provvisorio e non conferisce validazione scientifica.'));
    note.className = 'sheet-action-note';
    nodes.push(note);
    panel.replaceChildren(...nodes);
  }

  function mount(container, records, read, notify) {
    const select = el('select');
    select.id = 'register-taxonomy-filter';
    const group = el('div'); group.className = 'register-quick-views';
    const heading = el('label','Tassonomia automatica');
    heading.htmlFor = select.id;
    group.append(heading,select);
    const status = el('p'); status.className = 'register-search-help';
    status.id = 'register-taxonomy-status'; status.setAttribute('role','status');
    select.setAttribute('aria-describedby',status.id);
    const options = new Map(), shortcuts = new Map();
    for (const [value,text] of Object.entries(filters)) {
      const option = el('option',text);
      option.value = value; select.append(option); options.set(value,option);
      if (['proposed','exception','sample'].includes(value)) {
        const button = el('button',text);
        button.type = 'button';
        button.addEventListener('click',() => {
          select.value = select.value === value ? 'all' : value;
          select.dispatchEvent(new Event('change',{bubbles:true}));
        });
        group.append(button); shortcuts.set(value,button);
      }
    }
    container.replaceChildren(group,status);
    let phase = 'loading', rows = new Map(), current = new Map(), sequence = 0;
    const sheets = new WeakMap();
    const payload = read('./paper-taxonomy.json').catch(() => null);
    const message = () => phase === 'error'
      ? 'Tassonomia automatica non verificabile. Ricarica la pagina per aggiornare i dati.'
      : 'Verifica delle proposte automatiche…';
    function refresh(index) {
      current = index;
      const ready = phase === 'ready';
      const text = ready
        ? 'Ipotesi provvisorie basate sulle sintesi. I conteggi comprendono anche le classi secondarie.'
        : message();
      if (status.textContent !== text) status.textContent = text;
      group.setAttribute('aria-busy',String(phase === 'loading'));
      for (const [key,option] of options) {
        let label = filters[key];
        if (ready && key !== 'all') label += ' · ' + records.filter(record => matches(record,key)).length;
        if (option.textContent !== label) option.textContent = label;
        const button = shortcuts.get(key);
        if (button) {
          if (button.textContent !== label) button.textContent = label;
          button.setAttribute('aria-pressed',String(select.value === key));
        }
      }
    }
    function matches(record,key = select.value) {
      if (key === 'all') return true;
      const row = rows.get(record.id);
      if (!row) return false;
      if (key === 'exception') return row.review === key || !!compare(row,current.get(row.id))?.mismatch;
      return key === row.status || key === row.review || row.primary === key || row.secondary.includes(key);
    }
    async function bind(supports) {
      const ticket = ++sequence;
      try {
        const checked = await verify(await payload,records,supports);
        if (ticket !== sequence) return;
        rows = checked; phase = 'ready';
      } catch {
        if (ticket !== sequence) return;
        rows.clear(); phase = 'error';
      }
      notify();
    }
    return {
      start(){ ++sequence; rows.clear(); phase = 'loading'; },
      bind, refresh, matches, ready:()=>phase==='ready',
      reset(){ select.value = 'all'; },
      pending(){ return select.value !== 'all' && phase !== 'ready' ? phase : ''; },
      message,
      description(record) {
        const row = rows.get(record.id);
        if (!row) return '';
        const comparison = compare(row,current.get(row.id));
        if (comparison?.mismatch) return comparison.validated
          ? 'Ipotesi automatica discordante · vedi la scheda'
          : 'Ipotesi automatica discordante · da esaminare';
        if (row.primary) return 'Ipotesi automatica · ' + title(row);
        return row.review === 'exception' || select.value !== 'all' ? names[row.status] : '';
      },
      sheet(panel, record, fresh) {
        // A sheet re-fetches its own support. Never cite a sentence from a
        // different release, including a failed per-paper read after a good scan.
        const view = sheets.get(panel) || {};
        if (fresh !== undefined) {
          view.stamp = fresh?.id === record.id ? canonical(fresh.readingAid) : null;
        }
        const row = rows.get(record.id);
        const comparison = row && compare(row,current.get(record.id));
        const pending = view.stamp === undefined;
        const matching = row && view.stamp === row.sourceStamp;
        const signature = JSON.stringify([phase,row?.inputSha256,comparison,pending,matching]);
        if (view.signature === signature) return;
        view.signature = signature;
        sheets.set(panel,view);
        if (matching) renderSheet(panel,row,comparison);
        else {
          const text = !row ? message() : pending ? 'Verifica della sintesi in corso…'
            : 'Impossibile confermare la versione della sintesi. Ricarica la pagina prima di usare questa proposta.';
          panel.replaceChildren(el('h3','Tassonomia automatica'),el('p',text));
        }
      },
    };
  }
  globalThis.CILETaxonomy = Object.freeze({verify,compare,mount});
})();
