"use strict";
(() => {
  const $ = id => document.getElementById(id);
  let targets = [], generation = 0, documentUrl = null;
  function clearDocument(){if(documentUrl){URL.revokeObjectURL(documentUrl);documentUrl=null}}
  const el = (tag,text) => { const n=document.createElement(tag); if(text!==undefined)n.textContent=String(text);return n; };
  function message(text) { $("enrich-status").textContent=text; }
  async function api(path) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch('/api/paper-enrichment/'+path,{signal:controller.signal,headers:{Authorization:'Bearer '+(sessionStorage.getItem('criminal-infiltration-curator-session')||'')}});
      const data=await response.json();if(!response.ok)throw Error(data.error_code||data.error?.code||'HTTP '+response.status);return data;
    }finally{clearTimeout(timer);}
  }
  function table(parent,rows,fields) {
    if(!rows.length){parent.append(el('p','Nessun elemento registrato.'));return;}
    const t=el('table'),head=el('tr');for(const f of fields)head.append(el('th',f));t.append(head);
    for(const row of rows){const tr=el('tr');for(const f of fields)tr.append(el('td',row[f]??'—'));t.append(tr);}parent.append(t);
  }
  function fieldsFor(rows){
    const out=[];for(const row of rows||[]){if(!row||typeof row!=='object'||Array.isArray(row))continue;for(const key of Object.keys(row)){if(!out.includes(key))out.push(key);if(out.length>=16)return out;}}return out;
  }
  function dynamicTable(parent,rows,label) {
    const wrap=el('details'),summary=el('summary',label+' · '+(rows?.length||0));wrap.append(summary);
    if(!rows?.length){wrap.append(el('p','Nessuna riga conservata.'));parent.append(wrap);return;}
    const fields=fieldsFor(rows),t=el('table'),head=el('tr');for(const f of fields)head.append(el('th',f));t.append(head);
    for(const row of rows){const tr=el('tr');for(const f of fields){const value=row[f];tr.append(el('td',value&&typeof value==='object'?JSON.stringify(value):value??'—'));}t.append(tr);}wrap.append(t);parent.append(wrap);
  }
  function rawDetails(parent,label,value) {
    const d=el('details'),h=el('summary',label),pre=el('pre',JSON.stringify(value,null,2));d.append(h,pre);parent.append(d);return d;
  }
  const classes = {
    aetiology:'Eziologia', diagnosis:'Diagnosi', screening:'Screening',
    therapy:'Terapia', prognosis:'Prognosi', prevention:'Prevenzione',
  };
  const taxonomyStates = {
    auto_final:'Classificazione automatica definitiva dopo accordo calibrato.',
    corrected:'Classificazione corretta dal curatore.',
    pending_calibration:'In attesa di calibrazione. La classificazione automatica definitiva è disattivata.',
    exception:'Nessuna classe definitiva. Le verifiche automatiche non permettono di assegnarla.',
    stale:'La versione è cambiata. Occorre una nuova classificazione.',
    unavailable:'Classificazione non disponibile.',
    suspended:'Classificazione sospesa dal curatore.',
  };
  const knownClass = code => typeof code==='string' && Object.hasOwn(classes,code);
  const validClasses = ({primary,secondary}) => Array.isArray(secondary) &&
    (primary===null ? !secondary.length : knownClass(primary) && secondary.every(knownClass) &&
      new Set([primary,...secondary]).size===secondary.length+1);
  const finalClass = status => status==='auto_final'||status==='corrected';
  const labels = ({primary,secondary}) => classes[primary]+
    (secondary.length?' · Secondarie · '+secondary.map(code=>classes[code]).join(', '):'');
  const matchesClasses = (a,b) => a.primary===b.primary && a.secondary.length===b.secondary.length &&
    b.secondary.every(code=>a.secondary.includes(code));
  function verifyTaxonomy(state,id) {
    if(state?.candidate_id!==id || typeof state.status!=='string' || !Object.hasOwn(taxonomyStates,state.status) ||
       typeof state.can_correct!=='boolean' || typeof state.revision!=='string' || !/^[a-f0-9]{64}$/.test(state.revision) ||
       !validClasses(state) || (finalClass(state.status) && !state.primary) ||
       (['suspended','exception'].includes(state.status) && state.primary!==null) || !Array.isArray(state.history) ||
       !state.history.every(row=>row && validClasses(row) && ['correct','suspend'].includes(row.action) &&
         (row.action==='correct')===Boolean(row.primary) && typeof row.reason==='string' &&
         typeof row.at==='string' && Number.isFinite(Date.parse(row.at)))) throw Error('taxonomy_invalid');
    return state;
  }
  // Only the authenticated curator origin can read or change private corrections.
  async function taxonomyRequest(id,body) {
    const token=sessionStorage.getItem('criminal-infiltration-curator-session');
    const csrf=sessionStorage.getItem('criminal-infiltration-curator-csrf');
    if(!token || (body && !csrf)) throw Error('taxonomy_session');
    const headers={Authorization:'Bearer '+token};
    if(body)Object.assign(headers,{'X-CSRF-Token':csrf,'Content-Type':'application/json'});
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch('/api/paper-enrichment/taxonomy?id='+encodeURIComponent(id),{
        method:body?'POST':'GET',headers,signal:controller.signal,body:body?JSON.stringify(body):undefined,
        mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      });
      if(!response.ok)throw Error(response.status===409?'taxonomy_changed':'taxonomy_request_failed');
      return verifyTaxonomy(await response.json(),id);
    } finally {clearTimeout(timer);}
  }
  // Keep the correction action separate from the read-only provenance viewer.
  async function renderTaxonomy(pane,target,serial) {
    const section=el('section'),panel=el('div'),status=el('p','Verifica della classificazione…');
    section.id='enrich-taxonomy';
    status.setAttribute('role','status');
    section.append(el('h2','Classificazione del contributo'),panel,status);
    pane.append(section);
    const id=target.record_id;
    function show(state) {
      panel.replaceChildren(el('p',taxonomyStates[state.status]));
      if(finalClass(state.status))panel.append(el('strong','Classe principale · '+labels(state)));
      panel.append(el('p','La classificazione riguarda il contributo del paper. Ammissibilità, validazione scientifica e pubblicazione restano decisioni separate.'));
      if(state.history.length) {
        const history=el('details');
        history.append(el('summary','Storico privato · '+state.history.length));
        for(const row of state.history) {
          history.append(el('h3',row.action==='suspend'?'Sospensione':'Correzione · '+labels(row)),
            el('p',new Date(row.at).toLocaleString('it-IT')),el('p',row.reason));
        }
        panel.append(history);
      }
      if(!state.can_correct || !(finalClass(state.status)||['suspended','exception'].includes(state.status)))return;
      if(!sessionStorage.getItem('criminal-infiltration-curator-csrf')) {
        panel.append(el('p','Per modificare la classe, accedi di nuovo dalla console curatoriale.'));
        return;
      }
      const editor=el('details'),fields=el('div'),primary=el('select'),secondary=el('fieldset');
      fields.className='v2-form';
      editor.open=state.status==='exception';
      if(editor.open)fields.append(el('p',state.history.length
        ?'Controlla lo storico e le evidenze aggiornate prima di riassegnare la classe.'
        :'Le valutazioni divergono. Esamina le evidenze prima di scegliere una classe.'));
      editor.append(el('summary',editor.open?'Risolvi il caso o sospendi la classificazione':
        state.status==='suspended'?'Assegna una nuova classe':'Correggi o sospendi'),fields);
      const label=el('label','Classe principale '),placeholder=el('option','Seleziona una classe');
      placeholder.value='';primary.append(placeholder);label.append(primary);
      secondary.append(el('legend','Classi secondarie facoltative'));
      const checks=Object.entries(classes).map(([code,text])=>{
        const option=el('option',text),item=el('label'),check=el('input');
        option.value=code;primary.append(option);
        check.type='checkbox';check.value=code;check.checked=state.secondary.includes(code);
        item.append(check,el('span',' '+text));secondary.append(item);
        return check;
      });
      primary.value=state.primary||'';
      const sync=()=>{for(const check of checks){check.disabled=check.value===primary.value;if(check.disabled)check.checked=false;}};
      primary.addEventListener('change',sync);sync();
      const reasonLabel=el('label','Motivazione privata (5–400 caratteri)'),reason=el('textarea');
      reason.maxLength=400;reason.autocomplete='off';reasonLabel.append(reason);
      const actions=el('div');actions.className='v2-actions';
      fields.append(label,secondary,reasonLabel,actions);panel.append(editor);
      let submitted=false;
      function actionButton(action,text) {
        const button=el('button',text);button.type='button';actions.append(button);
        button.addEventListener('click',async()=>{
          if(submitted||serial!==generation)return;
          const suspend=action==='suspend';
          const body={revision:state.revision,action,primary:suspend?null:primary.value,
            secondary:suspend?[]:checks.filter(c=>c.checked).map(c=>c.value),reason:reason.value.trim()};
          if(!validClasses(body)) { status.textContent='Scegli una classe principale distinta dalle secondarie.';return; }
          if(!suspend && matchesClasses(state,body)) { status.textContent='La classificazione è già quella indicata.';return; }
          if(body.reason.length<5 || body.reason.length>400) { status.textContent='Inserisci una motivazione da 5 a 400 caratteri.';return; }
          if(/[\u0000-\u001f\u007f]|\bBearer\s|gh[pousr]_|github_pat_|sk-(?:proj-)?[A-Za-z0-9_-]{12,}/i.test(body.reason)) {
            status.textContent='Scrivi la motivazione su una sola riga, senza credenziali o token.';return;
          }
          const question=suspend?'Sospendere la classificazione e nasconderla sul sito?':
            'Confermi la classificazione «'+labels(body)+'» per la scheda pubblica?';
          if(!window.confirm(question+'\n'+id+'\nLa motivazione sarà conservata nello storico privato.'))return;
          submitted=true;
          for(const node of [primary,reason,...checks,...actions.children])node.disabled=true;
          status.textContent='Salvataggio e verifica della versione…';
          try {
            const receipt=await taxonomyRequest(id,body);
            const current=await taxonomyRequest(id);
            if(serial!==generation)return;
            const latest=current.history.at(-1);
            if(receipt.revision===state.revision || receipt.revision!==current.revision ||
               receipt.status!==(suspend?'suspended':'corrected') || current.status!==receipt.status ||
               !matchesClasses(receipt,body) || !matchesClasses(current,body) ||
               current.history.length!==state.history.length+1 || latest?.action!==action ||
               latest.reason!==body.reason || !matchesClasses(latest,body))
              throw Error('taxonomy_changed');
            show(current);
            status.textContent=suspend?'Sospensione registrata e verificata.':'Correzione registrata e verificata.';
          } catch(error) {
            if(serial!==generation)return;
            panel.replaceChildren();
            status.textContent=error.message==='taxonomy_changed'
              ?'Versione diversa da quella attesa. Riapri il paper per verificare lo stato corrente.'
              :'Salvataggio non verificato. Riapri il paper e controlla lo storico prima di intervenire.';
          }
        });
      }
      actionButton('correct','Salva classificazione');
      if(state.status!=='suspended')actionButton('suspend','Sospendi classificazione');
    }
    try {
      if(typeof id!=='string' || !/^CAND-[A-Za-z0-9-]{1,100}$/.test(id) || JSON.parse(target.record_json).id!==id ||
          target.record_namespace!=='candidate')throw Error('taxonomy_target');
      const state=await taxonomyRequest(id);
      if(serial!==generation)return;
      show(state);status.textContent='';
    } catch {
      if(serial!==generation)return;
      panel.replaceChildren();status.textContent='Classificazione non verificabile. Riapri il paper per riprovare.';
    }
  }
  async function renderPrivateProvenance(pane,id,serial) {
    const section=el('section');section.className='full-provenance';section.append(el('h2','Trasparenza completa · archivio privato'));
    section.append(el('p','Vista autenticata e read-only di ciò che il sistema ha conservato o eseguito per questo CandidateRecord. Nessun elemento in questa sezione equivale a una decisione scientifica.'));
    const globalLink=el('a','Apri l’archivio globale di tutte le annotazioni private');globalLink.href='/enrichment.html#annotation-archive';section.append(globalLink);
    const status=el('p','Caricamento della provenienza privata…');section.append(status);pane.append(section);
    try{
      const data=await api('provenance?id='+encodeURIComponent(id));if(serial!==generation)return;
      status.textContent='Provenienza privata caricata. Le assenze restano assenze registrate, non zeri.';
      rawDetails(section,'Target corrente',data.target);
      dynamicTable(section,data.inputs,'Input/versioni osservate');
      dynamicTable(section,data.jobs,'Job pianificati o eseguiti');
      dynamicTable(section,data.attempts,'Tentativi effettivi');
      dynamicTable(section,data.runs,'Run collegate');
      dynamicTable(section,data.sources,'Fonti conservate · metadati e storage');
      dynamicTable(section,data.proposals,'Proposte di estrazione · payload originali');
      dynamicTable(section,data.citation_coverage,'Copertura citazioni');
      dynamicTable(section,data.citation_counts,'Conteggi citazioni');
      dynamicTable(section,data.documents,'Documenti conservati');
      dynamicTable(section,data.bibliography,'Snapshot bibliografici');
      dynamicTable(section,data.adjudication,'Receipt di adjudication');
      dynamicTable(section,data.calibration,'Receipt di calibrazione');
      const annotations=el('details'),annotationSummary=el('summary','Annotazioni private · '+(data.annotations?.length||0));annotations.append(annotationSummary);
      if(!data.annotations?.length)annotations.append(el('p','Nessuna annotazione privata candidate-bound è conservata per questo paper.'));
      for(const a of data.annotations||[]){
        const card=el('section');card.append(el('h3','Annotazione · '+a.annotation_id),el('p','binding='+a.binding_state+' · head='+String(a.head_state||'—')+' · versione='+String(a.record_version||'—')+' · importata '+a.imported_at));
        rawDetails(card,'Grafo parsato',a.graph);dynamicTable(card,a.events,'Eventi di revisione');rawDetails(card,'Receipt di integrità',a.receipt);
        const original=el('div'),button=el('button','Apri originale conservato');button.type='button';
        button.addEventListener('click',async()=>{button.disabled=true;try{const detail=await api('annotation?id='+encodeURIComponent(id)+'&annotation='+encodeURIComponent(a.annotation_id));if(serial!==generation)return;original.replaceChildren();rawDetails(original,'Commento originale conservato',detail.source);rawDetails(original,'Issue padre conservata',detail.issue);rawDetails(original,'Head corrente',detail.head);dynamicTable(original,detail.events,'Storia eventi');original.append(el('p',detail.transparency_note||''));}catch(e){message(e.message)}finally{button.disabled=false}});
        card.append(button,original);annotations.append(card);
      }
      section.append(annotations);
      rawDetails(section,'Envelope completo restituito dal backend',data);
    }catch(e){status.textContent='Provenienza privata non verificabile: '+e.message;}
  }
  async function renderGlobalAnnotationArchive(pane,serial) {
    const section=el('section');section.id='annotation-archive';section.className='full-provenance';
    section.append(el('h2','Archivio globale annotazioni private'));
    const status=el('p','Caricamento dell’archivio completo…'),filter=el('input');filter.type='search';filter.placeholder='Filtra CandidateRecord, stato, URL o annotation ID';filter.autocomplete='off';
    const tableWrap=el('div'),detail=el('div');section.append(status,filter,tableWrap,detail);pane.append(section);
    try{
      const data=await api('annotation-archive');if(serial!==generation)return;
      status.textContent='Totale '+data.total+' · candidate-bound '+data.counts.candidate_bound+' · unresolved '+data.counts.unresolved+' · conflict '+data.counts.conflict+' · unregistered '+data.counts.unregistered+'.';
      const render=()=>{
        const q=filter.value.trim().toLowerCase(),rows=(data.annotations||[]).filter(a=>!q||JSON.stringify(a).toLowerCase().includes(q));
        const t=el('table'),head=el('tr');for(const h of ['candidate_id','binding_state','source_created_at','annotation_id','head_state','source_url','azione'])head.append(el('th',h));t.append(head);
        for(const a of rows){const tr=el('tr');
          for(const key of ['candidate_id','binding_state','source_created_at','annotation_id','head_state','source_url'])tr.append(el('td',a[key]??'—'));
          const td=el('td'),button=el('button','Apri');button.type='button';button.addEventListener('click',async()=>{
            button.disabled=true;detail.replaceChildren(el('p','Caricamento originale…'));
            try{const d=await api('annotation-global?annotation='+encodeURIComponent(a.annotation_id));if(serial!==generation)return;detail.replaceChildren(el('h3','Annotazione '+a.annotation_id));rawDetails(detail,'Commento originale conservato',d.source);rawDetails(detail,'Issue padre conservata',d.issue);rawDetails(detail,'Grafo parsato',d.graph);rawDetails(detail,'Receipt di integrità',d.receipt);rawDetails(detail,'Head corrente',d.head);dynamicTable(detail,d.events,'Storia eventi');detail.append(el('p',d.transparency_note||''));}
            catch(e){detail.replaceChildren(el('p','Annotazione non verificabile: '+e.message));}finally{button.disabled=false}
          });td.append(button);tr.append(td);t.append(tr);}
        tableWrap.replaceChildren(el('p',rows.length+' righe visualizzate.'),t);
      };
      filter.addEventListener('input',render);render();
    }catch(e){status.textContent='Archivio globale non verificabile: '+e.message;}
  }
  function list() {
    const query=$("enrich-filter").value.toLowerCase();
    $("enrich-candidates").replaceChildren(...targets.filter(t=>t.record.title.toLowerCase().includes(query)).map(t=>{
      const b=el('button',t.record.title);b.addEventListener('click',()=>open(t.target_id));return b;
    }));
  }
  async function refresh() {
    clearDocument();const serial=++generation;
    message('Caricamento dei dati…');
    try {
      const state=await api('status');const data=await api('targets');if(serial!==generation)return;
      targets=data.targets.map(t=>({...t,record:JSON.parse(t.record_json)}));list();
      const requested=new URL(location.href).searchParams.get('candidate');
      if(requested){const selected=targets.find(t=>t.record_id===requested||t.record.id===requested);if(selected){await open(selected.target_id);return}}
      $("enrich-scope").textContent=state.enabled?'Acquisizione meccanica abilitata':'Acquisizione meccanica disabilitata';
      const pane=$("enrich-detail");pane.replaceChildren(el('h1','Stato dell’arricchimento'),el('p','Consulta le lavorazioni e le analisi già registrate. Le proposte restano distinte dalle decisioni scientifiche.'));
      if(state.scheduling){pane.append(el('h2','Iterazioni pianificate'),el('p','Slot previsti distinti dalle esecuzioni effettive. Le iterazioni in attesa non vengono cancellate.'));
        table(pane,state.scheduling.totals,['status','count']);
        table(pane,state.scheduling.iterations.map(r=>({...r,scheduled_at:new Date(r.scheduled_at).toISOString(),materialised_at:new Date(r.materialised_at).toISOString(),started_at:r.started_at?new Date(r.started_at).toISOString():'—',finished_at:r.finished_at?new Date(r.finished_at).toISOString():'—'})),['scheduled_at','materialised_at','started_at','finished_at','status','attempts','error_code']);}
      table(pane,state.jobs,['kind','status','count']);pane.append(el('h2','Ultime esecuzioni'));table(pane,state.runs,['scheduled_slot','status','selected_job_id','error_code']);
      await renderGlobalAnnotationArchive(pane,serial);if(serial!==generation)return;
      message(targets.length+' paper nel registro privato. I dati delle lavorazioni non indicano l’inclusione nel corpus.');
    }catch(e){$("enrich-detail").replaceChildren(el('h1','Accesso o configurazione richiesti'),el('p','Accedi dalla console curatoriale. Un archivio privato non disponibile resta un blocco esplicito.'));message(e.message);}
  }
  async function open(id) {
    clearDocument();const serial=++generation;
    message('Caricamento dei dati…');
    try {
      const data=await api('target?id='+encodeURIComponent(id));if(serial!==generation)return;
      const pane=$("enrich-detail");pane.replaceChildren(el('h1',JSON.parse(data.target.record_json).title),el('p','Le fonti originali e le motivazioni delle correzioni restano private.'));
      if(data.target.target_id===id)void renderTaxonomy(pane,data.target,serial);
      pane.append(el('h2','Lavorazioni'));table(pane,data.jobs,['kind','status','error_code','due_at']);
      pane.append(el('h2','Fonti'));
      for(const source of data.sources){const b=el('button',source.evidence_kind+' · '+source.provider);const text=el('pre');b.addEventListener('click',async()=>{try{const s=await api('source?id='+encodeURIComponent(id)+'&source='+encodeURIComponent(source.source_id));if(serial===generation)text.textContent=s.text;}catch(e){message(e.message);}});pane.append(b,text);}
      pane.append(el('h2','PDF conservati'));
      const documentPane=el('section');pane.append(documentPane);
      try{const listing=await api('documents?id='+encodeURIComponent(id));if(serial!==generation)return;
        if(!listing.documents.length)documentPane.append(el('p','Nessun PDF originale conservato per questa versione. Un collegamento esterno non è una copia archiviata.'));
        for(const d of listing.documents){const button=el('button','Leggi PDF · '+d.version_label+' · '+d.visibility),viewer=el('div');
          button.addEventListener('click',async()=>{button.disabled=true;try{const response=await fetch('/api/paper-enrichment/document?id='+encodeURIComponent(id)+'&document='+d.document_id,{headers:{Authorization:'Bearer '+(sessionStorage.getItem('criminal-infiltration-curator-session')||'')}});if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/pdf'))throw Error('PDF non disponibile');const blob=await response.blob();if(serial!==generation)return;clearDocument();documentUrl=URL.createObjectURL(blob);const frame=el('iframe');frame.title='PDF originale conservato';frame.src=documentUrl;frame.className='enrichment-pdf-viewer';const link=el('a','Apri il PDF conservato in una nuova scheda');link.href=documentUrl;link.target='_blank';link.rel='noopener';viewer.replaceChildren(link,frame);}catch(e){message(e.message)}finally{button.disabled=false}});
          documentPane.append(button,el('p',d.attribution+' · '+d.licence_status+' · '+d.byte_length+' byte · SHA-256 '+d.pdf_sha256),viewer);
        }
      }catch(e){documentPane.append(el('p','Stato dei PDF non verificabile: '+e.message))}
      pane.append(el('h2','Proposte di estrazione'));
      if(!data.proposals.length)pane.append(el('p','Nessuna proposta registrata per questa versione del paper.'));
      for(const p of data.proposals){
        const proposal=JSON.parse(p.payload_json),card=el('section');card.append(el('h3','Scheda proposta · '+p.created_at),el('p','Copertura della fonte: '+proposal.source_coverage+' · Proposta da revisionare scientificamente'));
        const value=f=>f?.value??'Non verificabile dalla fonte disponibile';
        const facts=['summary','research_question','contribution','infiltration_definition','infiltration_operationalisation','authors_limitations','analyst_limitations'].map(k=>({campo:k,contenuto:value(proposal[k]),stato:proposal[k]?.status,evidenze:(proposal[k]?.evidence_span_ids||[]).join(', ')}));
        table(card,facts,['campo','contenuto','stato','evidenze']);
        for(const [label,key] of [['Studi','studies'],['Dati','datasets'],['Analisi e metodi','analyses'],['Variabili','variable_uses'],['Risultati','findings']]){
          card.append(el('h4',label));for(const item of proposal[key]||[])table(card,Object.entries(item).filter(([,f])=>f&&typeof f==='object'&&!Array.isArray(f)).map(([k,f])=>({campo:k,contenuto:value(f),stato:f.status,evidenze:(f.evidence_span_ids||[]).join(', ')})),['campo','contenuto','stato','evidenze']);
          if(!(proposal[key]||[]).length)card.append(el('p','Nessun elemento estratto; non equivale ad assenza nel paper completo.'));
        }
        card.append(el('h4','Posizionamento nel framework'),el('p',(proposal.framework.primary||proposal.framework.status)+' — '+value(proposal.framework.rationale)));
        const d=el('details'),h=el('summary','Dettagli tecnici e provenienza · '+p.proposal_id),pre=el('pre',JSON.stringify(proposal,null,2));d.append(h,pre);card.append(d);pane.append(card);
      }
      await renderPrivateProvenance(pane,id,serial);if(serial!==generation)return;
      pane.append(el('h2','Relazioni di citazione'),el('p','Identificatori restituiti dal provider, non nuove pubblicazioni incluse. Ogni snapshot ha copertura separata; gli stessi collegamenti possono ricomparire in snapshot diversi.'));
      const graph=el('div'),more=el('button','Carica relazioni');let offset=0;
      more.addEventListener('click',async()=>{more.disabled=true;try{const d=await api('citations?id='+encodeURIComponent(id)+'&offset='+offset);if(serial!==generation)return;table(graph,d.edges,['direction','citing_identifier','cited_identifier','snapshot_id']);if(offset===0)table(graph,d.coverage,['direction','status','returned_count','provider_count','observed_at']);offset=d.next_offset;more.hidden=offset===null;}catch(e){message(e.message);}finally{more.disabled=false;}});pane.append(more,graph);message(data.target.record_id);
    }catch(e){message(e.message);}
  }
  window.addEventListener('pagehide',clearDocument);
  $("enrich-refresh").addEventListener('click',refresh);$("enrich-filter").addEventListener('input',list);refresh();
})();
