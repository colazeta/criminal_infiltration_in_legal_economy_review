/* A view of existing public sources. No document store, proxy or intake path. */
(() => {
  'use strict';
  const assets = 'https://criminal-infiltration-curator.colazeta-research.workers.dev/api/public-paper-assets';
  const maxBytes = 32 * 1024 * 1024;
  const fail = () => { throw Error('unusable_pdf'); };
  function source(record, support) {
    const {access, retrieval, bibliography} = support || {};
    if (record?.metadataStatus !== 'metadata_verified' || !bibliography || record.id !== support.id ||
        !['title','authors','year','venue','doi'].every(k => record[k] === bibliography[k]) ||
        access?.status !== 'open' || access.kind !== 'public_full_text' || access.source !== 'Governed PDF fetch' ||
        retrieval?.status !== 'full_text' || !access.url || access.url !== retrieval.fullTextUrl) return null;
    const doiMatch = record.doi && record.doi.toLowerCase() === retrieval.resolvedDoi?.toLowerCase();
    if (record.doi && retrieval.resolvedDoi && !doiMatch) return null;
    if (!record.sourceLinks?.includes(access.url) && !(retrieval.matchConfidence === 'high' && doiMatch)) return null;
    // Only public paths on repositories with an observed embedding policy.
    if (/^https:\/\/docs\.iza\.org\/dp\d+\.pdf$/.test(access.url)) {
      return {url:access.url, label:'IZA · Discussion Paper', mode:'pages'};
    }
    if (globalThis.navigator?.pdfViewerEnabled !== false &&
        /^https:\/\/repository\.essex\.ac\.uk\/\d+\/\d+\/(?:[a-zA-Z0-9._()-]|%20)+\.pdf$/.test(access.url)) {
      return {url:access.url, label:'University of Essex · Repository', mode:'native'};
    }
    return null;
  }

  function retained(record, doc) {
    if (!/^[a-f0-9]{64}$/.test(doc?.document_id) || !/^[a-f0-9]{64}$/.test(doc.pdf_sha256) ||
        !Number.isSafeInteger(doc.byte_length) || doc.byte_length < 5 || doc.byte_length > 4194304) return null;
    return {url:assets+'?id='+encodeURIComponent(record.id)+'&document='+doc.document_id,
      label:doc.version_label, attribution:doc.attribution, bytes:doc.byte_length, digest:doc.pdf_sha256, mode:'pages'};
  }

  async function check(bytes, src) {
    if (bytes.length > maxBytes || String.fromCharCode(...bytes.slice(0,5)) !== '%PDF-') fail();
    if (src.digest) {
      if (bytes.length !== src.bytes) fail();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('') !== src.digest) fail();
    }
    return bytes;
  }

  async function read(src, signal) {
    if (src.file) {
      if (src.file.size > maxBytes) fail();
      return check(new Uint8Array(await src.file.arrayBuffer()), src);
    }
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener('abort',stop,{once:true});
    const timeout = setTimeout(stop,30000);
    try {
      const response = await fetch(src.url,{credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',signal:controller.signal});
      if (response.status !== 200 || !/^application\/pdf(;|$)/i.test(response.headers.get('content-type')||'') ||
          Number(response.headers.get('content-length')) > maxBytes) fail();
      const reader = response.body.getReader(), chunks=[];
      let size=0;
      for (;;) {
        const {value,done}=await reader.read();
        if (done) break;
        size+=value.length;
        if (size>maxBytes) fail();
        chunks.push(value);
      }
      return check(new Uint8Array(await new Blob(chunks).arrayBuffer()),src);
    } finally { stop(); clearTimeout(timeout); signal.removeEventListener('abort',stop); }
  }

  const el = (tag,text,cls) => {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  function button(label,fn,cls) {
    const b=el('button',label,cls);
    b.type='button';
    b.addEventListener('click',fn);
    return b;
  }
  function link(label,url) {
    const a=el('a',label);
    a.href=url; a.target='_blank'; a.rel='noopener noreferrer';
    return a;
  }
  let active;
  const styles=new Map();
  function stylesheet(path) {
    if (!styles.has(path)) styles.set(path,new Promise((resolve,reject)=>{
      const s=el('link');
      s.rel='stylesheet'; s.href=path;
      s.onload=resolve;
      s.onerror=()=>{styles.delete(path);s.remove();reject(Error('missing_styles'));};
      document.head.append(s);
    }));
    return styles.get(path);
  }
  function close() { active?.(); }
  function open(parent, src, record) {
    if (!parent.open) return;
    close();
    const view=el('dialog',null,'pdf-room'), head=el('header'), title=el('strong',src.label);
    const ctrl=new AbortController(), {signal}=ctrl;
    const finish=()=>{
      if (signal.aborted) return;
      ctrl.abort(); active=null;
      view.close(); view.remove();
    };
    active=finish;
    view.setAttribute('aria-label','Lettore PDF · '+src.label);
    view.addEventListener('close',finish,{once:true});
    head.append(button('← Chiudi PDF',finish),title);
    if (src.url) head.append(link('Apri alla fonte',src.url));
    const box=el('div',null,'pdf-pages');
    const info=el('p','Apertura del PDF…','pdf-message');
    info.setAttribute('role','status');
    box.append(info);
    view.append(head,box);
    if (src.attribution) view.append(el('small',src.attribution));
    if (src.file) view.append(el('small','Copia locale · Il file resta sul dispositivo. Nessuna associazione al registro.'));
    document.body.append(view);
    view.showModal();
    async function prepareDesk(){
      try {
        const [mod]=await Promise.all([import('./study-desk.mjs?v=1'),stylesheet('./study-desk.css?v=1')]);
        if(signal.aborted)return;
        const desk=mod.mount(view,parent,box,record,signal,src.mode==='native');
        if(desk)return {...desk,fingerprint:mod.fingerprint};
      }catch{
        if(!signal.aborted)view.append(el('small','Scheda affiancata non disponibile. Chiudi il PDF per tornare alla scheda.'));
      }
    }
    const deskReady=prepareDesk();
    if (src.mode==='native') {
      const frame=el('iframe');
      frame.title='PDF · '+src.label;
      frame.setAttribute('credentialless','');
      frame.referrerPolicy='no-referrer';
      frame.src=src.url;
      box.replaceChildren(frame);
      view.append(el('small','Se il browser non mostra tutte le pagine, apri la fonte o scegli una copia locale dalla scheda.'));
      return;
    }
    Promise.all([read(src,signal),import('./pdf-pages.mjs?v=2'),deskReady,stylesheet('./pdf-pages.css?v=2')])
      .then(async([bytes,mod,desk])=>{
        if(signal.aborted)return;
        // PDF.js transfers the input buffer. Bind positions before that transfer.
        const digest=await desk?.fingerprint(bytes);
        if(signal.aborted)return;
        const reader=await mod.renderPages(box,bytes,signal,desk);
        if(!signal.aborted && reader)desk?.connect(reader,digest);
      })
      .catch(()=>{
        if (signal.aborted) return;
        info.textContent=src.file
          ? 'Impossibile visualizzare il file. Scegli un PDF leggibile, senza password, fino a 32 MiB.'
          : 'Impossibile visualizzare il PDF qui. Apri la fonte oppure scegli una copia dal dispositivo.';
        box.replaceChildren(info);
      });
  }
  function controls(parent, record) {
    const bar=el('div',null,'reading-actions'), remote=el('span'), local=el('input');
    const localButton=button('PDF dal dispositivo',()=>local.click());
    localButton.title='Sfoglia una copia locale senza caricarla sul server';
    local.type='file';local.accept='application/pdf,.pdf';local.hidden=true;
    local.addEventListener('change',()=>{
      const file=local.files?.[0]; local.value='';
      if (file && bar.isConnected) open(parent,{file,label:file.name,mode:'pages'},record);
    });
    bar.append(remote,localButton,local);
    function refresh(support,requested) {
      const src=source(record,support);
      if (src) {
        const b=button('Sfoglia PDF',()=>open(parent,src,record),'read-pdf');
        b.title=src.label;
        remote.replaceChildren(b,link('Fonte',src.url));
        if (requested) open(parent,src,record);
      } else {
        const url=globalThis.CILEPaperSheetSupport.safeUrl(support?.retrieval?.bestUrl || record.sourceLinks?.[0]);
        remote.replaceChildren();
        if (requested) remote.append(el('span','PDF non confermato per questa scheda.'));
        if (url) remote.append(link(support?.access?.status==='open' && /\.pdf$/i.test(url) ? 'PDF alla fonte' : 'Consulta la fonte',url));
      }
    }
    return {bar,refresh};
  }
  // Called only for an identity-checked public asset projection.
  function addRetained(box,record,doc) {
    const src=retained(record,doc);
    if (!src) return;
    // The analysis may have loaded while the sheet was in a temporary PDF dialog.
    box.append(button('Sfoglia PDF · '+src.label,()=>{
      if (!box.isConnected) return;
      const parent=document.querySelector('dialog.paper-sheet[open]');
      if (parent) open(parent,src,record);
    },'read-pdf'));
  }
  globalThis.CILEReader={source,retained,check,controls,close,addRetained};
})();
