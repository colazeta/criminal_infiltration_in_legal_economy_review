/* Read-only filters over the same identity-checked public data as the paper sheet. */
(() => {
  'use strict';
  const ENDPOINT = 'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-paper-research';
  const CLASSES = {aetiology:'Eziologia', diagnosis:'Diagnosi', screening:'Screening', therapy:'Terapia', prognosis:'Prognosi', prevention:'Prevenzione'};
  const COVERAGE = {abstract_only:'solo abstract', partial_text:'testo parziale', full_text:'testo completo'};
  const SUMMARY_KINDS = new Set(['verified_abstract_source', 'publisher_summary', 'full_text_intro', 'review_synopsis']);
  const MODES = [
    ['all', 'Tutti i paper'], ['completed', 'Con analisi validata'], ['content', 'Con sintesi o analisi'],
    ['summary', 'Con sintesi disponibile'], ['pdf','PDF sfogliabili'], ['ai', 'Con analisi automatica'],
    ['ai_full_text', 'AI: testo completo'], ['ai_partial_text', 'AI: testo parziale'],
    ['ai_abstract_only', 'AI: solo abstract'], ['withheld', 'Con analisi non pubblica'],
    ['unavailable', 'Dati non disponibili o da aggiornare'],
  ];
  const empty = () => ({support:'pending', summary:false, pdf:null, research:'pending', automated:false, coverage:null, classes:[], updatedAt:null, researchRevision:null, completion:null, completionVerified:false});

  function researchState(data) {
    if (!data || !['available', 'not_assessed', 'not_registered', 'stale', 'withheld'].includes(data.availability)) throw Error('invalid_availability');
    const r = data.research;
    if (data.availability !== 'available') {
      if (r !== null) throw Error('invalid_research');
      return {research:data.availability, automated:false, coverage:null, classes:[], updatedAt:null};
    }
    if (!r || r.assessment_state !== 'unreviewed_proposal' || !Object.hasOwn(COVERAGE, r.source_coverage)) throw Error('invalid_research');
    const f = r.framework;
    if (!f || !['proposed', 'insufficient_evidence', 'outside_framework'].includes(f.status)) throw Error('invalid_framework');
    const classes = [];
    if (f.status === 'proposed') {
      if (!Object.hasOwn(CLASSES, f.primary) || !Array.isArray(f.secondary)) throw Error('invalid_class');
      classes.push(f.primary);
      for (const item of f.secondary) {
        if (!Object.hasOwn(CLASSES, item.category)) throw Error('invalid_class');
        if (!classes.includes(item.category)) classes.push(item.category);
      }
    }
    // Alternative coding and abstentions are not assigned contribution classes.
    return {research:'available', automated:r.generation_kind === 'automated', coverage:r.source_coverage, classes, updatedAt:r.updated_at || null, researchRevision:data.revision || null};
  }

  // CILE-PUBLIC-COMPLETION-1 uses “completed” for accepted human validation (F7).
  // The public API does not attest assessment completeness (F5).
  function completionState(value, researchRevision, available) {
    if(!value||!['accepted','not_attested','stale','withheld','not_registered'].includes(value.status)||typeof value.completed!=='boolean'||value.completed!==(value.status==='accepted')||!/^[a-f0-9]{64}$/.test(value.revision||''))throw Error('invalid_completion');
    if(value.completed&&(!available||!/^[a-f0-9]{64}$/.test(researchRevision||'')||value.research_revision!==researchRevision||!Number.isFinite(Date.parse(value.completed_at))||value.protocol_version!=='CILE-ENRICH-1'||value.codebook_version!=='1.0.0'))throw Error('completion_revision_mismatch');
    if(!value.completed&&(value.completed_at!==null||value.protocol_version!==null||value.codebook_version!==null))throw Error('false_completion_attestation');
    return value;
  }
  function isCompleted(entry) {
    if(!entry?.completionVerified)return false;
    try{return completionState(entry.completion,entry.researchRevision,entry.research==='available').completed}catch{return false}
  }
  function indexState(row,record) {
    const c=row?.candidate,normal=s=>String(s||'').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase();
    if(!c||c.id!==record.id||c.title!==record.title||normal(c.doi)!==normal(record.doi)||JSON.stringify([...(c.sourceLinks||[])].sort())!==JSON.stringify([...(record.sourceLinks||[])].sort()))throw Error('index_identity_mismatch');
    if(!['available','not_assessed','not_registered','stale','withheld'].includes(row.availability)||!/^[a-f0-9]{64}$/.test(row.research_revision||'')||!Array.isArray(row.classes)||row.classes.some(k=>!Object.hasOwn(CLASSES,k)))throw Error('invalid_index_row');
    const available=row.availability==='available';
    if(available&&(!Object.hasOwn(COVERAGE,row.source_coverage)||!['automated','unspecified'].includes(row.generation_kind)||!['proposed','outside_framework','insufficient_evidence'].includes(row.framework_status)))throw Error('invalid_index_research');
    if(!available&&(row.source_coverage!==null||row.generation_kind!==null||row.framework_status!==null||row.classes.length)||row.framework_status!=='proposed'&&row.classes.length)throw Error('invalid_index_missingness');
    const completion=completionState(row.completion,row.research_revision,available);
    return {research:row.availability,automated:available&&row.generation_kind==='automated',coverage:row.source_coverage,classes:row.classes,frameworkStatus:row.framework_status,updatedAt:null,
      researchRevision:row.research_revision,completion,completionVerified:true,referenceCoverage:row.reference_coverage};
  }

  function matches(entry, mode='all', category='all') {
    const s = entry || empty();
    const available = s.research === 'available';
    const ai = available && s.automated;
    const modes = {
      all:true, completed:isCompleted(s), content:s.summary || available, summary:s.summary, pdf:Boolean(s.pdf), ai,
      ai_full_text:ai && s.coverage === 'full_text', ai_partial_text:ai && s.coverage === 'partial_text',
      ai_abstract_only:ai && s.coverage === 'abstract_only',
      withheld:s.research === 'withheld',
      unavailable:s.support === 'error' || ['error','stale','withheld'].includes(s.research),
    };
    return Boolean(Object.hasOwn(modes, mode) && modes[mode] && (category === 'all' || (available && s.classes.includes(category))));
  }

  function describe(entry) {
    if (!entry) return '';
    const parts = [];
    if (isCompleted(entry)) parts.push('Analisi validata');
    if (entry.summary) parts.push('Sintesi disponibile');
    if (entry.research === 'available') {
      parts.push((entry.automated ? 'Analisi AI: ' : 'Analisi, origine non attestata: ') + COVERAGE[entry.coverage]);
      if (entry.classes.length) parts.push('Classi proposte: ' + entry.classes.map(k => CLASSES[k]).join(', '));
    } else if (entry.research === 'stale') parts.push('Analisi da aggiornare');
    else if (entry.research === 'withheld') parts.push('Analisi registrata, non pubblica');
    else if (entry.research === 'error') parts.push('Stato dell’analisi non verificabile');
    else if (entry.research === 'not_assessed') parts.push('Nessuna analisi strutturata registrata');
    else if (entry.research === 'not_registered') parts.push('Non presente nell’indice analitico');
    if (entry.support === 'error') parts.push('Stato della sintesi non verificabile');
    return parts.join(' · ');
  }

  async function readJSON(url, fetcher=globalThis.fetch) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetcher(url, {cache:'no-store', credentials:'omit', signal:controller.signal});
      if (!response.ok) throw Object.assign(Error('public_data_unavailable'),{status:response.status});
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  function createIndex(records, {read=readJSON, selectSupport, selectResearch, onUpdate=()=>{}, loadSummaries=true, taxonomy=null}) {
    const rows = new Map();
    for (const record of records) {
      if (!record || typeof record.id !== 'string' || !record.id || rows.has(record.id)) throw Error('invalid_register_identity');
      rows.set(record.id, empty());
    }
    let supportPromise = null, scanPromise = null;
    const progress = {running:false, scanned:false, attempted:0, checked:0, errors:0, total:records.length};
    function loadSupport() {
      if (supportPromise) return supportPromise;
      taxonomy?.start();
      const supports = new Map();
      for (const row of rows.values()) Object.assign(row, {support:'pending', summary:false, pdf:null});
      supportPromise = (async () => {
        try {
          const payload = await read('./paper-support.json');
          for (const record of records) {
            const row = rows.get(record.id);
            try {
              const support = selectSupport(payload, record);
              if(taxonomy)supports.set(record.id,support);
              const aid = support.readingAid;
              Object.assign(row, {support:'checked', pdf:globalThis.CILEReader?.source(record,support) || null, summary:Boolean(aid && SUMMARY_KINDS.has(aid.kind) && typeof aid.synopsis === 'string' && aid.synopsis.trim())});
            } catch { Object.assign(row, {support:'error', summary:false, pdf:null}); }
          }
        } catch {
          for (const row of rows.values()) Object.assign(row, {support:'error', summary:false, pdf:null});
        } finally {
          supportPromise = null;
          if(taxonomy)void taxonomy.bind(supports);
          onUpdate();
        }
      })();
      return supportPromise;
    }
    function scan() {
      if(scanPromise)return scanPromise;
      if(!records.length){progress.scanned=true;onUpdate();return Promise.resolve();}
      function reset(){
        Object.assign(progress,{running:true,scanned:false,attempted:0,checked:0,errors:0,pages:0,indexRevision:null,indexTotal:null});
        for(const row of rows.values())Object.assign(row,{research:'pending',automated:false,coverage:null,classes:[],updatedAt:null,researchRevision:null,completion:null,completionVerified:false});
      }
      reset();
      scanPromise=(async()=>{
        try {
          // Independent public reads: a slow synopsis file must not delay analysis.
          if(loadSummaries)void loadSupport();
          for(let restart=0;restart<2;restart++) {
            let cursor=0,revision=null;const seen=new Set();
            try {
              do {
                const page=await read(ENDPOINT+'?view=index&cursor='+cursor+(revision?'&revision='+revision:''));
                if(page?.schema_version!==1||page.projection_version!=='CILE-PUBLIC-INDEX-1'||!/^[a-f0-9]{64}$/.test(page.index_revision||'')||!Number.isSafeInteger(page.total)||page.total<0||page.total>10000||!Array.isArray(page.records)||page.records.length>50)throw Error('invalid_index_page');
                if(revision&&revision!==page.index_revision)throw Object.assign(Error('index_changed'),{status:409});
                if(page.next_cursor!==null&&(!Number.isSafeInteger(page.next_cursor)||page.next_cursor!==cursor+page.records.length||page.next_cursor<=cursor||page.next_cursor>page.total))throw Error('invalid_index_cursor');
                if(page.next_cursor===null&&cursor+page.records.length!==page.total)throw Error('incomplete_index_page');
                revision=page.index_revision;progress.indexRevision=revision;progress.indexTotal=page.total;progress.pages++;
                for(const item of page.records) {
                  const id=item?.candidate?.id;if(typeof id!=='string'||seen.has(id))throw Error('duplicate_index_identity');seen.add(id);
                  const record=records.find(r=>r.id===id);if(!record)continue;
                  progress.attempted++;
                  try{Object.assign(rows.get(id),indexState(item,record));progress.checked++}
                  catch{Object.assign(rows.get(id),{research:'error',completion:null,completionVerified:false});progress.errors++}
                }
                cursor=page.next_cursor;onUpdate();
              }while(cursor!==null);
              break;
            }catch(error) {
              if(error.status===409&&restart===0){reset();onUpdate();continue}
              throw error;
            }
          }
        }catch{progress.errors++}
        finally{progress.running=false;progress.scanned=true;scanPromise=null;onUpdate()}
      })();
      onUpdate();return scanPromise;
    }
    return {rows, progress, loadSupport, scan};
  }

  // Presentation only: unloaded values are null, never scientific zeroes.
  // All counts use identity-checked index rows and the existing receipt predicate.
  function analysisSummary(index) {
    const p=index.progress, rows=[...index.rows.values()];
    const result={phase:'idle',text:'Lo stato delle analisi dettagliate non è ancora stato caricato.',counts:null,denominator:null,percentage:null};
    if(!p.total)return {...result,phase:'empty',text:'Il registro non contiene paper.'};
    if(p.running)return {...result,phase:'loading',text:'Caricamento dello stato delle analisi…'};
    if(!p.scanned)return result;
    if(!p.checked)return {...result,phase:'error',text:'Impossibile caricare lo stato delle analisi. Riprova.'};
    const complete=p.checked===p.total&&!p.errors;
    const known=rows.filter(row=>row.completionVerified && !['pending','error'].includes(row.research));
    const analyses=known.filter(row=>row.research==='available');
    const counts={completed:known.filter(isCompleted).length,analyses:analyses.length,
      withheld:known.filter(row=>row.research==='withheld').length,
      fullText:analyses.filter(row=>row.coverage==='full_text').length,
      classified:analyses.filter(row=>row.classes.length).length,
      references:known.filter(row=>Array.isArray(row.referenceCoverage)&&row.referenceCoverage.length).length};
    return {...result,phase:complete?'ready':'partial',counts,denominator:p.checked,
      percentage:complete?100*counts.completed/p.total:null,
      text:complete?`Stato delle analisi caricato per l’intero registro (${p.total} record).`:
        `Dati parziali. Conteggi limitati ai record caricati (${p.checked} di ${p.total}).`};
  }

  // Shared labels also scope partial counts to records actually read.
  function analysisText(view) {
    if(!view.counts)return {coverage:'',validation:''};
    const c=view.counts;
    return {
      coverage:`${c.analyses} analisi ${c.analyses===1?'consultabile':'consultabili'} (${c.fullText} sul testo completo) · ${c.withheld} analisi ${c.withheld===1?'non pubblica':'non pubbliche'}.`,
      validation:`Validazione scientifica attestata per ${c.completed} record su ${view.denominator}.`
    };
  }

  function mount({controls, records, onChange, selectSupport, selectResearch}) {
    const el = (tag, text) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; };
    const mode = el('select'), category = el('select');
    mode.id = 'register-processing-filter'; category.id = 'register-framework-filter';
    const addOption = (select, value, text) => { const option = el('option', text); option.value=value; select.append(option); };
    MODES.forEach(([value, text]) => addOption(mode, value, text));
    addOption(category, 'all', 'Tutte le classi proposte');
    Object.entries(CLASSES).forEach(([value, text]) => addOption(category, value, text));
    const first = el('label'); first.append(el('span', 'Contenuto disponibile'), mode);
    const second = el('label'); second.append(el('span', 'Categoria dell’analisi pubblica'), category);
    const refresh = el('button', 'Riprova caricamento'); refresh.type='button'; refresh.hidden=true;
    const status = el('p'); status.id='register-processing-status'; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    mode.setAttribute('aria-describedby', status.id); category.setAttribute('aria-describedby', status.id);
    const completion = el('h3'); completion.id='register-completion-status'; completion.setAttribute('role','status');
    const breakdown = el('p'); breakdown.id='register-enrichment-breakdown';
    const note=el('p','Il numero delle valutazioni completate non è disponibile nei dati pubblici. ');
    const help=el('a','Come leggere questi dati');help.href='./method.html#reading-status';note.append(help);
    const panel = el('details'); panel.className='processing-details'; panel.setAttribute('aria-label','Stato dell’elaborazione dei paper');
    const summary=el('summary','Analisi dettagliate · caricamento in corso');
    completion.hidden=breakdown.hidden=true;
    panel.append(summary, refresh, status, completion, breakdown, note);
    (controls.querySelector('.register-filter-grid') || controls).append(first, second); controls.after(panel);
    document.getElementById('register-overview')?.append(panel);
    let index;
    const container = controls.querySelector('#register-taxonomy');
    const taxonomy = container && globalThis.CILETaxonomy?.mount(container,records,readJSON,update);
    if(container && !taxonomy)container.textContent = 'Tassonomia automatica non disponibile. Ricarica la pagina.';
    function update() {
      if (!index) return;
      taxonomy?.refresh(index.rows);
      const p=index.progress,rows=[...index.rows.values()],view=analysisSummary(index);
      const summaries=rows.filter(row=>row.summary).length;
      const supportChecked=rows.filter(row=>row.support==='checked').length;
      const summaryMetric=document.getElementById('register-summary-count');
      if(summaryMetric){summaryMetric.textContent=supportChecked===p.total?String(summaries):'—';summaryMetric.title='Sintesi disponibili nei dati caricati; non è il totale delle analisi dettagliate.';}
      const summaryText=supportChecked===p.total?`${summaries} sintesi ${summaries===1?'disponibile':'disponibili'}.`:
        supportChecked?`${summaries} sintesi nei ${supportChecked} paper con dati caricati.`:
        rows.some(row=>row.support==='pending')?'Caricamento delle sintesi…':'Impossibile caricare le sintesi.';
      status.textContent=summaryText+' '+view.text;
      completion.hidden=breakdown.hidden=!view.counts;
      const labels=analysisText(view);
      completion.textContent=labels.validation;
      breakdown.textContent=view.counts?`${labels.coverage} ${view.counts.classified} record con categorie proposte · ${view.counts.references} con copertura dei riferimenti documentata.`:'';
      summary.textContent={idle:'Analisi dettagliate · stato non caricato',loading:'Analisi dettagliate · caricamento in corso',
        error:'Analisi dettagliate · caricamento non riuscito',partial:'Analisi dettagliate · dati parziali',ready:`Analisi dettagliate · ${view.counts?.analyses} ${view.counts?.analyses===1?'consultabile':'consultabili'}`,empty:'Analisi dettagliate · registro vuoto'}[view.phase];
      // No initial-load gate or redundant update button. Retry only after a failure.
      refresh.hidden=!['error','partial'].includes(view.phase)&&!rows.some(row=>row.support==='error');
      if(!refresh.hidden)panel.open=true;
      const pdfFilter=mode.querySelector?.('option[value=pdf]');
      if(pdfFilter)pdfFilter.textContent=supportChecked===p.total ? 'PDF sfogliabili · '+rows.filter(row=>row.pdf).length : 'PDF sfogliabili';
      refresh.disabled=p.running||!p.total;
      panel.setAttribute('aria-busy',String(p.running));
      onChange();
    }
    index = createIndex(records, {selectSupport, selectResearch, onUpdate:update, taxonomy});
    function changed() {
      update();
    }
    container?.addEventListener('change', changed);
    mode.addEventListener('change', changed); category.addEventListener('change', changed);
    refresh.addEventListener('click', () => index.scan());
    controls.addEventListener('reset', () => { mode.value='all'; category.value='all'; taxonomy?.reset(); update(); });
    void index.scan(); update();
    const matchesAnalysis=record=>matches(index.rows.get(record.id),mode.value,category.value);
    return {
      taxonomy,
      filterStatus:() => {
        if(taxonomy?.pending())return taxonomy.pending();
        if(mode.value==='all'&&category.value==='all')return 'ready';
        const rows=[...index.rows.values()];
        if(['summary','pdf'].includes(mode.value)&&category.value==='all')return rows.every(row=>row.support==='checked')?'ready':rows.some(row=>row.support==='pending')?'loading':rows.some(row=>row.support==='checked')?'partial':'error';
        const phase=analysisSummary(index).phase;
        return phase==='ready'&&mode.value==='content'&&rows.some(row=>row.support!=='checked')?'partial':phase;
      },
      matchesAnalysis,
      matches:record => (!taxonomy || taxonomy.matches(record)) && matchesAnalysis(record),
      pdf:record => index.rows.get(record.id)?.pdf,
      describe:record => {
        const row=index.rows.get(record.id);
        // Keep missing analysis states in the filter panel and the individual sheet.
        if (row && ['not_registered','not_assessed'].includes(row.research)) return row.summary?'Sintesi disponibile':'';
        return describe(row);
      },
      emptyMessage:() => {
        if(taxonomy?.pending())return taxonomy.message();
        if (mode.value==='all' && category.value==='all')return '';
        const p=index.progress,summaryOnly=['summary','pdf'].includes(mode.value) && category.value==='all';
        if(summaryOnly){
          if(mode.value==='pdf'){
            if([...index.rows.values()].some(row=>row.support==='pending'))return 'Verifica delle fonti PDF…';
            if([...index.rows.values()].some(row=>row.support!=='checked'))return 'Verifica delle fonti PDF incompleta. Riprova da Dati e copertura.';
            return '';
          }
          if([...index.rows.values()].some(row=>row.support==='pending'))return 'Caricamento delle sintesi…';
          if([...index.rows.values()].some(row=>row.support!=='checked'))return 'Nessuna corrispondenza nei dati disponibili. Il caricamento delle sintesi è incompleto.';
          return '';
        }
        const view=analysisSummary(index);
        if(view.phase==='loading')return 'Caricamento delle analisi…';
        if(view.phase==='idle')return 'Caricamento automatico delle analisi…';
        if(view.phase==='error')return 'I dati delle analisi non sono stati caricati. Riprova da Dati e copertura.';
        if(view.phase==='partial'||mode.value==='content'&&[...index.rows.values()].some(row=>row.support!=='checked'))return 'Nessuna corrispondenza nei dati caricati. Il risultato è parziale: riprova il caricamento.';
        return mode.value==='completed'?'Nessuna analisi con validazione scientifica attestata corrisponde ai filtri. Prova a selezionare «Con sintesi o analisi».':'';
      },
    };
  }
  // Pagination is presentation-only: never truncate or mutate the source registry.
  function pageRecords(records, requestedPage=1, size=25) {
    if(!Array.isArray(records)||![25,50,100].includes(size))throw Error('invalid_pagination');
    const pages=Math.max(1,Math.ceil(records.length/size));
    const page=Math.max(1,Math.min(Number.isSafeInteger(requestedPage)?requestedPage:1,pages));
    const start=(page-1)*size;
    return {page,pages,start,rows:records.slice(start,start+size),total:records.length};
  }
  globalThis.CILEPaperProcessing = {researchState, matches, describe, readJSON, createIndex, mount, isCompleted, completionState, indexState, pageRecords, analysisSummary, analysisText};
})();

(() => {
  const list = document.querySelector("#registered-papers");
  const controls = document.querySelector("#register-controls");
  const count = document.querySelector("#register-count");
  if (!list || !controls || !count) return;

  const elements = {
    search: document.querySelector("#register-search"),
    year: document.querySelector("#register-year-filter"),
    author: document.querySelector("#register-author-filter"),
    venue: document.querySelector("#register-venue-filter"),
    review: document.querySelector("#register-review-filter"),
    access: document.querySelector("#register-access-filter"),
    sort: document.querySelector("#register-sort-order"),
  };

  const reviewLabels = {
    pending: "Ammissibilità da valutare",
    needs_full_text: "Testo da esaminare",
    screened_eligible_core: "Valutato: core",
    screened_eligible_contextual: "Valutato: contestuale",
    screened_not_eligible: "Escluso",
    duplicate_confirmed: "Duplicato confermato",
    screened_not_academic: "Non accademico",
    screened_not_retrievable: "Non reperibile",
  };
  const accessLabels = {
    unknown: "Accesso da verificare",
    verification_pending: "Verifica accesso pendente",
    verified_open: "OA verificato",
    not_open: "Non open access",
  };

  const state = {
    query: "",
    year: "all",
    author: "all",
    venue: "all",
    review: "all",
    access: "all",
    sort: "newest",
  };
  let records = [];
  let processing = null;
  let workspace = null, comparison = null, catalogue = null;
  let currentPage = 1;
  let pageSize = 25;
  let searchTimer = null;
  document.querySelectorAll('form[role="search"]').forEach(form => form.addEventListener('submit', event => event.preventDefault()));

  const el = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };

  function splitAuthors(value) {
    return String(value || "")
      .split(";")
      .map((author) => author.trim())
      .filter(Boolean);
  }

  function addOption(select, value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
  }

  function populateFilters() {
    const years = [...new Set(records.map((record) => record.year).filter(Boolean))].sort((a, b) => b - a);
    years.forEach((year) => addOption(elements.year, String(year), String(year)));

    const authors = [...new Set(records.flatMap((record) => splitAuthors(record.authors)))].sort((a, b) => a.localeCompare(b, "it"));
    authors.forEach((author) => addOption(elements.author, author, author));

    const venues = [...new Set(records.map((record) => String(record.venue || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
    venues.forEach((venue) => addOption(elements.venue, venue, venue));

    const reviewStates = [...new Set(records.map((record) => record.reviewStatus).filter(Boolean))].sort();
    reviewStates.forEach((value) => addOption(elements.review, value, reviewLabels[value] || value));

    const accessStates = [...new Set(records.map((record) => record.accessStatus).filter(Boolean))].sort();
    accessStates.forEach((value) => addOption(elements.access, value, accessLabels[value] || value));
  }

  function filteredRecords(skip) {
    const found = records.filter((record) => {
      return (
        (!catalogue || catalogue.accepts(record)) &&
        globalThis.CILEWorkspace.searchMatches(record,state.query) &&
        (skip === "year" || state.year === "all" || String(record.year) === state.year) &&
        (state.author === "all" || splitAuthors(record.authors).includes(state.author)) &&
        (state.venue === "all" || String(record.venue || "").trim() === state.venue) &&
        (state.review === "all" || record.reviewStatus === state.review) &&
        (state.access === "all" || record.accessStatus === state.access) &&
        (!processing || (skip==='taxonomy' ? processing.matchesAnalysis(record) : processing.matches(record)))
      );
    });

    return found.sort((a, b) => {
      if (state.sort === "title") return String(a.title || "").localeCompare(String(b.title || ""), "it");
      const direction = state.sort === "oldest" ? 1 : -1;
      return ((Number(a.year) || 0) - (Number(b.year) || 0)) * direction || String(a.title || "").localeCompare(String(b.title || ""), "it");
    });
  }

  const dialog = document.createElement("dialog");
  dialog.className = "paper-sheet";
  dialog.setAttribute("aria-labelledby", "paper-sheet-title");
  document.body.append(dialog);
  let opener = null, openedRecordId = null;
  let sheetSequence = 0, sheetLifetime;
  dialog.addEventListener('click', event => {
    const box=dialog.getBoundingClientRect();
    if(event.target===dialog&&(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)) dialog.close();
  });
  dialog.addEventListener("close", () => {
    sheetLifetime?.abort();
    globalThis.CILEReader?.close();
    workspace?.sheetClosed();
    const target=opener?.isConnected?opener:[...list.querySelectorAll("button[data-record-id]")].find(button=>button.dataset.recordId===openedRecordId);
    (target || elements.search).focus();
  });

  function openSheet(record, button, readPdf=false) {
    sheetLifetime?.abort();
    if(!document.getElementById('sheet-layout-style')){
      const style=document.createElement('link');
      style.id='sheet-layout-style';style.rel='stylesheet';style.href='./sheet-layout.css?v=1';
      document.head.append(style);
    }
    sheetLifetime=new AbortController();
    globalThis.CILEReader?.close();
    opener = button;openedRecordId=record.id;
    const sequence = ++sheetSequence;
    dialog.replaceChildren();
    const bar = el("div");
    bar.className = "paper-sheet-bar";
    bar.append(el("span", "Scheda di ricerca"));
    const close = el("button", "Chiudi ×");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    bar.append(close);
    const body = el("div");
    body.className = "paper-sheet-body";
    const title = el("h2", record.title);
    title.id = "paper-sheet-title";
    title.tabIndex = -1;
    body.append(title);
    const citation=el('p',[record.authors,record.year,record.venue].filter(Boolean).join(' · ')); citation.className='sheet-citation'; body.append(citation);
    const boundary=el('p',(reviewLabels[record.reviewStatus]||'Da verificare')+' · La registrazione è distinta dall’inclusione nel corpus.'); boundary.className='sheet-boundary'; body.append(boundary);
    const metadata = el("dl");
    for (const [label, value] of [
      ["Autori", record.authors], ["Anno", record.year], ["Rivista / sede", record.venue],
      ["DOI", record.doi], ["Identificativo", record.id],
      ["Registrato il", record.registeredAt],
      ["Stato della revisione", reviewLabels[record.reviewStatus] || record.reviewStatus],
      ["Verifica dei metadati", record.metadataStatus === "metadata_verified" ? "Verificati" : "Da verificare"],
      ["Accesso all’acquisizione", accessLabels[record.accessStatus] || "Da verificare"],
      ["Etichetta assegnata", record.topicCode],
    ]) {
      metadata.append(el("dt", label), el("dd", value || "Non disponibile"));
    }
    const support = el("section", "Caricamento dei dati arricchiti…");
    support.setAttribute("aria-live", "polite");
    const research = el("section", "Apri la sezione per consultare le analisi.");
    research.setAttribute("aria-live", "polite");
    research.className = "paper-research";
    support.className='paper-support';
    const provenance=el('details');provenance.className='sheet-provenance';provenance.append(el('summary','Identità bibliografica, stati e fonti del registro'),metadata);
    const notes = el('section', 'Apri la sezione per consultare le note.');
    notes.className = 'paper-annotations';
    notes.setAttribute('data-annotation-panel', record.id);
    notes.setAttribute('aria-live', 'polite');
    const reader=globalThis.CILEReader?.controls(dialog,record);
    if(reader){
      if(catalogue)reader.bar.append(catalogue.marker(record,true));
      body.append(reader.bar);
    }
    body.append(support);
    const orientation = el('section');
    orientation.className = 'paper-taxonomy';
    orientation.setAttribute('aria-live','polite');
    if(processing?.taxonomy)processing.taxonomy.sheet(orientation,record);
    else orientation.textContent = 'Tassonomia automatica non disponibile.';
    function fold(label,section) {
      const group=el('details');group.className='sheet-fold';
      group.append(el('summary',label),section);
      return group;
    }
    const noteGroup=fold('Note di lettura',notes);
    const researchGroup=fold('Analisi dettagliata, PDF conservati e bibliografia',research);
    body.append(fold('Tassonomia automatica',orientation),noteGroup,researchGroup,provenance);
    provenance.append(el("h3", "Fonti registrate all’acquisizione"));
    for (const [index, url] of (record.sourceLinks || []).entries()) {
      try {
        const parsed = new URL(url);
        if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) continue;
        const link = el("a", `Fonte ${index + 1} · ${parsed.hostname}`);
        link.href = parsed.href;
        link.rel = "noreferrer";
        const line = el("p"); line.append(link); provenance.append(line);
      } catch (_) { /* Invalid source URLs are never rendered. */ }
    }

    dialog.append(bar, body);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    workspace?.sheetOpened(record);
    title.focus({preventScroll:true});
    const isCurrent = () => dialog.open && sequence === sheetSequence;
    // A later click takes priority over a pending quick-open from the register.
    if(readPdf)for(const event of ['pointerdown','keydown'])dialog.addEventListener(event,()=>{readPdf=false;},{once:true,signal:sheetLifetime.signal});
    function onExpand(group,load) {
      group.dataset.deferred='true';
      function once() {
        if (!group.open || !isCurrent()) return;
        delete group.dataset.deferred;
        group.removeEventListener('toggle',once);
        load().finally(()=>{if(isCurrent())workspace?.sheetUpdated();});
      }
      group.addEventListener('toggle',once);
    }
    onExpand(noteGroup,async()=>{
      if(globalThis.CILEManualResearch)await globalThis.CILEManualResearch.load(notes,record,isCurrent);
      else notes.textContent="Le note di lettura non sono disponibili. Ricarica la pagina per riprovare.";
    });
    onExpand(researchGroup,async()=>{
      research.textContent='Caricamento delle analisi…';
      try {
        await import("./paper-sheet-research.js?v=review-20261212");
        if(isCurrent())await globalThis.CILEPaperResearch.load(research, record, isCurrent);
      } catch {
        if(isCurrent())research.textContent="Impossibile caricare le analisi. Riprova riaprendo la scheda.";
      }
    });
    import("./paper-sheet-support.js?v=frontend-20260917")
      .then(() => globalThis.CILEPaperSheetSupport.load(support, record, isCurrent))
      .then(fresh => {
        if (isCurrent()) {
          processing?.taxonomy?.sheet(orientation,record,fresh || null);
          reader?.refresh(fresh,readPdf);
        }
      })
      .catch(() => {
        if (isCurrent()) {
          processing?.taxonomy?.sheet(orientation,record,null);
          support.textContent = "Il pannello dei dati arricchiti non è disponibile. Ricarica la pagina; non è una conferma dell’assenza dell’abstract.";
        }
      }).finally(() => { if(isCurrent())workspace?.sheetUpdated(); });
  }

  const pager=document.createElement('div');pager.className='register-pagination';pager.setAttribute('role','group');pager.setAttribute('aria-label','Paginazione del registro');pager.hidden=true;
  const pageStatus=el('span');pageStatus.id='register-page-status';pageStatus.setAttribute('aria-live','polite');
  const previous=el('button','← Precedente'),next=el('button','Successiva →');previous.type=next.type='button';
  const sizeLabel=el('label','Per pagina '),sizeSelect=document.createElement('select');sizeSelect.id='register-page-size';
  for(const value of [25,50,100])addOption(sizeSelect,String(value),String(value));sizeLabel.append(sizeSelect);
  pager.append(pageStatus,sizeLabel,previous,next);list.closest('.table-scroll').after(pager);
  function changePage(delta){currentPage=globalThis.CILEPaperProcessing.pageRecords(filteredRecords(),currentPage,pageSize).page+delta;render();count.scrollIntoView({block:'nearest'});}
  previous.addEventListener('click',()=>changePage(-1));next.addEventListener('click',()=>changePage(1));
  sizeSelect.addEventListener('change',()=>{pageSize=Number(sizeSelect.value);currentPage=1;render();});
  controls.addEventListener('change',event=>{if(event.target.tagName==='SELECT'){currentPage=1;render();}});

  function render() {
    const found = filteredRecords();
    const page=globalThis.CILEPaperProcessing.pageRecords(found,currentPage,pageSize);
    if(!processing?.taxonomy?.pending())currentPage=page.page;
    const {pages,start,rows:visible}=page;
    const filterStatus=processing?.filterStatus()||'ready';
    count.textContent=['idle','loading','error'].includes(filterStatus)?(processing?.emptyMessage()||'Caricamento dei dati…'):
      `${found.length}${found.length===records.length?' paper nel registro':' risultati su '+records.length}${filterStatus==='partial'?' · dati parziali':''}`;
    pageStatus.textContent=found.length?`${start+1}–${start+visible.length} di ${found.length} · Pagina ${page.page} di ${pages}`:'Nessun risultato';
    previous.disabled=page.page===1;next.disabled=page.page===pages;pager.hidden=found.length===0;
    const active=document.getElementById('register-active-filters');
    if(active){const n=[...controls.querySelectorAll('.register-filter-grid select')].filter(select=>select.value!=='all').length;active.textContent=n?` · ${n}`:'';}
    // An index page can arrive while somebody is navigating by keyboard.
    // Keep focus on the same action if that record is still visible.
    const focused=list.contains(document.activeElement)?document.activeElement:null;
    const focusID=focused?.closest('tr')?.querySelector('[data-record-id]')?.dataset.recordId;
    const oldAction=focused?.classList.contains('paper-title')?'.paper-title':
      focused?.classList.contains('save-paper')?'.save-paper':
      focused?.classList.contains('pick-paper')?'.pick-paper':'.read-paper,.read-pdf';
    const fragment=document.createDocumentFragment();
    for (const record of visible) {
      const row = document.createElement('tr');
      const citation = document.createElement('td');citation.className='register-citation';
      const open = el('button',record.title);open.className='paper-title';open.type='button';
      open.dataset.recordId=record.id;open.setAttribute('aria-haspopup','dialog');open.setAttribute('aria-label','Apri scheda: '+record.title);
      open.addEventListener('click',()=>openSheet(record,open));
      row.addEventListener('dblclick',event=>{if(!event.target.closest('a, button'))openSheet(record,open);});
      citation.append(open,el('p',[record.authors,record.venue].filter(Boolean).join(' · ')||'Metadati da completare'));
      const hint=processing?.taxonomy?.description(record);
      const status=processing?.describe(record);
      const tags=[hint,status,record.reviewStatus!=='pending' && reviewLabels[record.reviewStatus]].filter(Boolean);
      if(tags.length)citation.append(el('small',tags.join(' · ')));
      const links=el('td');
      const pdf=processing?.pdf(record);
      const action=el('button',pdf?'Sfoglia PDF':'Scheda →');
      action.type='button'; action.className=pdf?'read-pdf':'read-paper';
      action.setAttribute('aria-haspopup','dialog');
      action.setAttribute('aria-label',(pdf?'Sfoglia PDF · ':'Apri scheda · ')+record.title);
      action.addEventListener('click',()=>openSheet(record,action,Boolean(pdf)));
      if(catalogue)links.append(catalogue.marker(record));
      links.append(action);
      if(comparison)links.append(comparison.choice(record));
      row.append(el('td',record.year||'—'),citation,links);fragment.append(row);
    }
    if(!found.length){
      const row=document.createElement('tr'),cell=el('td',catalogue?.empty()||processing?.emptyMessage()||(records.length?'Nessun record corrisponde ai filtri correnti. Azzera i filtri per tornare al registro.':'Nessun lavoro ancora registrato.'));
      cell.colSpan=3;cell.className='register-empty';row.append(cell);fragment.append(row);
    }
    list.replaceChildren(fragment);list.setAttribute('aria-busy','false');
    if(focusID){
      const target=[...list.querySelectorAll('[data-record-id]')].find(n=>n.dataset.recordId===focusID);
      target?.closest('tr')?.querySelector(oldAction)?.focus({preventScroll:true});
    }
    if (dialog.open && processing?.taxonomy) {
      const current = records.find(record => record.id === openedRecordId);
      const section = document.querySelector('.paper-taxonomy');
      if(current && section)processing.taxonomy.sheet(section,current);
    }
    catalogue?.update(found,processing,filterStatus);
    workspace?.refreshFilters();
    workspace?.refreshResults();
  }

  elements.search.addEventListener("input", (event) => { state.query = event.target.value; currentPage=1; clearTimeout(searchTimer); searchTimer=setTimeout(render,120); });
  elements.year.addEventListener("change", (event) => { state.year = event.target.value; render(); });
  elements.author.addEventListener("change", (event) => { state.author = event.target.value; render(); });
  elements.venue.addEventListener("change", (event) => { state.venue = event.target.value; render(); });
  elements.review.addEventListener("change", (event) => { state.review = event.target.value; render(); });
  elements.access.addEventListener("change", (event) => { state.access = event.target.value; render(); });
  elements.sort.addEventListener("change", (event) => { state.sort = event.target.value; render(); });
  controls.addEventListener("reset", () => {
    if(catalogue)catalogue.saved=false;
    window.setTimeout(() => {
      clearTimeout(searchTimer);currentPage=1;
      Object.assign(state, { query: "", year: "all", author: "all", venue: "all", review: "all", access: "all", sort: "newest" });
      render();
    });
  });

  function connectWorkspace() {
    if(!globalThis.CILEWorkspace)return;
    const openPaper=record=>openSheet(record,null);
    if(globalThis.CILEReadingList?.bookmarks && document.getElementById('reading-list'))
      catalogue=globalThis.CILECatalogue?.mount({records,filtered:filteredRecords,render});
    comparison=globalThis.CILEPair?.attach({register:records,openPaper,flush:()=>workspace.beforeCompare()});
    workspace=globalThis.CILEWorkspace.attach({
      controls,pager,dialog,getRecords:()=>records,getResults:filteredRecords,
      resultScope:()=>processing?.filterStatus()==='partial'?' · dati parziali':'',
      revealPaper:id=>{
        const index=filteredRecords().findIndex(record=>record.id===id);
        if(index>=0){currentPage=Math.floor(index/pageSize)+1;render();}
        const target=[...list.querySelectorAll('button[data-record-id]')].find(button=>button.dataset.recordId===id);
        (target||elements.search).focus({preventScroll:true});
        target?.scrollIntoView({block:'nearest'});
      },
      getState:()=>({...state,saved:catalogue?.saved?'1':undefined,page:currentPage,size:pageSize,
        content:document.getElementById('register-processing-filter')?.value||'all',
        taxonomy:document.getElementById('register-taxonomy-filter')?.value||'all',
        category:document.getElementById('register-framework-filter')?.value||'all'}),
      applyState:view=>{
        clearTimeout(searchTimer);
        const ignored=[];
        if(catalogue)catalogue.saved=view.saved==='1';
        state.query=view.query;elements.search.value=view.query;
        for(const key of ['year','author','venue','review','access','sort']) {
          const fallback=key==='sort'?'newest':'all',select=elements[key];
          const valid=[...select.options].some(option=>option.value===view[key]);
          state[key]=valid?view[key]:fallback;select.value=state[key];
          if(!valid)ignored.push(key);
        }
        for(const [key,id] of [['content','register-processing-filter'],['category','register-framework-filter'],['taxonomy','register-taxonomy-filter']]) {
          const select=document.getElementById(id);
          const value=view[key]||'all';
          const valid=select && [...select.options].some(option=>option.value===value);
          if(select)select.value=valid?value:'all';
          if(!valid && value!=='all')ignored.push(key);
        }
        document.getElementById('register-processing-filter')?.dispatchEvent(new Event('change',{bubbles:true}));
        currentPage=view.page;pageSize=view.size;sizeSelect.value=String(pageSize);
        render();return ignored;
      },
      openPaper,restorePair:value=>comparison?.restore(value),
    });
    if(catalogue)document.getElementById('reading-list').addEventListener('click',event=>{
      if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      event.preventDefault();
      workspace.beforeCompare();
      const url=globalThis.CILEWorkspace.viewURL(location.href,catalogue.saved?{}:{saved:'1'});
      history.pushState({},'',url);
      workspace.restore();
      elements.search.focus({preventScroll:true});
      window.scrollTo(0,0);
    });
  }

  fetch("./data/paper-register.json", { cache: "no-store" })
    .then((response) => {
      if (!response.ok) throw new Error("register unavailable");
      return response.json();
    })
    .then((payload) => {
      if(payload.schemaVersion!==1||!Array.isArray(payload.records))throw Error("invalid_register");
      const ids=new Set();
      for(const record of payload.records){
        if(!record||typeof record.id!=="string"||!record.id||ids.has(record.id)||typeof record.title!=="string"||!Array.isArray(record.sourceLinks))throw Error("invalid_register_identity");
        ids.add(record.id);
      }
      records = payload.records;
      const total=document.getElementById('register-total-count'),verified=document.getElementById('register-metadata-count');
      if(total)total.textContent=String(records.length);
      if(verified)verified.textContent=String(records.filter(record=>record.metadataStatus==='metadata_verified').length);
      populateFilters();
      render();
      Promise.all([import("./paper-sheet-support.js?v=frontend-20260917"), import("./paper-sheet-research.js?v=review-20261212")])
        .then(() => {
          processing = globalThis.CILEPaperProcessing.mount({
            controls, records, onChange: render,
            selectSupport: globalThis.CILEPaperSheetSupport.selectRecord,
            selectResearch: globalThis.CILEPaperResearch.selectRecord,
          });
          render();
        })
        .catch(() => {
          count.after(el("p", "Il filtro di elaborazione non è disponibile. Questo non significa che i paper non siano stati analizzati."));
        }).finally(connectWorkspace);
    })
    .catch(() => {
      list.replaceChildren();list.setAttribute("aria-busy","false");pager.hidden=true;
      count.textContent = "Impossibile aggiornare il registro. Riprova o consulta il database.";
      const fallback=el("a","Apri il database"); fallback.href="./database.html"; count.after(fallback);
      Object.values(elements).forEach((element) => { if (element) element.disabled = true; });
    });
})();
