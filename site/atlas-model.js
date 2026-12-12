/* One observation per registered candidate. The two maps use different sources.
   No paper identity, scientific geography or authorship is inferred here. */
((root, factory) => {
  'use strict';
  const api = Object.freeze(factory());
  root.ResearchAtlas = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, () => {
  'use strict';
  const REGISTER = ['id','title','authors','year','venue','doi','sourceLinks',
    'metadataStatus','reviewStatus','accessStatus','registeredAt','topicCode'];
  const TYPES = new Set(['education','healthcare','company','archive','nonprofit',
    'government','facility','other','funder']);
  // Same country code boundary as the existing paper geography reader.
  const ISO = new Set('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' '));
  const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
  const canonical = value => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    return '{' + Object.keys(value).sort()
      .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  };
  async function digest(value) {
    const bytes = new TextEncoder().encode(canonical(value));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
  }
  const doiOf = record => record.doi.trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '');
  const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
  const envelope = (data, fields = []) => exact(data,['schemaVersion','records',...fields])
    && data.schemaVersion === 1 && Array.isArray(data.records) && data.records.length <= 10000;
  const requireData = ok => { if (!ok) throw Error('invalid_atlas_snapshot'); };

  // A repeated candidate key invalidates the association for that key. Never
  // select one of two versions on the basis of array order.
  function index(data) {
    const out = new Map();
    for (const row of data?.records || []) {
      if (typeof row?.id === 'string') out.set(row.id, out.has(row.id) ? null : row);
    }
    return out;
  }

  async function orientation(record, aid, entry, taxonomy) {
    if (!aid || !entry) return null;
    try {
      // Check one identity at a time so an out-of-date row cannot invalidate
      // independent affiliations or the classifications of unrelated papers.
      const result = await globalThis.CILETaxonomy.verify(
        {...taxonomy, records:[entry]}, [record], new Map([[record.id,aid]]));
      return result.get(record.id);
    } catch { return null; }
  }

  function synopsisPlaces(row, entry, aid) {
    const empty = {places:[], placeSource:null, placeEvidence:{}};
    if (!entry || !['proposed','outside_framework','insufficient_evidence'].includes(entry.status)
        || entry.review === 'exception' || !entry.href
        || !['verified_abstract_source','full_text_intro','publisher_summary'].includes(aid?.kind)
        || typeof aid.sourceLabel !== 'string' || !aid.sourceLabel.trim()
        || typeof aid.checkedAt !== 'string' || !validDate(aid.checkedAt.slice(0,10))
        || /(?:token|signature|secret|password|credential|key)=/i.test(new URL(entry.href).search)
        || typeof aid.synopsis !== 'string' || aid.synopsis.trim().length < 70
        || !exact(row,['id','inputSha256','sourceUrl','places'])
        || row.inputSha256 !== entry.inputSha256 || row.sourceUrl !== aid.sourceUrl
        || !Array.isArray(row.places) || row.places.length > ISO.size) return empty;
    const length = aid.synopsis.trim().split(/(?<=[.!?])\s+/u).length;
    const placeEvidence = {};
    for (const place of row.places) {
      if (!exact(place,['country','evidence']) || !ISO.has(place.country)
          || Object.hasOwn(placeEvidence,place.country) || !Array.isArray(place.evidence)
          || !place.evidence.length || !place.evidence.every((n,i,arr) =>
            Number.isInteger(n) && n > (i ? arr[i-1] : 0) && n <= length)) return empty;
      placeEvidence[place.country] = [...place.evidence];
    }
    const places = Object.keys(placeEvidence);
    return places.length ? {places,placeSource:entry.href,placeEvidence} : empty;
  }

  async function affiliationsFor(record, row, frequencies) {
    const empty = {institutions:[], affCountries:[], affSource:null, affStatus:'unavailable'};
    const doi = doiOf(record);
    if (!doi) return {...empty, affStatus:'no_doi'};
    if (frequencies.get(doi) !== 1 || !/^10\.\d{4,9}\/[-a-z0-9._;()/:]+$/.test(doi))
      return {...empty, affStatus:'conflict'};
    if (!exact(row,['id','inputSha256','status','sourceUrl','institutions'])
        || !Array.isArray(row.institutions) || row.inputSha256 !== await digest(record)) return empty;
    if (row.status === 'conflict') return {...empty,affStatus:'conflict'};
    if (typeof row.sourceUrl !== 'string'
        || !/^https:\/\/api\.openalex\.org\/works\/W[1-9]\d{0,14}$/.test(row.sourceUrl)) return empty;
    if (row.status === 'no_affiliation' && !row.institutions.length)
      return {...empty, affSource:row.sourceUrl, affStatus:row.status};
    if (row.status !== 'matched' || !row.institutions.length) return empty;
    const orgs = new Map();
    for (const org of row.institutions) {
      if (!exact(org,['id','name','type','country']) || typeof org.id !== 'string'
          || !/^I[1-9]\d{0,14}$/.test(org.id) || !TYPES.has(org.type)
          || (org.country !== null && !ISO.has(org.country))
          || typeof org.name !== 'string' || org.name !== org.name.trim()
          || org.name.length < 2 || org.name.length > 180
          || /[<>@\u0000-\u001f\u007f]|https?:\/\/|github_pat_|gh[pousr]_|Bearer\s/i.test(org.name))
        return empty;
      if (orgs.has(org.id) && canonical(orgs.get(org.id)) !== canonical(org))
        return {...empty, affStatus:'conflict'};
      orgs.set(org.id,{...org});
    }
    const institutions = [...orgs.values()];
    return {institutions,affCountries:[...new Set(institutions.map(i => i.country).filter(Boolean))].sort(),
      affSource:row.sourceUrl,affStatus:'matched'};
  }

  async function prepare({register, support, taxonomy, places, affiliations}) {
    requireData(envelope(register));
    requireData(support == null || envelope(support));
    requireData(taxonomy == null || (envelope(taxonomy,['method','codebook'])
      && taxonomy.method === 'CILE-ORIENTATION-1' && taxonomy.codebook === '1.0.0'
      && typeof globalThis.CILETaxonomy?.verify === 'function'));
    requireData(places == null || (envelope(places,['method']) && places.method === 'CILE-SYNOPSIS-PLACES-1'));
    requireData(affiliations == null || (envelope(affiliations,['checkedAt']) && validDate(affiliations.checkedAt)));
    requireData(globalThis.crypto?.subtle);
    const aids = index(support), proposals = index(taxonomy), areas = index(places), orgs = index(affiliations);
    const ids = new Set(), frequencies = new Map();
    for (const record of register.records) {
      requireData(exact(record,REGISTER) && typeof record.id === 'string'
        && /^CAND-[A-Za-z0-9-]{1,100}$/.test(record.id) && !ids.has(record.id)
        && ['doi','authors','title','venue'].every(key => typeof record[key] === 'string')
        && record.title.trim() && (record.year === null || Number.isInteger(record.year))
        && Array.isArray(record.sourceLinks));
      ids.add(record.id);
      const doi = doiOf(record);
      frequencies.set(doi,(frequencies.get(doi) || 0) + 1);
    }
    return Promise.all(register.records.map(async record => {
      const aid = aids.get(record.id);
      const [entry, affiliation] = await Promise.all([
        orientation(record,aid,proposals.get(record.id),taxonomy),
        affiliationsFor(record,orgs.get(record.id),frequencies)
      ]);
      return {...record,primary:entry?.primary || null,secondary:entry?.secondary || [],
        status:entry?.status || 'unavailable',...synopsisPlaces(areas.get(record.id),entry,aid?.readingAid),
        ...affiliation};
    }));
  }

  const fold = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
  const set = value => value !== '' && value != null;
  function filter(rows, state = {}) {
    const {from,to,category,place,country,institution,q,international,undated} = state;
    const terms = fold(q).split(/\s+/u).filter(Boolean);
    return rows.filter(r => {
      if (undated === true) {
        if (r.year !== null) return false;
      } else if ((set(from) || set(to)) && (r.year === null
          || (set(from) && !(r.year >= Number(from))) || (set(to) && !(r.year <= Number(to))))) return false;
      if (category && category !== (r.primary || 'unclassified')) return false;
      if (place && !r.places.includes(place)) return false;
      if (country && !r.affCountries.includes(country)) return false;
      if (international === true && r.affCountries.length < 2) return false;
      if (institution && !r.institutions.some(i => i.id === institution && (!country || i.country === country))) return false;
      if (!terms.length) return true;
      const text = fold([r.authors,r.title,r.venue,r.doi].join(' '));
      return terms.every(t => text.includes(t));
    });
  }

  const values = {
    country:r => r.affCountries, place:r => r.places, institution:r => r.institutions.map(i => i.id),
    category:r => [r.primary || 'unclassified'], year:r => r.year == null ? [] : [String(r.year)]
  };
  function counts(rows, field) {
    if (!Object.hasOwn(values,field)) throw Error('invalid_atlas_dimension');
    const result = new Map(), seen = new Set();
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      for (const key of new Set(values[field](r))) result.set(key,(result.get(key) || 0) + 1);
    }
    return result;
  }

  // Every unordered co-affiliation pair counts once per paper, irrespective
  // of how many authors or universities are associated with either country.
  function pairs(rows) {
    const seen = new Set(), edges = new Map();
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const codes = [...new Set(row.affCountries)].sort();
      for (let i=0;i<codes.length;i++) {
        for (const b of codes.slice(i+1)) {
          const a = codes[i], key = a+b;
          if (!edges.has(key)) edges.set(key,{a,b,count:0});
          edges.get(key).count++;
        }
      }
    }
    return [...edges.values()].sort((x,y) => y.count-x.count || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  }
  return {prepare,filter,counts,pairs};
});
