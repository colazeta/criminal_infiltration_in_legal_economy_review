/* Side-by-side reading of two explicit CandidateRecords. No persistence or ranking. */
(() => {
  'use strict';
  const endpoint = 'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-paper-research';
  const category = {aetiology:'Eziologia',diagnosis:'Diagnosi',screening:'Screening',
    therapy:'Terapia',prognosis:'Prognosi',prevention:'Prevenzione'};
  const abstention = {conflict:'Indicazioni discordanti',outside_framework:'Fuori tassonomia',
    unavailable:'Nessuna sintesi utilizzabile',insufficient_evidence:'Evidenza insufficiente'};
  const state = {not_assessed:'Nessuna analisi registrata',not_registered:'Scheda analitica non associata',
    stale:'Analisi riferita a una versione precedente',withheld:'Analisi trattenuta, non consultabile',
    error:'Analisi non caricata o non verificabile'};
  const missing = {not_reported:'Non riportato nella fonte consultata',not_applicable:'Non applicabile',
    not_verifiable:'Non verificabile dalla fonte',ambiguous:'Interpretazione ambigua'};
  const kinds = {verified_abstract_source:'Dall’abstract',publisher_summary:'Dalla descrizione editoriale',
    full_text_intro:'Dal testo consultato',review_synopsis:'Sintesi preliminare'};
  const coverage = {abstract_only:'Abstract o sintesi dell’editore',partial_text:'Testo parziale',full_text:'Testo completo'};
  const review = {pending:'Ammissibilità da valutare',needs_full_text:'Testo da esaminare',
    screened_eligible_core:'Ammissibile · nucleo',screened_eligible_contextual:'Ammissibile · contesto',
    screened_not_eligible:'Escluso',duplicate_confirmed:'Duplicato confermato',
    screened_not_academic:'Non accademico',screened_not_retrievable:'Non reperibile'};

  function element(tag,text,cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  const muted = text => element('p',text,'cmp-muted');
  function button(label,fn,description) {
    const node = element('button',label);
    node.type = 'button';
    if (description) node.setAttribute('aria-label',description);
    node.addEventListener('click',fn);
    return node;
  }
  function link(label,href) {
    const node = element('a',label);
    node.href = href;
    node.target = '_blank';
    node.rel = 'noreferrer noopener';
    return node;
  }
  // The same public URL guard as the sheet applies after partial bundle loads.
  const safeUrl = value => globalThis.CILEPaperResearch?.safeUrl?.(value) || null;
  function pair(label,fill) {
    const row = element('section',null,'cmp-row');
    if (label) row.append(element('h3',label));
    for (const [i,key] of ['A','B'].entries()) {
      const cell = element('div',null,'cmp-cell');
      cell.setAttribute('role','group');
      cell.setAttribute('aria-label','Paper '+key+(label?' · '+label:''));
      fill(cell,i,key);
      row.append(cell);
    }
    return row;
  }

  // Keep the loaded content, source links and disclosure states attached to
  // the same paper when swapping. New asynchronous rows start in A/B order.
  const sessions = new WeakMap();
  function align(root,reversed) {
    for (const row of root.querySelectorAll('.cmp-row')) {
      if ((row.getAttribute('data-order')==='ba') === reversed) continue;
      const [a,b] = row.querySelectorAll('.cmp-cell');
      row.insertBefore(b,a);
      row.setAttribute('data-order',reversed?'ba':'ab');
      for (const [i,cell] of [b,a].entries()) {
        const key = i===0?'A':'B';
        cell.setAttribute('aria-label',cell.getAttribute('aria-label').replace(/^Paper [AB]/,'Paper '+key));
        const letter = cell.querySelector('.cmp-letter');
        if (letter) letter.textContent = key;
        for (const button of cell.querySelectorAll('button')) {
          const label = button.getAttribute('aria-label');
          if (label) button.setAttribute('aria-label',label.replace(/ [AB]$/,' '+key));
        }
      }
    }
  }
  function swap(host) {
    const session = sessions.get(host);
    if (!session || session.signal.aborted) return false;
    session.reversed = !session.reversed;
    align(host,session.reversed);
    return true;
  }

  async function get(url,signal) {
    signal.throwIfAborted();
    const request = new AbortController();
    const stop = () => request.abort();
    signal.addEventListener('abort',stop,{once:true});
    const timer = setTimeout(stop,12000);
    try {
      const response = await fetch(url,{signal:request.signal,credentials:'omit',
        cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
      if (!response.ok) throw Error('unavailable');
      return await response.json();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',stop);
    }
  }

  function orientation(cell,row,marks) {
    if (!row) return cell.append(muted('Proposta non verificabile in questa versione.'));
    if (!row.primary) return cell.append(muted(abstention[row.status]));
    cell.append(element('strong',category[row.primary],'cmp-tag'));
    if (row.secondary.length) cell.append(muted('Altre classi · '+row.secondary.map(k=>category[k]).join(', ')));
    const why = element('details');
    why.append(element('summary','Motivazione'),element('p',row.rationale));
    if (marks.length) {
      why.append(muted((row.evidence.length===1?'Frase ':'Frasi ')+row.evidence.join(', ')+' della sintesi.'));
      why.addEventListener('toggle',()=>{
        for (const mark of marks) mark.className = why.open?'cmp-evidence':'';
      });
    }
    cell.append(why);
  }

  function synopsis(cell,support,row,marks) {
    if (!support) return cell.append(muted('Impossibile verificare la versione della scheda.'));
    const aid = support.readingAid;
    if (!aid?.synopsis || !Object.hasOwn(kinds,aid.kind)) return cell.append(muted('Sintesi non disponibile nel registro.'));
    const text = element('p');
    // Match the sentence boundaries validated by the taxonomy contract.
    const fragments = aid.synopsis.trim().split(/(?<=[.!?])(\s+)/u);
    fragments.forEach((value,i)=>{
      const part = element('span',value);
      if (i%2===0 && row?.primary && row.evidence.includes(i/2+1)) marks.push(part);
      text.append(part);
    });
    cell.append(text);
    const href = safeUrl(aid.sourceUrl);
    const origin = muted(kinds[aid.kind]+(aid.checkedAt?' · '+aid.checkedAt:''));
    if (href) origin.append(link('Fonte',href));
    cell.append(origin);
  }

  function bibliography(cell,record,support) {
    const verified = record.metadataStatus==='metadata_verified';
    cell.append(element('p',review[record.reviewStatus]||'Revisione da verificare'),
      muted(verified?'Metadati verificati':'Metadati da verificare'));
    if (record.doi) cell.append(element('p','DOI · '+record.doi));
    const href = safeUrl(support?.retrieval?.bestUrl)
      || record.sourceLinks.map(safeUrl).find(Boolean);
    if (href) cell.append(link('Vai alla fonte',href));
    cell.append(muted(record.id));
  }

  async function overview(root,session) {
    const {records,register,signal} = session;
    const [support,classification] = await Promise.all([
      get('./paper-support.json',signal).catch(()=>null),
      get('./paper-taxonomy.json',signal).catch(()=>null),
    ]);
    if (signal.aborted) return;
    const sheets = records.map(record=>{
      try { return globalThis.CILEPaperSheetSupport.selectRecord(support,record); }
      catch { return null; }
    });
    let rows;
    if (classification && sheets.every(Boolean) && support.records.length===register.length) {
      try {
        const supports = new Map(support.records.map(item=>[item.id,item]));
        rows = await globalThis.CILETaxonomy.verify(classification,register,supports);
      } catch { /* A stale release cannot supply a category. */ }
    }
    if (signal.aborted) return;
    const marks = [[],[]];
    const summaries = pair('Sintesi di lettura',(cell,i)=>synopsis(cell,sheets[i],rows?.get(records[i].id),marks[i]));
    root.replaceChildren(
      pair('Tassonomia · ipotesi sulle sintesi',(cell,i)=>orientation(cell,rows?.get(records[i].id),marks[i])),
      summaries,
    );
    const provenance = element('details',null,'cmp-provenance');
    provenance.append(element('summary','Riferimenti e stato della revisione'),
      pair('',(cell,i)=>bibliography(cell,records[i],sheets[i])));
    root.append(provenance);
    align(root,session.reversed);
    root.setAttribute('aria-busy','false');
  }

  // This deliberately projects only named public values and their locators.
  // Never infer a finding, method or agreement from a title or a synopsis.
  function evidenceNodes(r) {
    const sources = new Map(r.sources.map(s=>[s.id,s]));
    const spans = new Map(r.spans.map(s=>[s.id,s]));
    return fact => {
      if (!Array.isArray(fact.evidence_span_ids) || !fact.evidence_span_ids.length) return null;
      const evidence = element('details');
      evidence.append(element('summary',fact.origin==='analyst'?'Interpretazione · fonti':'Sintesi della fonte · riferimenti'));
      for (const id of fact.evidence_span_ids) {
        const span = spans.get(id), source = sources.get(span?.source_id);
        const href = safeUrl(source?.url);
        if (!href || !span?.locator) return null;
        const line = element('p');
        line.append(link(new URL(href).hostname,href),element('span',' · '+span.locator));
        evidence.append(line);
      }
      return evidence;
    };
  }
  function field(parent,label,fact,evidence) {
    const block = element('div',null,'cmp-fact');
    block.append(element('strong',label));
    const cited = (fact?.status==='reported' || fact?.status==='ambiguous') &&
      typeof fact.value==='string' && fact.value.trim() && ['source','analyst'].includes(fact.origin) && evidence(fact);
    if (cited) {
      block.append(element('p',fact.value));
      if (fact.status==='ambiguous') block.append(muted(missing.ambiguous));
      block.append(cited);
    } else {
      block.append(muted(missing[fact?.status] || 'Dato non verificabile nella scheda.'));
    }
    parent.append(block);
  }
  const sections = [
    ['Domanda e contributo',null,{research_question:'Domanda di ricerca',contribution:'Contributo'}],
    ['Popolazione e periodo','studies',{population:'Popolazione',geography:'Territorio studiato',period:'Periodo'}],
    ['Fonti dei dati','datasets',{name:'Dataset',provider:'Fornitore',limitations:'Limiti'}],
    ['Metodo','analyses',{design:'Disegno',method:'Metodo',identification:'Identificazione'}],
    ['Risultati','findings',{statement:'Risultato',estimate:'Stima',uncertainty:'Incertezza',caveat:'Cautela interpretativa'}],
    ['Limiti',null,{authors_limitations:'Limiti dichiarati dagli autori'}],
  ];
  function context(r) {
    const evidence = evidenceNodes(r);
    const study = new Map(r.studies.map((s,i)=>[s.id,i+1]));
    const analysis = new Map(r.analyses.map((a,i)=>[a.id,{n:i+1,study:study.get(a.study_id)}]));
    return (cell,group,fields)=>{
      const items = group ? r[group] : [r];
      if (!items.length) return cell.append(muted('Nessuna voce estratta nella scheda.'));
      items.forEach((item,i)=>{
        const link = analysis.get(group==='analyses'?item.id:item.analysis_id);
        const n = group==='studies'?i+1:study.get(item.study_id) || link?.study;
        const parts = [n && 'Studio '+n,link && 'Analisi '+link.n,group==='datasets' && 'Dataset '+(i+1),
          group==='findings' && 'Risultato '+(i+1)].filter(Boolean);
        const parent = items.length>1 ? element('details') : cell;
        if (parts.length) parent.append(element(parent===cell?'h4':'summary',parts.join(' · ')));
        if (parent!==cell) {parent.open=i===0;cell.append(parent);}
        for (const [key,label] of Object.entries(fields)) field(parent,label,item[key],evidence);
      });
    };
  }
  async function projection(record,signal) {
    try {
      const raw = await get(endpoint+'?id='+encodeURIComponent(record.id),signal);
      const data = globalThis.CILEPaperResearch.selectRecord(raw,record);
      if (data.availability!=='available') return {status:state[data.availability]};
      const r = data.research;
      if (!['studies','datasets','analyses','findings','sources','spans'].every(k=>Array.isArray(r[k]))) throw Error();
      const generated = r.generation_kind==='automated'?'Estrazione automatica':'Estrazione';
      return {display:context(r),status:generated+' · '+coverage[r.source_coverage]};
    } catch { return {status:state.error,error:true}; }
  }
  function analyses(session) {
    const {records,signal} = session;
    const area = element('section',null,'cmp-research');
    const line = element('div',null,'cmp-prompt');
    const copy = element('p','Dati, metodi, risultati e limiti dalle schede analitiche pubbliche.');
    const output = element('div'), status = element('span',null,'visually-hidden');
    status.setAttribute('role','status');
    let running = false;
    async function read() {
      if (signal.aborted || running) return;
      running = true;
      trigger.disabled = true;
      trigger.textContent = 'Caricamento…';
      output.setAttribute('aria-busy','true');
      const views = await Promise.all(records.map(record=>projection(record,signal)));
      if (signal.aborted) return;
      running = false;
      const error = views.some(v=>v.error);
      const available = views.some(v=>v.display);
      const overview = pair('Analisi dettagliate',(cell,i)=>cell.append(muted(views[i].status)));
      output.replaceChildren(overview);
      if (available) {
        output.append(muted('Estrazioni proposte. Consulta le singole schede per verificare la validazione scientifica.'));
        for (const [label,group,fields] of sections) output.append(pair(label,(cell,i)=>{
          const view = views[i];
          if (view.display) view.display(cell,group,fields);
          else cell.append(muted(view.status));
        }));
      }
      align(output,session.reversed);
      output.setAttribute('aria-busy','false');
      status.textContent = error?'Caricamento incompleto. Puoi riprovare.':'Stato delle due analisi disponibile.';
      if (error) {
        trigger.disabled = false;
        trigger.textContent = 'Riprova il confronto';
      } else {
        const heading = overview.querySelector('h3');
        heading.tabIndex = -1;
        heading.focus?.({preventScroll:true});
        line.hidden = true;
      }
    }
    const trigger = button('Confronta le analisi',read);
    line.append(trigger,copy);
    area.append(line,status,output);
    return area;
  }

  async function mount(host,options) {
    const {register,signal,onOpen,onReplace} = options;
    const records = Array.isArray(options.records) ? [...options.records] : [];
    if (signal.aborted) return;
    if (records.length!==2 || records[0]?.id===records[1]?.id ||
      !Array.isArray(register) || !records.every(r=>r?.id && register.includes(r))) {
      host.replaceChildren(muted('Seleziona due schede diverse del registro corrente.'));
      return;
    }
    const session = {signal,reversed:false,register,records};
    sessions.set(host,session);
    const body = element('div',null,'cmp-body');
    const labels = pair('',(cell,i,key)=>{
      const record = records[i];
      cell.append(element('span',key,'cmp-letter'),element('strong',String(record.year||'Anno non indicato')),
        element('span',record.authors?.split(';')[0]||'Autore non indicato','cmp-byline'));
    });
    labels.className += ' cmp-labels';
    const titles = pair('',(cell,i)=>{
      const record = records[i];
      cell.append(element('h3',record.title));
      cell.append(element('p',record.authors||'Autori non indicati'));
      if (record.venue) cell.append(muted(record.venue));
    });
    titles.className += ' cmp-titles';
    const actions = pair('',(cell,i,key)=>{
      const record = records[i];
      cell.append(button('Apri scheda',()=>onOpen(record),'Apri scheda '+key),
        button('Sostituisci',()=>onReplace(record),'Sostituisci paper '+key));
    });
    actions.className += ' cmp-actions';
    const sameDoi = records[0].doi && records[0].doi.toLowerCase()===records[1].doi?.toLowerCase();
    const note = muted(sameDoi?'Stesso DOI registrato. Verifica le versioni prima di trattare i record come studi distinti.'
      :'Il confronto include anche lavori in attesa di valutazione.');
    const main = element('div','Caricamento delle sintesi…');
    main.setAttribute('aria-busy','true');
    body.append(labels,titles,actions,note,main,analyses(session));
    host.replaceChildren(body);
    await overview(main,session);
  }

  globalThis.CILECompare = Object.freeze({mount,swap});
})();
