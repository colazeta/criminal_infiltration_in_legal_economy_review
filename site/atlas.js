/* One browser-side selection controls every display, link and export.
   All sources are local, public snapshots. There is no private API scan. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag,text,cls) => {
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  const button=(text,action,cls)=>{
    const b=el('button',text,cls);
    b.type='button'; b.addEventListener('click',action); return b;
  };
  const link=(text,url,cls)=>{
    const a=el('a',text,cls); a.href=url;
    if(url.startsWith('https:')){a.target='_blank';a.rel='noopener noreferrer'}
    return a;
  };
  const names={aetiology:'Eziologia',diagnosis:'Diagnosi',screening:'Screening',
    therapy:'Terapia',prevention:'Prevenzione',prognosis:'Prognosi'};
  const roles={
    aetiology:'Cause e meccanismi di ingresso',diagnosis:'Caratteristiche dei casi noti',
    screening:'Riconoscimento di casi ignoti',therapy:'Interventi dopo l’ingresso',
    prevention:'Interventi prima dell’ingresso',prognosis:'Evoluzione successiva'
  };
  const notCoded={conflict:'Caso da esaminare',unavailable:'Sintesi non utilizzabile',
    insufficient_evidence:'Evidenza insufficiente',outside_framework:'Fuori tassonomia'};
  const geography=new Intl.DisplayNames(['it'],{type:'region'});
  const label=iso=>geography.of(iso)||iso;
  const collator=new Intl.Collator('it',{sensitivity:'base'});
  const plural=(n,s,p)=>n+' '+(n===1?s:p);
  const cards=n=>plural(n,'scheda','schede');
  const pct=(n,total)=>total?(100*n/total).toLocaleString('it-IT',{maximumFractionDigits:1})+'%':'—';
  const options=(id,entries)=>$(id).replaceChildren(...entries.map(([value,name])=>new Option(name,value)));
  const svg=(tag,attrs)=>{
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    return n;
  };
  const api=globalThis.ResearchAtlas;
  const neutral='#2a5056', scale=['#347d7c','#3e9f91','#5bc5a8','#8ee4aa','#d9fa88'];
  const keys=['q','from','to','category','country','place','institution','pair','undated','axis','mode','kind','page'];
  let all=[],selected=[],features=new Map(),institutes=new Map(),period=[],state={},pageSize=8;
  const defaults={q:'',from:'',to:'',category:'',country:'',place:'',institution:'',pair:'',
    undated:false,axis:'place',mode:'country',kind:'education',page:1};
  const pageLink=r=>'./index.html?paper='+encodeURIComponent(r.id);
  const choices=id=>[...$(id).options].map(o=>o.value);
  const present=r=>r.primary||'unclassified';
  function loadState(){
    const params=new URLSearchParams(location.search);
    const get=k=>params.getAll(k).length===1?params.get(k):'';
    const result={...defaults};
    for(const k of ['axis','kind','from','to','category'])if(choices(k).includes(get(k)))result[k]=get(k);
    if(['country','place','network'].includes(get('mode')))result.mode=get('mode');
    if(institutes.has(get('institution')))result.institution=get('institution');
    for(const k of ['country','place'])if(api.counts(all,k).has(get(k)))result[k]=get(k);
    if(api.pairs(all).some(p=>p.a+p.b===get('pair')))result.pair=get('pair');
    result.q=get('q').slice(0,160);
    result.undated=get('undated')==='1';
    if(result.undated)result.from=result.to='';
    if(result.from && result.to && +result.from>+result.to)[result.from,result.to]=[result.to,result.from];
    if(/^[1-9]\d{0,3}$/.test(get('page')))result.page=+get('page');
    return result;
  }
  function saveState(){
    const url=new URL(location.href);
    url.search='';
    for(const k of keys)if(state[k]!==defaults[k])url.searchParams.set(k,state[k]===true?'1':state[k]);
    history.replaceState(null,'',url);
  }
  function subset(overrides={}){
    const s={...state,...overrides};
    const data=api.filter(all,s);
    return s.pair?data.filter(r=>r.affCountries.includes(s.pair.slice(0,2))&&r.affCountries.includes(s.pair.slice(2))):data;
  }
  function set(patch){
    halt();
    $('feedback').hidden=true;
    state={...state,page:1,...patch};
    if(state.from && state.to && +state.from>+state.to){
      if(Object.hasOwn(patch,'from'))state.to=state.from;else state.from=state.to;
    }
    render();
  }
  const toggle=(key,val)=>set({[key]:state[key]===val?defaults[key]:val});
  const sorted=(m,title=label)=>[...m].sort((a,b)=>b[1]-a[1]||collator.compare(title(a[0]),title(b[0])));
  const pairName=key=>label(key.slice(0,2))+' – '+label(key.slice(2));
  function shortcuts(){
    $('shortcuts').hidden=selected.length===all.length||$('selection').getBoundingClientRect().bottom>=0||
      $('papers').getBoundingClientRect().top<innerHeight*.45;
    $('show-papers').textContent=selected.length?'Apri '+cards(selected.length)+' ↓':'Nessuna scheda';
  }
  function renderChips(){
    const c=$('chips');c.replaceChildren();
    for(const [key,describe] of [
      ['country',x=>'Affiliazione · '+label(x)],['place',x=>'Territorio · '+label(x)],
      ['pair',pairName],['institution',x=>institutes.get(x).name],['undated',()=> 'Anno assente']
    ])if(state[key]){
      const caption=describe(state[key]);
      const b=button(caption+' ×',()=>toggle(key,state[key]));
      b.setAttribute('aria-label','Rimuovi filtro '+caption);c.append(b);
    }
    c.hidden=!c.children.length;
    $('selection').textContent=selected.length===all.length?'Tutte le '+cards(all.length):selected.length+' di '+cards(all.length);
    $('reset').disabled=keys.every(k=>state[k]===defaults[k])&&!$('find-inst').value;
    $('export').disabled=!selected.length;
    $('references').disabled=!selected.length;
    shortcuts();
  }
  function hint(node,msg){
    const tip=$('tooltip');
    function show(x,y){
      tip.textContent=msg; tip.hidden=false;
      tip.style.left=Math.max(6,Math.min(innerWidth-tip.offsetWidth-9,x+13))+'px';
      tip.style.top=Math.max(5,Math.min(innerHeight-tip.offsetHeight-9,y-tip.offsetHeight-11))+'px';
    }
    node.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&!drag)show(e.clientX,e.clientY)});
    node.addEventListener('focus',()=>{const r=node.getBoundingClientRect();show(r.left,r.top)});
    for(const event of ['pointerleave','blur','click'])node.addEventListener(event,()=>tip.hidden=true);
  }
  function bar(name,n,maximum,action,{tag='',meta='',colour,pressed=false,description='',wide=false}={}){
    const b=button('',action,'rank');
    const text=el('span',null,'name');
    if(tag)text.append(el('small',tag));
    text.append(name);
    b.setAttribute('aria-pressed',String(pressed)); b.dataset.rank=name;
    b.disabled=!n&&!pressed;
    const track=el('span',null,wide?'track wide':'track'),fill=el('i');
    fill.style.width=(maximum?100*n/maximum:0)+'%';
    if(colour)fill.style.background=colour;
    track.append(fill);b.append(text,el('b',meta||n),track);
    if(description){b.setAttribute('aria-label',description);hint(b,description)}
    return b;
  }
  const map=$('map');
  let land,links,points,zoom=1,center=[525,250],drag=null,stopClick=false;
  function changeZoom(next=zoom,x=center[0],y=center[1]){
    zoom=Math.max(1,Math.min(next,12));
    const w=1050/zoom,h=500/zoom;
    const left=Math.max(0,Math.min(x-w/2,1050-w));
    const top=Math.max(0,Math.min(y-h/2,500-h));
    center=[left+w/2,top+h/2];
    map.setAttribute('viewBox',[left,top,w,h].join(' '));
    map.classList.toggle('zoomed',zoom>1);
    $('europe').setAttribute('aria-pressed',String(zoom===4.6&&Math.abs(center[0]-549)<1&&Math.abs(center[1]-94)<1));
    $('in').disabled=zoom===12;$('out').disabled=$('fit').disabled=zoom===1;
    for(const circle of points.children)circle.setAttribute('r',circle.dataset.radius/zoom);
  }
  function startMap(world){
    if(world.schemaVersion!==1||world.viewBox!=='0 0 1050 500'||!Array.isArray(world.countries))throw Error('map');
    land=svg('g',{});links=svg('g',{});points=svg('g',{});
    map.append(land,links,points);
    if(world.neutralPath)land.append(svg('path',{d:world.neutralPath,fill:neutral}));
    for(const {iso,d,x,y} of world.countries){
      if(!/^[A-Z]{2}$/.test(iso)||features.has(iso)||!Number.isFinite(x+y))throw Error('map');
      const path=svg('path',{d,fill:neutral,'data-iso':iso});
      land.append(path);features.set(iso,{x,y,path});
    }
    $('europe').onclick=()=>$('europe').getAttribute('aria-pressed')==='true'?changeZoom(1):changeZoom(4.6,549,94);
    $('play').onclick=playback;
    $('in').onclick=()=>changeZoom(zoom*1.7);
    $('out').onclick=()=>changeZoom(zoom/1.7);
    $('fit').onclick=()=>changeZoom(1);
    map.addEventListener('pointerdown',e=>{
      stopClick=false;
      if(zoom<=1||e.button!==0)return;
      drag={x:e.clientX,y:e.clientY,center,id:e.pointerId};
      map.setPointerCapture(e.pointerId);
    });
    map.addEventListener('pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(Math.hypot(dx,dy)>4)stopClick=true;
      const unit=1/map.getScreenCTM().a;
      if(stopClick)changeZoom(zoom,drag.center[0]-dx*unit,drag.center[1]-dy*unit);
    });
    for(const key of ['pointerup','pointercancel','lostpointercapture'])map.addEventListener(key,()=>drag=null);
    map.addEventListener('click',e=>{
      if(stopClick)return;
      const node=e.target===map?document.elementFromPoint(e.clientX,e.clientY):e.target;
      const iso=node?.dataset.iso;
      if(iso&&features.get(iso)?.n)toggle(state.mode==='place'?'place':'country',iso);
    });
    map.addEventListener('pointermove',e=>{
      const iso=e.target.dataset.iso,details=features.get(iso);
      const tip=$('tooltip');
      if(drag||!details?.n||e.pointerType!=='mouse'){tip.hidden=true;return}
      tip.textContent=label(iso)+' · '+cards(details.n);
      tip.hidden=false;
      tip.style.left=Math.min(innerWidth-tip.offsetWidth-8,e.clientX+10)+'px';
      tip.style.top=Math.max(4,e.clientY-tip.offsetHeight-14)+'px';
    });
    map.onpointerleave=()=>$('tooltip').hidden=true;
    changeZoom();
  }
  // A sequence is cumulative by publication year, never by intake date.
  // Limit frames to years with data for the current map and restore the
  // original interval at the end. Pause leaves an ordinary shareable filter.
  let timer=0,frames=[],limit='';
  function halt(){
    clearTimeout(timer);timer=0;
    $('play').setAttribute('aria-pressed','false');
    $('play').textContent='Nel tempo';
  }
  function frame(){
    if(!frames.length){halt();state.to=limit;render();return}
    const y=frames.shift();
    state.to=String(y);state.page=1;
    timer=setTimeout(frame,1050);
    $('play').textContent='Fino al '+y;
    $('play').setAttribute('aria-pressed','true');
    render();
  }
  function playback(){
    if(timer){halt();render();return}
    limit=state.to;
    const years=selected.filter(mappable).map(r=>r.year).filter(Boolean);
    frames=[...new Set(years)].sort((a,b)=>a-b);
    if(frames.length>1)frame();
  }
  function mappable(r){
    return state.mode==='place'?r.places.length:state.mode==='network'?r.affCountries.length>=2:r.affCountries.length;
  }
  function mapDisplay(){
    const years=new Set(selected.filter(mappable).map(r=>r.year).filter(Boolean));
    $('play').disabled=!timer&&years.size<2;
    $('play').title=timer?'Ferma la sequenza e mantieni la selezione':years.size<2?'Occorrono almeno due anni con dati sulla mappa':'Mostra l’evoluzione cumulata per anno di pubblicazione';
    const network=state.mode==='network',place=state.mode==='place',key=place?'place':'country';
    const data=network?selected.filter(r=>r.affCountries.length>=2):selected;
    const counted=api.counts(data,key),edges=place?[]:api.pairs(data);
    const maximum=Math.max(1,...counted.values());
    const colour=n=>n?scale[Math.round(4*Math.sqrt((n-1)/Math.max(1,maximum-1)))]:neutral;
    const covered=data.filter(r=>(place?r.places:r.affCountries).length).length;
    for(const b of $('modes').children)b.setAttribute('aria-pressed',String(b.dataset.mode===state.mode));
    $('map-title').textContent=network?'Paesi collegati':place?'Territori descritti':'Paesi di affiliazione';
    $('map-info').textContent=network
      ?cards(covered)+' con enti in più paesi · '+plural(edges.length,'coppia','coppie')
      :plural(counted.size,'paese','paesi')+' · '+covered+' di '+cards(selected.length);
    $('map-note').textContent=network?'Ogni linea unisce due paesi di affiliazione nello stesso paper. Scegli una coppia per vedere i lavori.':
      place?'Il paese è esplicito nella sintesi. La copertura geografica dello studio resta da verificare.':
      'Ogni scheda conta una volta per paese. Le linee uniscono sedi presenti nello stesso paper.';
    const list=$('countries');list.replaceChildren();
    const rows=network?edges.map(({a,b,count})=>[a+b,count]):sorted(counted);
    for(const [code,n] of rows){
      const ids=network?[code.slice(0,2),code.slice(2)]:[code],group=network?'pair':key;
      const rank=bar(network?pairName(code):label(code),n,rows[0][1],()=>toggle(group,code),
        {tag:network?'':code,colour:network?'#ffbf85':colour(n),pressed:state[group]===code});
      for(const type of ['pointerenter','focus','pointerleave','blur'])rank.addEventListener(type,()=>{
        for(const id of ids)features.get(id)?.path.classList.toggle('lit',type==='pointerenter'||type==='focus');
      });
      list.append(rank);
    }
    if(!rows.length)list.append(el('p','Nessun dato cartografabile per la selezione.'));
    points.replaceChildren();links.replaceChildren();
    for(const [iso,item] of features){
      const {x,y,path}=item,n=counted.get(iso)||0;item.n=n;
      path.setAttribute('fill',colour(n));
      path.setAttribute('class',n?(iso===state[key]?'active lit':'active'):'');
      if(n){
        const radius=network?3.6+4*Math.sqrt(n/maximum):2.6+2*Math.sqrt(n/maximum);
        points.append(svg('circle',{cx:x,cy:y,r:radius/zoom,'data-radius':radius,'data-iso':iso,
          class:'spot',fill:network?'#ffd19d':'#fffce3'}));
      }
    }
    for(const {a,b,count} of edges){
      const u=features.get(a),v=features.get(b);
      if(!u||!v)continue;
      const span=Math.hypot(v.x-u.x,v.y-u.y);
      const d='M'+u.x+','+u.y+' Q'+((u.x+v.x)/2)+','+Math.max(-30,Math.min(u.y,v.y)-Math.min(span*.46,133))+' '+v.x+','+v.y;
      links.append(svg('path',{d,class:'line',style:'--weight:'+(network?1.35:.85)*Math.sqrt(count)+'px'}));
    }
    const legend=$('legend');legend.replaceChildren();
    const block=c=>{const b=el('i');b.style.background=c;return b};
    legend.append(block(neutral),el('span','Senza dati'));
    if(counted.size){
      legend.append(el('span','1'));
      for(const c of (maximum===1?[scale[0]]:scale))legend.append(block(c));
      legend.append(el('span',maximum===1?'scheda':cards(maximum)));
    }
  }
  function timeDisplay(){
    const base=subset({from:'',to:'',undated:false});
    const byYear=api.counts(base,'year'),max=Math.max(1,...byYear.values());
    const missing=base.filter(r=>r.year===null).length;
    const plot=$('years');plot.replaceChildren();
    $('unknown-year').textContent=missing+' senza anno';
    $('unknown-year').disabled=!missing&&!state.undated;
    $('unknown-year').setAttribute('aria-pressed',String(state.undated));
    const first=period[0],last=period.at(-1),step=innerWidth<600?10:5;
    for(const yr of period){
      const n=byYear.get(String(yr))||0,chosen=state.from===String(yr)&&state.to===String(yr);
      const b=button('',()=>set({from:chosen?'':String(yr),to:chosen?'':String(yr),undated:false}));
      b.classList.toggle('dim',state.undated||!!(state.from&&yr<+state.from)||!!(state.to&&yr>+state.to));
      b.setAttribute('aria-label',yr+' · '+cards(n));b.setAttribute('aria-pressed',String(chosen));b.disabled=!n;
      const column=el('i');column.style.setProperty('--h',100*n/max+'%');b.append(column);
      if(yr===first||yr===last||(!(yr%step)&&yr-first>=step*.7&&last-yr>=step*.7))b.append(el('span',yr));
      hint(b,yr+' · '+cards(n));plot.append(b);
    }
    $('time-note').textContent=cards(base.length-missing)+' con anno disponibile. '+(timer?'La sequenza cumula le pubblicazioni fino all’anno indicato.':'Seleziona una barra per isolare un anno o imposta un intervallo in alto.');
  }
  function displayInstitutes(){
    const relevant=i=>(state.kind==='all'||(state.kind==='education')===(i.type==='education'))&&(!state.country||i.country===state.country);
    const data=selected.map(r=>({...r,institutions:r.institutions.filter(relevant)})).filter(r=>r.institutions.length);
    const counts=api.counts(data,'institution');
    const title=k=>institutes.get(k).name;
    const clean=t=>t.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'');
    const q=clean($('find-inst').value.trim());
    const list=$('institutions');list.replaceChildren();
    const ranks=sorted(counts,title);
    for(const [id,n] of ranks){
      const i=institutes.get(id);
      if(q&&!clean(i.name+' '+(i.country?label(i.country):'')).includes(q))continue;
      list.append(bar(i.name,n,ranks[0][1],()=>toggle('institution',id),{tag:i.country||'—',pressed:state.institution===id}));
    }
    $('institution-note').textContent=plural(ranks.length,'ente','enti')+' · '+data.length+' di '+cards(selected.length)
      +(state.country?' · Sedi in '+label(state.country):' · Fonte OpenAlex');
    if(!list.children.length)list.append(el('p',q?'Nessun ente corrisponde alla ricerca.':'Nessuna affiliazione disponibile in questo gruppo.','hint'));
  }
  function displayClasses(){
    const rows=$('categories');rows.replaceChildren();
    const counts=api.counts(selected,'category'),other=counts.get('unclassified')||0,covered=selected.length-other;
    $('coding-note').textContent=covered+' di '+cards(selected.length)+' con proposta automatica. Quote sulle sole proposte.';
    for(const code of Object.keys(names)){
      const n=counts.get(code)||0;
      const title=names[code];
      rows.append(bar(title,n,covered,()=>toggle('category',code),{pressed:state.category===code,
        meta:n+' · '+pct(n,covered),wide:true,description:title+' · '+roles[code]+' · '+cards(n)}));
    }
    const missing=$('uncoded');missing.textContent=other+' senza categoria primaria';
    missing.disabled=!other;missing.setAttribute('aria-pressed',String(state.category==='unclassified'));
  }
  function crossDisplay(){
    const field=state.axis;
    const title=field==='institution'?id=>institutes.get(id).name:label;
    const data=selected.filter(r=>!!r.primary).map(r=>({...r,
      institutions:r.institutions.filter(i=>!state.country||i.country===state.country),
      affCountries:r.affCountries.filter(c=>!state.institution||c===institutes.get(state.institution).country)
    })).filter(r=>api.counts([r],field).size>0);
    const totals=sorted(api.counts(data,field),title);
    const columns=Object.keys(names).map(code=>[code,api.counts(data.filter(r=>r.primary===code),field)]);
    const maximum=Math.max(1,...columns.flatMap(([,m])=>[...m.values()]));
    $('cross-note').textContent=data.length+' di '+cards(selected.length)+' hanno entrambi i dati. '
      +'Ogni cella apre i paper corrispondenti. Un trattino indica che manca un abbinamento nel registro.';
    const box=$('matrix');box.replaceChildren();
    if(!data.length){box.append(el('p','Nessun incrocio disponibile con questi filtri.','hint'));return}
    const table=el('table');table.setAttribute('aria-label','Schede con categoria e '+$('axis').selectedOptions[0].textContent.toLowerCase());
    const head=table.createTHead().insertRow(),body=table.createTBody();
    for(const name of [field==='institution'?'Ente':'Paese',...Object.values(names)]){
      const th=el('th',name);th.scope='col';head.append(th);
    }
    for(const [id] of totals){
      const row=body.insertRow(),th=el('th',title(id));th.scope='row';row.append(th);
      for(const [code,m] of columns){
        const td=row.insertCell(),n=m.get(id)||0;
        if(!n){td.textContent='–';continue}
        const b=button(n,()=>{
          set({[field]:id,category:code,mode:field==='place'?'place':'country'});
          $('papers').scrollIntoView();
        });
        b.setAttribute('aria-label',[title(id),names[code],cards(n)].join(' · '));
        b.style.setProperty('--c','hsl(168 60% '+(87-57*n/maximum)+'%)');
        b.style.setProperty('--fg',n/maximum>.65?'white':'#102f36');
        td.append(b);
      }
    }
    box.append(table);
  }
  const sources={no_doi:'DOI assente',conflict:'Riferimento da verificare',no_affiliation:'Affiliazione assente in OpenAlex',unavailable:'Affiliazione non verificabile'};
  const reading=globalThis.CILEReadingList;
  function refreshMarks(){
    if(!reading?.bookmarks)return;
    for(const node of $('list').querySelectorAll('[data-save]')){
      const active=reading.bookmarks.has(node.dataset.save);
      node.setAttribute('aria-pressed',String(active));
      node.lastChild.textContent=active?'Salvato':'Salva';
      node.title=active?'Rimuovi dai salvati':'Salva per dopo in questo browser';
    }
    reading.count(all.filter(r=>reading.bookmarks.has(r.id)).length);
  }
  function bookmark(r){
    const node=button('',()=>{
      const active=reading.bookmarks.toggle(r.id);
      refreshMarks();
      $('action-message').textContent=(active?'Paper salvato':'Paper rimosso')+
        (reading.bookmarks.transient?' · Solo fino alla ricarica':' · In questo browser');
    },'atlas-save');
    node.setAttribute('aria-label','Salva per dopo · '+r.title);
    node.dataset.save=r.id;
    node.append($('reading-list').querySelector('svg').cloneNode(true),el('span'));
    return node;
  }
  function papers(){
    const list=$('list'),pages=Math.max(1,Math.ceil(selected.length/pageSize));
    state.page=Math.max(1,Math.min(pages,state.page));
    list.replaceChildren();
    $('paper-note').textContent=selected.length?cards(selected.length)+' in ordine di pubblicazione. Apri un titolo per la scheda completa.':'Nessuna scheda corrisponde. Rimuovi un filtro o azzera la selezione.';
    for(const r of selected.slice((state.page-1)*pageSize,state.page*pageSize)){
      const li=el('li'),text=el('div'),detail=el('div',null,'facts');
      text.append(link(r.title+' →',pageLink(r),'paper-title'),el('p',[r.authors,r.venue].filter(Boolean).join(' · '),'hint'));
      const role=r.primary?'Proposta · '+names[r.primary]:notCoded[r.status]||'Senza categoria';
      detail.append(el('b',role));
      if(r.places.length){
        const p=el('p','Territori · '+r.places.map(label).join(', ')+' · ');
        const ns=[...new Set(Object.values(r.placeEvidence).flat())].sort((a,b)=>a-b);
        p.append(link('Fonte →',r.placeSource),' · '+(ns.length===1?'frase ':'frasi ')+ns.join(', ')+' della sintesi');detail.append(p);
      }
      if(r.institutions.length){
        const p=el('p',r.institutions.map(i=>i.name+(i.country?' ('+i.country+')':'')).join(' · ')+' · ');
        p.append(link('OpenAlex →',r.affSource));detail.append(p);
      }else detail.append(el('p',sources[r.affStatus]||'Affiliazione non rilevata','hint'));
      if(reading?.bookmarks)text.append(bookmark(r));
      li.append(el('b',r.year||'s.d.'),text,detail);list.append(li);
    }
    $('action-message').textContent='';
    refreshMarks();
    $('position').textContent=state.page+' / '+pages;
    $('prev').disabled=state.page<=1;$('next').disabled=state.page>=pages;
    $('pagination').hidden=pages===1;
  }
  function render(){
    $('tooltip').hidden=true;
    for(const k of ['q','from','to','category','kind','axis'])if($(k).value!==state[k])$(k).value=state[k];
    const focus=document.activeElement?.dataset.rank;
    const area=document.activeElement?.parentElement;
    selected=subset();
    mapDisplay();timeDisplay();displayInstitutes();displayClasses();crossDisplay();papers();renderChips();
    saveState();
    if(focus&&area)[...area.children].find(n=>n.dataset.rank===focus)?.focus({preventScroll:true});
  }
  function download(){
    const rows=[['ID registro','Titolo','Autori','Anno','Sede editoriale','DOI','Stato revisione','Categoria primaria proposta','Stato tassonomia','Territori nelle sintesi','Fonte della sintesi','Affiliazioni','Paesi delle affiliazioni','Stato affiliazioni','Fonte affiliazioni','Scheda','Vista']];
    for(const r of selected)rows.push([r.id,r.title,r.authors,r.year,r.venue,r.doi,r.reviewStatus,names[r.primary],r.status,
      r.places.map(label).join(' | '),r.placeSource,r.institutions.map(i=>i.name+(i.country?' ('+i.country+')':'')).join(' | '),
      r.affCountries.map(label).join(' | '),r.affStatus,r.affSource,new URL(pageLink(r),location.href).href,location.href.split('#')[0]]);
    const escape=value=>{
      const s=String(value??'').replace(/[\r\n\t]+/g,' ');
      return '"'+(/^\s*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
    };
    const blob=new Blob(['\ufeff'+rows.map(row=>row.map(escape).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=link('CSV',url);
    a.download='atlante-ricerca-'+selected.length+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function wire(){
    document.addEventListener('cile-list-changed',refreshMarks);
    $('references').onclick=async()=>{
      if(timer){halt();render();}
      const snapshot=selected.slice();
      try{
        await import('./reading-export.js?v=1');
        globalThis.CILEExport.open(snapshot,$('references'));
      }catch{$('action-message').textContent='Esportazione non disponibile. Riprova.';}
    };
    $('copy').disabled=false;
    $('clear').onclick=()=>$('reset').click();
    window.addEventListener('scroll',shortcuts,{passive:true});
    $('copy').onclick=async()=>{
      if(timer){halt();render()}
      const url=location.href.split('#')[0],note=$('feedback');
      try{await navigator.clipboard.writeText(url);note.textContent='Link copiato con i filtri della selezione.'}
      catch{note.textContent='Copia questo link · '+url}
      note.hidden=false;
    };
    $('export').onclick=()=>{if(timer){halt();render()}download()};
    $('reset').onclick=()=>{
      $('find-inst').value='';$('feedback').hidden=true;changeZoom(1);set(defaults);
    };
    for(const id of ['from','to','category','kind','axis'])$(id).onchange=()=>{
      if(id==='kind')$('find-inst').value='';
      set({[id]:$(id).value,...(['from','to'].includes(id)?{undated:false}:{})});
    };
    $('q').oninput=()=>set({q:$('q').value});
    $('find-inst').oninput=()=>{if(timer){halt();render()}else{displayInstitutes();renderChips()}};
    $('unknown-year').onclick=()=>set({undated:!state.undated,from:'',to:''});
    $('uncoded').onclick=()=>toggle('category','unclassified');
    for(const b of $('modes').children)b.onclick=()=>set({mode:b.dataset.mode});
    for(const [id,delta] of [['prev',-1],['next',1]])$(id).onclick=()=>{
      halt();state.page+=delta;render();$('papers').scrollIntoView();
    };
    window.addEventListener('keydown',e=>{if(e.key==='Escape')$('tooltip').hidden=true});
    window.addEventListener('resize',()=>{timeDisplay();$('tooltip').hidden=true});
    function notes(){if(location.hash==='#notes')$('notes').open=true}
    window.addEventListener('hashchange',notes);notes();
  }
  async function get(name){
    const res=await fetch('./'+name+'.json',{cache:'no-store',credentials:'omit'});
    if(!res.ok)throw Error('snapshot');
    return res.json();
  }
  async function load(){
    const [register,support,taxonomy,places,affiliations,world]=await Promise.all(
      ['data/paper-register','paper-support','paper-taxonomy','atlas-places','atlas-affiliations','atlas-world'].map(get));
    all=await api.prepare({register,support,taxonomy,places,affiliations});
    if(!all.length)throw Error('empty');
    all.sort((a,b)=>(b.year||0)-(a.year||0)||collator.compare(a.title,b.title));
    for(const r of all)for(const inst of r.institutions)institutes.set(inst.id,inst);
    const years=all.map(r=>r.year).filter(y=>y!=null);
    if(years.length){
      const low=Math.min(...years),high=Math.max(...years);
      if(high-low>1000)throw Error('years');
      period=Array.from({length:high-low+1},(_,i)=>i+low);
    }
    for(const key of ['from','to'])options(key,[['',key==='from'?'Dal':'Al'],...period.map(y=>[String(y),String(y)])]);
    options('category',[['','Tutte le categorie'],...Object.entries(names),['unclassified','Senza primaria']]);
    $('date').textContent='Le istituzioni riportate per la pubblicazione provengono da OpenAlex, con controllo di DOI e titolo. Versione del '+new Intl.DateTimeFormat('it-IT',{dateStyle:'long',timeZone:'UTC'}).format(new Date(affiliations.checkedAt))+
      '. Dato disponibile su '+cards(all.filter(r=>r.institutions.length).length)+' del registro. La categoria education comprende università e altri istituti di istruzione superiore.';
    state=loadState();startMap(world);wire();render();
    $('loading').hidden=true;$('explorer').hidden=false;shortcuts();
    if(['#notes','#papers','#cross','#universita','#categorie','#time-title','#map-title'].includes(location.hash)){
      const target=$(location.hash.slice(1));
      (target.closest('section') || target).scrollIntoView();
    }
  }
  load().catch(()=>{
    $('explorer').hidden=true;$('loading').hidden=false;
    $('loading').textContent='I dati dell’atlante non sono verificabili. Ricarica la pagina o consulta il registro.';
    $('copy').disabled=$('export').disabled=true;
  });
})();
