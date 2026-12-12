/* Country statistics share the exact selected bibliometric population.
   Read-only public projections; no private APIs or persistent parallel store. */
(() => {
  'use strict';
  const anchor=document.querySelector('#bibliometric-quality-note');
  if(!anchor)return;
  const host=document.createElement('article');host.id='study-geography';host.className='bibliometric-panel';host.setAttribute('aria-label','Paesi e territori studiati');anchor.after(host);
  const batchSize=12;
  let geo;
  async function loadGeography(){
    if(geo)return;
    await import('./paper-sheet-research.js?v=review-20261212');
    geo=globalThis.CILEPaperGeography;
    const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href='./geography.css';document.head.append(stylesheet);
  }
  const API='https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-paper-research';
  const entries=new Map(), signatures=new Map();
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
  const note=el('p'),progress=el('p'),chart=el('div'),quality=el('div'),refresh=el('button','Carica paesi studiati');
  const format=new Intl.NumberFormat('it-IT',{maximumFractionDigits:1});
  const labels={pending:'Dati non caricati',error:'Caricamento non riuscito',not_assessed:'Estrazione non ancora disponibile',not_registered:'Scheda analitica non associata',stale:'Estrazione non aggiornata',withheld:'Estrazione non pubblicabile',no_study:'Nessuno studio strutturato disponibile',not_reported:'Non riportato nella fonte consultata',not_verifiable:'Non verificabile dalla fonte consultata',not_applicable:'Non applicabile',ambiguous:'Geografia ambigua',unverified:'Geografia senza evidenza attribuita alla fonte',unresolved:'Territorio presente, paese non normalizzato',supranational:'Ambito sovranazionale senza elenco di paesi',global:'Ambito globale senza elenco di paesi',missing:'Geografia mancante',country:'Almeno un paese identificato'};
  let selected=[],active=null,revision=null,loadError=false;
  const normalDoi=value=>String(value||'').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase();
  const signature=r=>JSON.stringify([r.id,r.title,normalDoi(r.doi), [...(r.sourceLinks||[])].sort()]);
  progress.setAttribute('role','status');progress.setAttribute('aria-live','polite');
  progress.id='study-geography-status';chart.id='study-geography-chart';
  note.className='bibliometric-note';refresh.type='button';
  refresh.setAttribute('aria-describedby',progress.id);refresh.setAttribute('aria-controls',chart.id);
  host.append(el('h3','Paesi e territori studiati'),note,refresh,progress,chart,quality);
  function render(){
    const population=globalThis.CILEBibliometricState||'loading';
    const checked=selected.filter(r=>entries.has(r.id)&&entries.get(r.id).status!=='error').length;
    const pending=selected.filter(r=>!entries.has(r.id)).length;
    note.textContent='Paesi studiati nei paper. Le estrazioni sono proposte in attesa di revisione scientifica. Per le affiliazioni degli autori consulta l’atlante.';
    refresh.disabled=!!active||!selected.length||population!=='ready';
    refresh.textContent=loadError?'Riprova a caricare i paesi':!revision?'Carica paesi studiati':
      pending?'Continua il caricamento':checked<selected.length?'Riprova a caricare i paesi':'Aggiorna dati geografici';
    host.setAttribute('aria-busy',String(!!active||population==='loading'));
    chart.replaceChildren();quality.replaceChildren();
    if(population!=='ready'){progress.textContent=population==='error'?'Impossibile caricare la vista bibliografica. Ricarica la pagina.':'Caricamento dei paper della vista…';return;}
    if(!selected.length){progress.textContent='Nessun paper nella vista selezionata.';return;}
    if(active){progress.textContent='Caricamento delle informazioni geografiche…';return;}
    if(loadError){progress.textContent='Impossibile caricare i dati geografici. Riprova.';return;}
    if(!revision){progress.textContent='Dati geografici da caricare.';return;}
    if(!checked){
      progress.textContent=pending===selected.length?'Dati geografici da caricare.':'Impossibile caricare le informazioni geografiche. Riprova.';
      return;
    }
    const data=geo.aggregate(selected,entries);
    const assessed=selected.some(r=>entries.get(r.id)?.status==='available');
    const result=assessed?`${data.known} paper con almeno un paese identificato nei dati disponibili.`:
      'Nessuna analisi geografica consultabile nelle schede caricate.';
    progress.textContent=(checked<selected.length?`Dati parziali. Stato noto per ${checked} di ${selected.length} paper. `:'')+
      result+(pending===1?' Resta una scheda da caricare.':pending?` Restano ${pending} schede da caricare.`:'');
    if(!data.rows.length){
      if(assessed)chart.append(el('p','L’area studiata può essere sovranazionale o non specificata nella fonte.'));
    }
    else{
      const table=el('table'),caption=el('caption','Record per paese o territorio — conteggio multiplo, una volta per record e paese'),head=el('thead'),tr=el('tr'),body=el('tbody');
      for(const text of ['Paese / territorio e paper','Record','Quota con paese noto','Volume relativo']){const th=el('th',text);th.scope='col';tr.append(th)}
      head.append(tr);table.append(caption,head,body);
      const maximum=Math.max(...data.rows.map(r=>r.count));
      for(const row of data.rows){
        const tr=el('tr'),name=el('th'),details=el('details'),list=el('ul');name.scope='row';details.append(el('summary',row.name));
        for(const paper of row.papers){const li=el('li');li.append(el('strong',paper.title));for(const study of paper.studies)li.append(el('p',`Studio ${study.number}: ${study.scope}`));li.append(el('small','Estrazione aggiornata: '+(paper.updatedAt||'non disponibile')));list.append(li)}
        details.append(list);name.append(details);
        const barCell=el('td'),track=el('span'),fill=el('span');track.className='bibliometric-bar-track';fill.className='bibliometric-bar-fill';fill.style.width=(row.count/maximum*100)+'%';track.setAttribute('aria-hidden','true');track.append(fill);barCell.append(track);
        tr.append(name,el('td',String(row.count)),el('td',format.format(row.count/data.known*100)+'%'),barCell);body.append(tr);
      }
      const scroll=el('div');scroll.className='table-scroll';scroll.append(table);chart.append(scroll);
    }
    quality.append(el('p','Ogni record conta una sola volta per ciascun paese, anche se contiene più studi nello stesso paese. La somma delle barre e delle percentuali può superare il totale e il 100%. Denominatore delle quote: record della vista con almeno un paese noto. I candidati restano record provvisori: eventuali duplicati bibliografici non riconciliati non sono fusi automaticamente.'));
    const details=el('details');details.append(el('summary','Copertura geografica e dati mancanti'));
    for(const state of data.states){const label=state.status.split(' / ').map(k=>labels[k]||k).join(' / ');details.append(el('p',`${label}: ${state.count}`))}
    details.append(el('p','Un’area come Europa non viene trasformata nell’elenco di tutti i suoi paesi. Città e regioni restano nella descrizione dello studio; senza un paese esplicito non viene aggiunta automaticamente la relativa giurisdizione. Le frasi ambigue restano visibili ma non alimentano le barre.'));
    quality.append(details);
  }
  async function read(record,expectedRevision,task){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
    task.add(controller);
    try{
      const response=await fetch(API+'?id='+encodeURIComponent(record.id),{cache:'no-store',credentials:'omit',signal:controller.signal});
      if(!response.ok)throw Error('geography_unavailable');
      const data=globalThis.CILEPaperResearch.selectRecord(await response.json(),record);
      if(data.revision!==expectedRevision)throw Error('geography_revision_changed');
      return geo.fromResearch(data);
    }finally{clearTimeout(timer);task.delete(controller)}
  }

  async function scan(){
    if(active||!selected.length||globalThis.CILEBibliometricState!=='ready')return;
    const task=new Set();
    const refreshIndex=loadError||(!!revision&&selected.every(r=>entries.has(r.id)));
    active=task;loadError=false;render();
    try{
      const [{revision:currentRevision,rows}]=await Promise.all([globalThis.CILEStatistics.publicIndex(refreshIndex),loadGeography()]);
      if(active!==task)return;
      if(!currentRevision)throw Error('geography_index_incomplete');
      if(revision!==currentRevision)entries.clear();
      revision=currentRevision;

      // The public index already identifies all unavailable analyses. Read only
      // published details, in small batches, and keep the exact population.
      const queue=[],retry=[];
      for(const record of selected){
        const {id}=record,row=rows.get(id);
        if(!/^CAND-[A-Za-z0-9-]{1,100}$/.test(id))entries.set(id,{status:'not_registered'});
        else if(!row||signature(row.candidate)!==signature(record))entries.set(id,{status:'error'});
        else if(row.research!=='available')entries.set(id,{status:row.research});
        else if(!entries.has(id))queue.push(record);
        else if(entries.get(id).status==='error')retry.push(record);
      }
      queue.push(...retry);
      let next=0,failures=0;
      async function worker(){
        while(active===task&&next<Math.min(batchSize,queue.length)&&failures<4){
          const record=queue[next++],sig=signature(record);
          let result;
          try{result=await read(record,rows.get(record.id).researchRevision,task)}
          catch{result={status:'error'};failures++}
          if(active===task&&signatures.get(record.id)===sig)entries.set(record.id,result);
        }
      }
      await Promise.all([worker(),worker()]);
    }catch{
      if(active===task)loadError=true;
    }finally{
      if(active===task){active=null;render()}
    }
  }

  function update(records){
    // Changing the filter never starts a scan, even if a batch was in flight.
    if(active){for(const controller of active)controller.abort();active=null}
    selected=[];const ids=new Set();
    for(const record of records||[]){
      if(!record||typeof record.id!=='string'||ids.has(record.id))continue;
      ids.add(record.id);selected.push(record);
      const sig=signature(record);if(signatures.get(record.id)!==sig)entries.delete(record.id);signatures.set(record.id,sig);
    }
    render();
  }
  refresh.addEventListener('click',scan);
  globalThis.addEventListener('cile:bibliometric-view',()=>update(globalThis.CILEBibliometricView));
  update(globalThis.CILEBibliometricView||[]);
})();
