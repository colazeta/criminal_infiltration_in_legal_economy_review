/* Client-side bibliography. The public register is the only input. */
(() => {
  'use strict';
  const line = value => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g,' ').trim();
  const idPattern = /^CAND-[A-Za-z0-9-]{1,100}$/;
  function validSource(value) {
    if (typeof value !== 'string' || value !== line(value)) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }

  // Never infer a publication type, split a name into parts, merge by DOI
  // or fill in missing values. Both formats retain provisional status.
  function ris(row) {
    const fields = [['TY','GEN'],['AN',row.id],['TI',row.title]];
    for (const author of row.authors.split(';')) fields.push(['AU',author]);
    fields.push(['PY',row.year],['T2',row.venue],['DO',row.doi]);
    for (const url of row.sourceLinks) fields.push(['UR',url]);
    fields.push(['N1',[
      'Criminal Infiltration · Registro provvisorio', row.id,
      'Metadati '+line(row.metadataStatus), 'Accesso iniziale '+line(row.accessStatus),
      'Revisione '+line(row.reviewStatus)
    ].join(' · ')]);
    return fields.filter(([,v])=>line(v)).map(([k,v])=>k+'  - '+line(v)).join('\r\n')+'\r\nER  -\r\n';
  }

  function cell(value) {
    const text = line(value);
    // Keep an imported cell literal even if a title starts with a formula.
    const quote = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" : '';
    return '"'+quote+text.replaceAll('"','""')+'"';
  }
  function csv(records) {
    const columns = ['ID registro provvisorio','Titolo','Autori','Anno','Sede editoriale','DOI',
      'Fonti','Stato metadati','Accesso iniziale','Stato revisione','Data di registrazione'];
    const rows = records.map(r=>[r.id,r.title,r.authors,r.year,r.venue,r.doi,r.sourceLinks.join(' | '),
      r.metadataStatus,r.accessStatus,r.reviewStatus,r.registeredAt]);
    return '\ufeff'+[columns,...rows].map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  }

  function serialise(records, format) {
    if (!Array.isArray(records) || !records.length) throw Error('empty_selection');
    const seen = new Set();
    for (const row of records) {
      if (typeof row?.id!=='string' || !idPattern.test(row.id) || seen.has(row.id) ||
          !['title','metadataStatus','reviewStatus','accessStatus'].every(k=>typeof row[k]==='string' && line(row[k])) ||
          !['authors','venue','doi','registeredAt'].every(k=>typeof row[k]==='string') ||
          !(row.year===null || Number.isInteger(row.year)) ||
          !Array.isArray(row.sourceLinks) || !row.sourceLinks.every(validSource)) throw Error('invalid_record');
      seen.add(row.id);
    }
    if (format==='ris') return records.map(ris).join('\r\n');
    if (format==='csv') return csv(records);
    throw Error('invalid_format');
  }

  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  function download(records, format) {
    const type = format==='ris' ? 'application/x-research-info-systems' : 'text/csv';
    const file = new Blob([serialise(records,format)],{type:type+';charset=utf-8'});
    const link = element('a');
    link.href = URL.createObjectURL(file);
    link.download = 'infiltrazione-registro-'+records.length+'.'+format;
    document.body.append(link);
    try { link.click(); }
    finally {
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),3000);
    }
  }

  function open(records, opener) {
    if (document.querySelector('.reading-export[open]')) return;
    if (!document.querySelector('link[data-reading-export]')) {
      const style = element('link');
      style.rel='stylesheet';
      style.href='./reading-export.css?v=1';
      style.dataset.readingExport='';
      style.onerror=()=>style.remove();
      document.head.append(style);
    }
    const selected = records.slice();
    const dialog = element('dialog');
    dialog.className='reading-export';
    const close = element('button','Chiudi');
    close.type='button';
    close.addEventListener('click',()=>dialog.close());
    const title = element('h2','Esporta bibliografia');
    title.id='reading-export-title';
    const heading=element('div');
    heading.append(title,close);
    const count = selected.length.toLocaleString('it-IT') + (selected.length===1 ? ' riferimento' : ' riferimenti');
    const summary = element('p',selected.length ? count+' dal registro provvisorio.' : 'Nessun riferimento da esportare.');
    summary.id='reading-export-count';
    dialog.setAttribute('aria-labelledby',title.id);
    dialog.setAttribute('aria-describedby',summary.id);
    dialog.append(heading,summary);
    if (selected.length) {
      const feedback = element('p');
      feedback.setAttribute('role','status');
      for (const [format,description] of [
        ['ris','Per Zotero e altri gestori bibliografici'],
        ['csv','Per Excel e altri fogli di calcolo']
      ]) {
        const button = element('button');
        button.type='button';
        button.className='export-format';
        button.append(element('strong','Scarica '+format.toUpperCase()),element('span',description));
        const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','0 0 24 24');
        icon.setAttribute('width','22');
        icon.setAttribute('height','22');
        icon.setAttribute('aria-hidden','true');
        const path = document.createElementNS(icon.namespaceURI,'path');
        path.setAttribute('d','M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5');
        icon.append(path);
        button.append(icon);
        button.addEventListener('click',()=>{
          try {
            download(selected,format);
            feedback.textContent='Download '+format.toUpperCase()+' richiesto.';
          } catch {
            feedback.textContent='Esportazione non riuscita. Ricarica il registro e riprova.';
          }
        });
        dialog.append(button);
      }
      dialog.append(element('small','Il registro comprende anche lavori in attesa di valutazione. Per ogni voce trovi lo stato della revisione, dei metadati e dell’accesso iniziale.'),feedback);
    }
    dialog.addEventListener('close',()=>{
      dialog.remove();
      if (opener?.isConnected) opener.focus({preventScroll:true});
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }
  globalThis.CILEExport = {open,serialise};
})();
