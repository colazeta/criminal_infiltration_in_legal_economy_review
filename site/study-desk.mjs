/* One live sheet beside one PDF. Moving the original DOM keeps asynchronous
   sections, taxonomy checks, disclosure state and keyboard navigation intact. */
import {kinds,taxonomy,limits,notebook} from './study-marks.mjs?v=1';

function el(tag,text,cls) {
  const node=document.createElement(tag);
  if (text)node.textContent=text;
  if (cls)node.className=cls;
  return node;
}
function action(text,fn,cls) {
  const b=el('button',text,cls);
  b.type='button';
  b.addEventListener('click',fn);
  return b;
}
function option(select,key,label) {select.append(new Option(label,key));}
function choices(label,items){
  const node=el('select');node.setAttribute('aria-label',label);
  for(const [key,text] of Object.entries(items))option(node,key,text);
  return node;
}
const preview = text => text.replace(/\s+/gu,' ').trim();
const name = row => row.category?taxonomy[row.category]:kinds[row.kind];
export async function fingerprint(bytes) {
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export function mount(view, parent, box, record, signal, native) {
  const layout=parent.querySelector('.sheet-layout');
  if (!layout || signal.aborted) return null;
  const marker=document.createComment('sheet'), top=parent.scrollTop;
  const desk=el('div',null,'desk'), paper=el('div',null,'desk-paper');
  const side=el('aside',null,'desk-side');
  side.setAttribute('aria-label','Scheda e appunti del paper');
  const sheet=el('div',null,'desk-summary'), notes=el('div',null,'desk-notes');
  const tabs=el('div',null,'desk-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Vista di lettura');
  const mobile=matchMedia('(max-width: 860px)');
  const tabPDF=action('PDF',()=>switchTo('pdf'));
  const tabSheet=action('Scheda',()=>switchTo('sheet'));
  const tabNotes=action('Appunti',()=>switchTo('notes'));
  const buttons={pdf:tabPDF,sheet:tabSheet,notes:tabNotes};
  const intro=el('div',null,'desk-intro');
  const references=el('div',null,'desk-references');
  const notice=el('p',null,'desk-notice');
  notice.setAttribute('role','status');
  const nativeInfo='Il visualizzatore della fonte non consente di collegare passaggi. Apri una copia dal dispositivo per evidenziarli.';
  intro.append(el('p',native?nativeInfo:'Seleziona un passaggio nel PDF o nella vista Testo per evidenziarlo.'),references);
  layout.before(marker);
  sheet.append(intro,layout);
  tabs.append(tabPDF,tabSheet);
  if(!native)tabs.append(tabNotes);
  side.append(sheet,notes);
  view.querySelector('header strong').after(tabs);
  box.before(desk);paper.append(box);desk.append(paper,side);
  let reader=null, book=null, selected=null, active=null, mode=mobile.matches?'pdf':'sheet';
  const menu=el('div',null,'mark-menu');
  menu.setAttribute('role','group');menu.setAttribute('aria-label','Evidenzia il passaggio');
  menu.hidden=true;
  const snack=el('p',null,'desk-status');snack.setAttribute('role','status');
  paper.append(menu,snack);
  let timer;
  function toast(text){
    clearTimeout(timer);
    snack.textContent=text;
    timer=setTimeout(()=>snack.textContent='',3600);
  }
  function show(){
    const narrow=mobile.matches;
    tabPDF.textContent=narrow?'PDF':'Solo PDF';
    for(const [value,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(mode===value));
    desk.dataset.pane=mode;
    paper.inert=narrow && mode!=='pdf';
    box.inert=paper.inert;
    side.hidden=mode==='pdf';
    sheet.hidden=mode!=='sheet';
    notes.hidden=mode!=='notes';
    if(!paper.inert)requestAnimationFrame(()=>{if(!signal.aborted)reader?.reflow();});
  }
  function switchTo(value){
    mode=value;
    if(mobile.matches && value!=='pdf')clearSelection();
    show();
  }
  show();
  mobile.addEventListener('change',show,{signal});
  signal.addEventListener('abort',()=>{
    clearTimeout(timer);
    if(marker.isConnected && parent.contains(marker)){
      marker.replaceWith(layout);
      parent.scrollTop=top;
    }
  },{once:true});
  if(native)return null;
  tabNotes.disabled=true;
  const type=choices('Categoria per il passaggio',{'':'Tassonomia…',...taxonomy});
  type.addEventListener('change',()=>{if(type.value)add('taxonomy',type.value);type.value='';});
  const method=action('Metodo',()=>add('method'),'method');
  const finding=action('Risultato',()=>add('finding'),'finding');
  const cancel=action('×',clearSelection);
  cancel.setAttribute('aria-label','Annulla selezione');
  menu.append(method,finding,type,cancel);
  menu.addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault();});
  menu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();clearSelection();}});
  function clearSelection(){
    selected=null;menu.hidden=true;
    const selection=document.getSelection();
    if(box.contains(selection?.anchorNode))selection.removeAllRanges();
  }
  function onSelection(span) {
    // Operating a native select may collapse the range. Keep it until an
    // explicit dismissal or a new selection on the page.
    if(!span || !book)return;
    if(span.end-span.start>limits.text){
      menu.hidden=true;selected=null;toast('Scegli un passaggio più breve, fino a '+limits.text+' caratteri.');
      return;
    }
    selected=span;
    menu.hidden=false;snack.textContent='';
  }
  box.addEventListener('pointerdown',e=>{
    if(selected && !e.target.closest('.pdf-controls')){menu.hidden=true;selected=null;}
  },{signal});
  function add(kind,category=''){
    if(!selected || !book)return;
    try {
      active=book.add(selected,kind,category);
      clearSelection();
      filter.value='all';
      refresh();
      if(!mobile.matches)switchTo('notes');
      else toast(name(book.get(active))+' · Salvato negli appunti della pagina');
    }catch{toast('Impossibile salvare. Puoi tenere fino a '+limits.marks+' passaggi per documento.');}
  }

  const section=el('div',null,'desk-book');
  const list=el('div',null,'mark-list');
  const filter=choices('Filtra le evidenziazioni',{all:'Tutti i passaggi',...kinds});
  filter.addEventListener('change',renderList);
  const title=el('h3','I miei appunti');
  const desc=el('p','Gli appunti restano qui fino alla ricarica. Salva il file per riaprirli sullo stesso PDF. Il file contiene posizioni e note personali, senza brani.','book-policy');
  const tools=el('div',null,'book-tools');
  const save=action('Salva appunti',()=>{
    const url=URL.createObjectURL(new Blob([book.dump()],{type:'application/json'}));
    const a=el('a');a.href=url;a.download='Appunti-'+record.id+'.json';
    tools.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  });
  const file=el('input');file.type='file';file.accept='application/json,.json';file.hidden=true;
  const load=action('Riapri',()=>file.click());
  load.title='Riapri appunti da un file JSON';
  file.addEventListener('change',async()=>{
    const data=file.files?.[0];file.value='';
    if(!data || signal.aborted || !book)return;
    load.disabled=true;
    try {
      if(data.size>limits.file)throw Error('invalid_book');
      const added=await book.restore(await data.text(),signal);
      if(signal.aborted)return;
      filter.value='all';refresh();
      notice.textContent=added===0?'Nessun nuovo passaggio da aggiungere.':'Passaggi aggiunti · '+added+'. Conservate le note già presenti.';
    }catch(e){
      if(!signal.aborted)notice.textContent=e.message==='wrong_pdf'
        ?'Questi appunti appartengono a un altro paper o a una versione diversa del PDF.'
        :'Impossibile leggere il file di appunti. Nessuna modifica applicata.';
    }finally{load.disabled=false;}
  });
  tools.append(save,load,file);
  section.append(title,desc,tools,notice,filter,list);
  notes.append(section);

  function jump(id){
    const row=book.get(id);
    if(!row)return;
    active=id;
    clearSelection();
    if(mobile.matches)switchTo('pdf');
    reader.go(row.page);
    paint();
    for(const item of list.children)item.classList.toggle('is-current',item.dataset.mark===id);
    box.querySelector('.pdf-viewport')?.focus({preventScroll:true});
  }
  function edit(row,item) {
    const form=el('form',null,'mark-edit');
    const chosen=choices('Tipo di passaggio',{method:'Metodo',finding:'Risultato',...taxonomy});
    chosen.value=row.category || row.kind;
    const note=el('textarea');
    note.maxLength=limits.note;note.rows=4;note.value=row.note;
    note.placeholder='Una tua osservazione sul passaggio';
    note.setAttribute('aria-label','Nota personale');
    const submit=el('button','Fine');submit.type='submit';
    form.append(chosen,note,submit,action('Annulla',()=>{
      book.edit(row.id,row.kind,row.category,row.note);
      refresh();
    }));
    // Export, filtering and closing the panel must all see the latest in-memory note.
    function sync(){
      const clean=note.value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
      if(clean!==note.value)note.value=clean;
      const cat=Object.hasOwn(taxonomy,chosen.value);
      book.edit(row.id,cat?'taxonomy':chosen.value,cat?chosen.value:'',clean);
    }
    note.addEventListener('input',sync);
    chosen.addEventListener('change',()=>{
      sync();
      item.className='mark-item '+book.get(row.id).kind;
      refresh(false);
    });
    form.addEventListener('submit',e=>{
      e.preventDefault();
      sync();
      filter.value='all';refresh();
    });
    item.replaceChildren(form);
    note.focus();
  }
  function remove(row){
    book.remove(row.id);
    if(active===row.id)active=null;
    refresh();
    notice.replaceChildren(el('span','Passaggio rimosso. '),action('Annulla',()=>{
      if(!book.get(row.id)){
        active=book.add(row,row.kind,row.category);
        book.edit(active,row.kind,row.category,row.note);
        refresh();
      }
    }));
  }
  function renderList(){
    const rows=book.list().filter(row=>filter.value==='all' || row.kind===filter.value);
    list.replaceChildren();
    if(!rows.length)list.append(el('p',book.list().length?'Nessun passaggio con questo filtro.':
      'Seleziona il testo in una pagina, poi scegli Metodo, Risultato o una delle sei categorie.'));
    for(const row of rows){
      const item=el('article',null,'mark-item '+row.kind);
      item.dataset.mark=row.id;
      const go=action('Pag. '+row.page+' · '+name(row),()=>jump(row.id),'mark-jump');
      go.title='Torna al passaggio evidenziato';
      item.append(go,el('blockquote',preview(row.text)));
      if(row.note)item.append(el('p',row.note,'mark-comment'));
      item.append(action(row.note?'Modifica':'Annota',()=>edit(row,item)),action('Elimina',()=>remove(row)));
      item.classList.toggle('is-current',row.id===active);
      list.append(item);
    }
  }
  function paint(){reader.setMarks(book.list().map(row=>({...row,active:row.id===active})));}
  function refresh(redraw=true){
    notice.replaceChildren();
    const rows=book.list();
    tabNotes.textContent='Appunti · '+rows.length;
    save.disabled=!rows.length;
    filter.hidden=!rows.length;
    references.replaceChildren();
    for(const [code,label] of Object.entries(kinds)){
      const count=rows.filter(row=>row.kind===code).length;
      if(!count)continue;
      references.append(action(label+' · '+count,()=>{
        filter.value=code;switchTo('notes');renderList();notes.scrollTop=0;
      },code));
    }
    if(redraw)renderList();
    paint();
  }
  return {
    onSelection,
    onPage(number){if(selected && selected.page!==number)clearSelection();},
    connect(api,digest){
      if(signal.aborted)return;
      reader=api;
      book=notebook(record.id,digest,reader);
      tabNotes.disabled=false;
      if(mobile.matches && !book.list().length)toast('Seleziona il testo per evidenziarlo.');
      refresh();
    },
  };
}
