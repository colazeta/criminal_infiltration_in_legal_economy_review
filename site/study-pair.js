/* Pair selection belongs to this register view. Shared links carry two public IDs only. */
(() => {
  'use strict';
  function resolve(value, register) {
    if (typeof value !== 'string' || value.length > 220) return null;
    const ids=value.split(',');
    if (ids.length!==2 || ids[0]===ids[1] || !ids.every(id=>/^CAND-[A-Za-z0-9-]{1,100}$/.test(id))) return null;
    const pair=ids.map(id=>register.find(item=>item.id===id));
    return pair.every(Boolean) ? pair : null;
  }
  const key = pair => pair.map(r=>r.id).join(',');
  const publicURL = (base,pair) => globalThis.CILEWorkspace.viewURL(new URL('./',base),{compare:key(pair)}).href;
  function element(tag,text,cls) {
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function button(label,action,cls) {
    const node=element('button',label,cls);
    node.type='button';
    node.addEventListener('click',action);
    return node;
  }
  let css;
  function styles(){
    return css ||= new Promise((resolve,reject)=>{
      const link=element('link');
      link.rel='stylesheet'; link.href='./study-compare.css?v=1';
      link.onload=resolve;
      link.onerror=()=>{link.remove();css=null;reject(Error('comparison_styles'));};
      document.head.append(link);
    });
  }
  function attach({register,openPaper,flush}) {
    const scope=document.getElementById('register');
    const start=document.getElementById('compare-start');
    if (!start) return;
    const tray=element('div',null,'pair-tray');
    tray.hidden=true;
    const status=element('div');
    status.setAttribute('role','status');
    const cancel=button('Annulla',()=>{select(null,false);start.focus();});
    tray.append(status,cancel);
    document.querySelector('.register-table-wrap').before(tray);
    const notice=element('p',null,'pair-notice');
    notice.setAttribute('role','status');notice.hidden=true;
    tray.before(notice);
    let held=null, picking=false, active=null, controller=null;
    function control(node,id){
      const chosen=id===held?.id;
      node.textContent=chosen?'Rimuovi':held?'Confronta':'Scegli';
      node.setAttribute('aria-pressed',String(chosen));
      node.setAttribute('aria-label',node.textContent+' · '+node.title);
    }
    function select(record,enabled=true) {
      held=record; picking=enabled;
      notice.hidden=true;
      start.setAttribute('aria-pressed',String(picking));
      scope.classList.toggle('picking',picking);
      tray.hidden=!picking;
      status.replaceChildren();
      if (picking) {
        status.append(element('strong',held?'Scegli il secondo paper':'Scegli il primo paper'));
        status.append(element('span',held?held.title:'Puoi cambiare pagina o affinare la ricerca.'));
        status.title=held?.title||'';
      }
      for(const b of scope.querySelectorAll('.pick-paper'))control(b,b.dataset.pick);
    }
    start.hidden=false;
    start.addEventListener('click',()=>select(null,!picking));
    function choice(record) {
      const node=button('',()=>{
        if (!picking) return;
        if(!held || held.id===record.id) {select(held?null:record);return;}
        const pair=[held,record];
        flush();
        select(null,false);
        show(pair,'pushState');
      },'pick-paper');
      node.dataset.pick=record.id; node.title=record.title;
      control(node,record.id);
      return node;
    }
    const modal=element('dialog',null,'compare-room');
    modal.setAttribute('aria-labelledby','pair-title');
    const header=element('header');
    const title=element('h2','Confronto tra studi'); title.id='pair-title';
    const copy=button('Copia link',async()=>{
      if(!active)return;
      const link=publicURL(location.href,active), current=active;
      try{
        await navigator.clipboard.writeText(link);
        if(active===current)info.textContent='Link copiato';
      } catch {
        if(active!==current)return;
        const field=element('input');field.value=link;field.readOnly=true;
        field.setAttribute('aria-label','Link al confronto');
        info.replaceChildren(field);field.focus();field.select();
      }
    });
    const swap=button('Scambia',()=>{
      if(!active)return;
      const pair=[...active].reverse();
      if(!globalThis.CILECompare?.swap(modal.querySelector('.comparison'))){
        show(pair,'replaceState');
        return;
      }
      active=pair;
      info.replaceChildren();
      const view=globalThis.CILEWorkspace.readView(location.href);
      history.replaceState(history.state,'',globalThis.CILEWorkspace.viewURL(location.href,{...view,compare:key(pair)}));
    });
    const info=element('div',null,'pair-feedback');
    info.setAttribute('role','status');
    const close=button('Chiudi ×',()=>leave(null));
    header.append(title,swap,copy,close);
    modal.append(header,info);
    document.body.append(modal);
    modal.addEventListener('cancel',e=>{e.preventDefault();leave(null);});
    function dismiss(){
      controller?.abort();
      controller=null;active=null;
      modal.querySelector('.comparison')?.remove();
      if(modal.open)modal.close();
      document.body.classList.remove('pair-open');
    }
    function leave(keep) {
      const pushed=history.state?.cilePair;
      dismiss();
      if(pushed)history.back();
      else {
        const view=globalThis.CILEWorkspace.readView(location.href);
        delete view.compare;
        history.replaceState({},'',globalThis.CILEWorkspace.viewURL(location.href,view));
      }
      select(keep,!!keep);
      if(keep){
        document.getElementById('register-search').focus({preventScroll:true});
        document.getElementById('register-controls').scrollIntoView({block:'nearest'});
      } else start.focus({preventScroll:true});
    }
    async function show(pair,method){
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      active=pair;
      if(method){
        const view=globalThis.CILEWorkspace.readView(location.href);
        const url=globalThis.CILEWorkspace.viewURL(location.href,{...view,paper:'',compare:key(pair)});
        history[method]({cilePair:method==='pushState'||!!history.state?.cilePair},'',url);
      }
      info.replaceChildren();
      const previous=modal.querySelector('.comparison');
      const scroll=method==='replaceState' ? previous?.scrollTop : 0;
      previous?.remove();
      const host=element('div','Caricamento delle schede…','comparison');
      modal.append(host);
      if(!modal.open)modal.showModal();
      document.body.classList.add('pair-open');
      try {
        await Promise.all([styles(),import('./study-compare.js?v=1')]);
        if(signal.aborted)return;
        host.replaceChildren();
        const onOpen=record=>{if(!signal.aborted){dismiss();openPaper(record);}};
        const onReplace=record=>{if(!signal.aborted)leave(pair.find(r=>r.id!==record.id));};
        await globalThis.CILECompare.mount(host,{records:pair,register,signal,onOpen,onReplace});
        if(scroll && !signal.aborted)host.scrollTop=scroll;
      } catch {
        if(!signal.aborted)host.replaceChildren(element('p','Confronto non disponibile. Riprova riaprendo la pagina.'));
      }
    }
    function restore(value){
      if(!value){if(active)dismiss();return;}
      const pair=resolve(value,register);
      if(!pair){
        dismiss();
        notice.textContent='Servono due schede diverse presenti nel registro. Controlla il link al confronto.';
        notice.hidden=false;
        return;
      }
      select(null,false);
      show(pair);
    }
    return {choice,restore};
  }
  globalThis.CILEPair={attach,resolve,publicURL};
})();
