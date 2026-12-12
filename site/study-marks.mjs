/* Private reading positions. No article text or file names in the portable file. */
export const kinds = Object.freeze({method:'Metodo',finding:'Risultato',taxonomy:'Tassonomia'});
export const taxonomy = Object.freeze({aetiology:'Eziologia',diagnosis:'Diagnosi',screening:'Screening',
  therapy:'Terapia',prognosis:'Prognosi',prevention:'Prevenzione'});
export const limits = Object.freeze({marks:150, text:2400, note:1000, file:1048576});
const books = new Map();
const version = 'cile-personal-positions-1';
const requireValue = condition => {if (!condition) throw Error('invalid_book');};
const exact = (obj,keys) => obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const ref = ({page,start,end}) => [page,start,end].join('-');
const position = ({page,start,end,kind,category,note}) => ({page,start,end,kind,category,note});
const order = (a,b) => a.page-b.page || a.start-b.start || a.end-b.end;
function checked(mark,total){
  requireValue(exact(mark,['page','start','end','kind','category','note']));
  const {page,start,end,kind,category,note}=mark;
  requireValue(Number.isSafeInteger(page) && page>=1 && page<=total);
  requireValue(Number.isSafeInteger(start) && start>=0 && Number.isSafeInteger(end) &&
    end>start && end-start<=limits.text);
  requireValue(typeof kind==='string' && Object.hasOwn(kinds,kind));
  requireValue(typeof category==='string' && (kind==='taxonomy' ? Object.hasOwn(taxonomy,category) : category===''));
  requireValue(typeof note==='string' && note.length<=limits.note && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(note));
  return position(mark);
}
export function notebook(recordId,digest,reader){
  requireValue(typeof recordId==='string' && /^CAND-[A-Za-z0-9-]{1,100}$/.test(recordId));
  requireValue(typeof digest==='string' && /^[a-f0-9]{64}$/.test(digest));
  const key=recordId+'|'+digest;
  // A refresh clears memory. Only the reader can initiate download and reimport.
  const entries=books.get(key) || new Map();
  function store(mark,text){
    const row=checked(position(mark),reader.total);
    requireValue(typeof text==='string' && text.trim() && text.length===row.end-row.start);
    const id=ref(row);
    if(!entries.has(id) && entries.size>=limits.marks)throw Error('book_full');
    entries.set(id,Object.freeze({...row,id,text}));
    books.set(key,entries);
    return id;
  }
  function list(){return [...entries.values()].sort(order);}
  function dump(){
    return JSON.stringify({version,recordId,documentSha256:digest,positions:list().map(position)},null,2);
  }
  async function restore(content,signal){
    requireValue(typeof content==='string' && content.length<=limits.file);
    const saved=JSON.parse(content);
    requireValue(exact(saved,['version','recordId','documentSha256','positions']) && saved.version===version);
    if(saved.recordId!==recordId || saved.documentSha256!==digest)throw Error('wrong_pdf');
    requireValue(Array.isArray(saved.positions) && saved.positions.length<=limits.marks);
    const seen=new Set(), pending=[];
    for(const input of saved.positions){
      const row=checked(input,reader.total),id=ref(row);
      requireValue(!seen.has(id));
      seen.add(id);
      if(entries.has(id))continue;
      signal.throwIfAborted();
      const text=await reader.passage(row);
      requireValue(typeof text==='string' && text.trim() && text.length===row.end-row.start);
      pending.push({row,text});
    }
    // Commit once, only after every position was checked. Preserve any newer edits.
    signal.throwIfAborted();
    const additions=pending.filter(({row})=>!entries.has(ref(row)));
    if(entries.size+additions.length>limits.marks)throw Error('book_full');
    for(const {row,text} of additions)store(row,text);
    return additions.length;
  }
  return {
    list,dump,restore,
    get:id=>entries.get(id),
    add:(span,kind,category='')=>store({...span,kind,category,note:entries.get(ref(span))?.note||''},span.text),
    edit:(id,kind,category,note)=>{
      const row=entries.get(id);
      requireValue(!!row);
      return store({...row,kind,category,note},row.text);
    },
    remove:id=>{entries.delete(id);if(!entries.size)books.delete(key);},
  };
}
