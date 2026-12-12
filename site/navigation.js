/* User-selected public IDs only. No account, synchronisation, search history or text. */
(() => {
  'use strict';
  const key='cile:reading-list:1';
  const validID=id=>typeof id==='string' && /^CAND-[A-Za-z0-9-]{1,100}$/.test(id);
  function parse(raw){
    let ids;
    try{ids=JSON.parse(raw);}catch{return new Set();}
    return new Set(Array.isArray(ids)?ids.filter(validID):[]);
  }
  function list(storage) {
    let ids=new Set(), transient=false;
    try{ids=parse(storage().getItem(key));}catch{transient=true;}
    return {
      get transient(){return transient;},
      get ids(){return new Set(ids);},
      has:id=>ids.has(id),
      update(raw){if(!transient)ids=parse(raw);},
      toggle(id){
        if(!validID(id))throw Error('invalid_id');
        if(!transient)try{ids=parse(storage().getItem(key));}catch{transient=true;}
        if(ids.has(id))ids.delete(id);
        else ids.add(id);
        if(!transient)try{
          if(ids.size)storage().setItem(key,JSON.stringify([...ids]));
          else storage().removeItem(key);
        }catch{transient=true;}
        return ids.has(id);
      },
    };
  }
  globalThis.CILEReadingList={list,parse};
  if(typeof document==='undefined')return;
  const more=document.getElementById('more-tools');
  if(!more)return;
  const close=event=>{if(more.open && !more.contains(event.target))more.open=false;};
  document.addEventListener('click',close);
  document.addEventListener('focusin',close);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && more.open){
      e.preventDefault();more.open=false;more.querySelector('summary').focus();
    }
  });
  const bookmarks=list(()=>window.localStorage);
  const total=document.getElementById('saved-total');
  function count(available){
    const n=available??bookmarks.ids.size;
    total.hidden=!n;total.textContent=String(n);
  }
  count();
  function sync(){
    if(!bookmarks.transient)try{bookmarks.update(window.localStorage.getItem(key));}catch{return;}
    count();
    document.dispatchEvent(new Event('cile-list-changed'));
  }
  window.addEventListener('storage',e=>{if(!e.key||e.key===key)sync();});
  window.addEventListener('pageshow',e=>{if(e.persisted)sync();});
  globalThis.CILEReadingList={list,parse,bookmarks,count};
  const toggle=document.getElementById('tables-toggle');
  if(toggle){
    const tableList=document.getElementById('database-table-list');
    const mobile=matchMedia('(max-width: 860px)');
    function view(open=false){
      toggle.hidden=!mobile.matches;
      toggle.setAttribute('aria-expanded',String(open));
      tableList.hidden=mobile.matches&&!open;
      toggle.textContent=open?'Chiudi elenco tabelle':'Scegli tabella';
    }
    toggle.onclick=()=>view(tableList.hidden);
    tableList.addEventListener('click',e=>{
      if(mobile.matches&&e.target.closest('button')){view();toggle.focus({preventScroll:true});}
    });
    mobile.addEventListener('change',()=>view());view();
  }
})();
