/* Explore the same register as the table. A facet counts the selection with
   just its own dimension removed, so other filters stay meaningful. */
(() => {
  'use strict';
  const categories={
    aetiology:['Eziologia','Cause e meccanismi di ingresso'],
    diagnosis:['Diagnosi','Caratteristiche dei casi noti'],
    screening:['Screening','Individuazione di casi ignoti'],
    therapy:['Terapia','Interventi dopo l’ingresso'],
    prognosis:['Prognosi','Evoluzione successiva'],
    prevention:['Prevenzione','Interventi prima dell’ingresso'],
  };
  function years(records,base) {
    const dated=records.map(r=>r.year).filter(Number.isInteger);
    if(!dated.length)return [];
    const latest=Math.max(...dated);
    const first=Math.max(latest-11,Math.min(...dated));
    const counts=new Map();
    for(const {year} of base)if(Number.isInteger(year))counts.set(year,(counts.get(year)||0)+1);
    return Array.from({length:latest-first+1},(_,i)=>({year:first+i,count:counts.get(first+i)||0}));
  }
  function classes(records,taxonomy) {
    if(!taxonomy?.ready())return null;
    return Object.entries(categories).map(([id,[label,description]])=>({
      id,label,description,count:records.filter(r=>taxonomy.matches(r,id)).length,
    }));
  }
  const byId=id=>document.getElementById(id);
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  function facet(select,value){
    select.value=select.value===value?'all':value;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    if(!byId('browse-toggle').hidden){
      byId('browse-toggle').click();
      byId('browse-toggle').focus({preventScroll:true});
      byId('browse-toggle').scrollIntoView({block:'start'});
    }
  }
  function plot(records,base,select){
    const data=years(records,base);
    byId('trend').hidden=!data.length;
    if(!data.length)return;
    const plot=byId('trend-plot'),caption=byId('trend-caption');
    const peak=Math.max(1,...data.map(y=>y.count));
    const total=data.reduce((n,y)=>n+y.count,0);
    const captionText=total+' paper nel periodo '+data[0].year+'–'+data.at(-1).year;
    const signature=JSON.stringify(data);
    if(plot.dataset.signature!==signature){
      plot.dataset.signature=signature;
      plot.replaceChildren();
      for(const {year,count} of data){
        const button=el('button'),label=year+' · '+count+' paper';
        button.type='button';
        button.dataset.year=String(year);
        button.setAttribute('aria-label',label);
        button.title=label;
        button.addEventListener('click',()=>facet(select,String(year)));
        for(const e of ['mouseenter','focus'])button.addEventListener(e,()=>{caption.textContent=label;});
        for(const e of ['mouseleave','blur'])button.addEventListener(e,()=>{caption.textContent=captionText;});
        const bar=el('span');
        bar.style.height=(70*count/peak)+'px';
        button.append(bar,el('small',String(year).slice(-2)));
        plot.append(button);
      }
    }
    [...plot.children].forEach((b,i)=>{
      const on=b.dataset.year===select.value;
      b.setAttribute('aria-pressed',String(on));
      b.disabled=!data[i].count&&!on;
    });
    if(!plot.contains(document.activeElement))caption.textContent=captionText;
  }
  function distribution(base,taxonomy){
    const data=classes(base,taxonomy);
    byId('contributions').hidden=!data;
    if(!data)return;
    const list=byId('class-list'),select=byId('register-taxonomy-filter');
    const peak=Math.max(1,...data.map(r=>r.count));
    if(!list.children.length)for(const {id,label,description} of data){
      const button=el('button');button.type='button';button.title=description;
      button.addEventListener('click',()=>facet(select,id));
      const track=el('span',null,'class-track');track.append(el('span'));
      button.append(el('span',label),track,el('b'));
      list.append(button);
    }
    [...list.children].forEach((button,i)=>{
      const {id,count}=data[i],active=select.value===id;
      button.setAttribute('aria-pressed',String(active));button.disabled=!count&&!active;
      button.lastChild.textContent=String(count);
      button.querySelector('.class-track span').style.width=(100*count/peak)+'%';
    });
    const proposals=base.filter(r=>taxonomy.matches(r,'proposed')).length;
    byId('class-info').textContent='Proposte su '+proposals+' di '+base.length+' paper. Uno studio può avere più categorie.';
  }
  function mount({records,filtered,render}){
    const {bookmarks,count}=globalThis.CILEReadingList;
    const savedLink=byId('reading-list'),open=byId('browse-toggle'),explore=byId('explore');
    const msg=byId('list-feedback'),hint=byId('saved-hint'),download=byId('export-matches');
    const controls=byId('register-controls'),search=byId('register-search');
    const narrow=matchMedia('(max-width: 965px)');
    let saved=false,timer,exporting=false;
    function browse(expanded){
      open.hidden=!narrow.matches;
      open.setAttribute('aria-expanded',String(expanded));
      explore.hidden=narrow.matches&&!expanded;
    }
    browse(false);
    open.addEventListener('click',()=>browse(explore.hidden));
    narrow.addEventListener('change',()=>browse(false));
    function feedback(text){
      msg.textContent=text;
      clearTimeout(timer);
      timer=setTimeout(()=>msg.textContent='',3600);
    }
    const showSaved=()=>count(records.filter(r=>bookmarks.has(r.id)).length);
    function paint(button){
      const active=bookmarks.has(button.dataset.save);
      button.setAttribute('aria-pressed',String(active));
      button.title=(active?'Rimuovi dai salvati':'Salva per dopo')+
        (bookmarks.transient?' · Solo fino alla ricarica':' · In questo browser');
      if(button.lastChild.tagName==='SPAN')button.lastChild.textContent=active?'Salvato':'Salva';
    }
    function refresh(){
      showSaved();
      for(const b of document.querySelectorAll('button[data-save]'))paint(b);
      if(saved)render();
    }
    document.addEventListener('cile-list-changed',refresh);
    function marker(record,withLabel=false){
      const button=el('button',null,'save-paper');
      button.type='button';button.dataset.save=record.id;
      button.setAttribute('aria-label','Salva per dopo · '+record.title);
      button.append(savedLink.querySelector('svg').cloneNode(true));
      if(withLabel)button.append(el('span'));
      paint(button);
      button.addEventListener('click',()=>{
        const added=bookmarks.toggle(record.id);
        const text=(added?'Paper salvato':'Paper rimosso')+
          (bookmarks.transient?' · Lista temporanea fino alla ricarica':' · In questo browser');
        feedback(text);refresh();
        if(withLabel){
          const bar=button.closest('.reading-actions');
          if(bar){
            const status=bar.querySelector('.save-response')||el('span',null,'save-response');
            status.setAttribute('role','status');bar.append(status);status.textContent=text;
            setTimeout(()=>status.remove(),3600);
          }
        }else if(!button.isConnected)(document.querySelector('#registered-papers .save-paper')||search).focus({preventScroll:true});
      });
      return button;
    }
    download.hidden=false;
    download.addEventListener('click',async()=>{
      if(exporting)return;
      const snapshot=filtered();
      if(!snapshot.length)return;
      exporting=true;download.disabled=true;
      try{
        await import('./reading-export.js?v=1');
        globalThis.CILEExport.open(snapshot,download);
      }catch{feedback('Esportazione non disponibile. Riprova.');}
      finally{exporting=false;download.disabled=!filtered().length;}
    });
    function update(found,processing,phase){
      showSaved();
      if(saved)savedLink.setAttribute('aria-current','page');else savedLink.removeAttribute('aria-current');
      hint.hidden=!saved;
      if(saved){
        const back=el('a','Tutto il registro');back.href='./index.html';
        hint.replaceChildren(el('strong','Salvati'),el('span',bookmarks.transient?'Lista temporanea fino alla ricarica':'Solo in questo browser'),back);
        if(bookmarks.transient)back.onclick=e=>{e.preventDefault();controls.reset();};
      }
      download.disabled=exporting || !found.length || phase!=='ready' && phase!=='partial';
      download.title='Esporta tutti i risultati della selezione · '+found.length;
      byId('compare-start').disabled=!found.length&&!byId('register').classList.contains('picking');
      const year=byId('register-year-filter');
      const tax=byId('register-taxonomy-filter');
      plot(records,year.value==='all'?found:filtered('year'),year);
      distribution(tax?.value==='all'?found:filtered('taxonomy'),processing?.taxonomy);
      const reset=byId('reset-register');
      reset.hidden=!(saved||search.value||[...controls.querySelectorAll('select')].some(s=>s.id!=='register-sort-order'&&s.value!=='all'));
    }
    const small=matchMedia('(max-width: 395px)');
    function prompt(){search.placeholder=small.matches?'Titolo, autore o DOI':'Titolo, autore, rivista, DOI o ID';}
    small.addEventListener('change',prompt);prompt();
    document.addEventListener('keydown',e=>{
      if(e.key!=='/' || e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]') ||
          e.target.closest('input,textarea,select,[contenteditable]'))return;
      e.preventDefault();search.focus();search.select();
    });
    return {marker,update,accepts:r=>!saved||bookmarks.has(r.id),get saved(){return saved;},
      set saved(value){saved=value===true;},
      empty:()=>saved&&!records.some(r=>bookmarks.has(r.id))?'Nessun paper salvato. Torna al registro e usa il segnalibro accanto a un titolo.':''};
  }
  globalThis.CILECatalogue={mount,classes,years};
})();
