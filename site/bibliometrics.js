(() => {
  const pendingStatuses = new Set(["pending", "needs_full_text"]);
  const state = { archive: [], register: [], includePending: false };
  const $ = (selector) => document.querySelector(selector);
  const ui = {
    toggle: $("#include-pending-toggle"), scope: $("#bibliometric-scope-note"),
    total: $("#bibliometric-total"), authors: $("#bibliometric-authors"),
    venues: $("#bibliometric-venues"), years: $("#bibliometric-years"),
    annual: $("#publications-by-year-body"), journals: $("#top-journals-body"),
    journalEvolution: $("#journal-evolution"), authorRanking: $("#top-authors-body"),
    authorEvolution: $("#author-evolution"), quality: $("#bibliometric-quality-note"),
    empty: $("#bibliometric-empty"), content: $("#bibliometric-content"), error: $("#bibliometric-error"),
  };
  if (!ui.toggle) return;
  ui.toggle.disabled=true;globalThis.CILEBibliometricState='loading';

  // Defer both the enrichment module and its independent index scan to
  // explicit use. The module takes over retries after its first successful load.
  const analysisButton = $("#enrichment-statistics-refresh");
  const analysisStatus = $("#enrichment-statistics-status");
  if (analysisButton && analysisStatus && globalThis.CILEPaperProcessing) {
    analysisButton.hidden = false;
    async function showAnalyses() {
      analysisButton.disabled = true;
      analysisStatus.textContent = "Caricamento dello stato delle analisi…";
      try {
        await import(analysisButton.dataset.src);
        analysisButton.removeEventListener("click", showAnalyses);
      } catch {
        analysisButton.disabled = false;
        analysisStatus.textContent = "Impossibile caricare lo stato delle analisi. Riprova.";
      }
    }
    analysisButton.addEventListener("click", showAnalyses);
  }

  // Categories and geography share a single, identity-checked, read-only
  // public index. Never retain failed reads or persist a second data store.
  let pendingIndex, snapshot;
  async function scan() {
    const index = globalThis.CILEPaperProcessing.createIndex(state.register, {loadSummaries:false});
    await index.scan();
    const {attempted, checked, errors, indexRevision} = index.progress;
    // A row that fails the identity check stays unknown. An additional
    // transport or pagination error invalidates the whole snapshot.
    if (errors > attempted - checked) throw Error('statistics_index_incomplete');
    const rows = new Map();
    for (const candidate of state.register) {
      const entry = index.rows.get(candidate.id);
      if (entry.completionVerified) rows.set(candidate.id, {candidate, ...entry});
    }
    const result = {rows, revision:indexRevision};
    if (!errors) snapshot = result;
    return result;
  }
  function publicIndex(refresh = false) {
    if (pendingIndex) return pendingIndex;
    if (refresh) snapshot = null;
    if (snapshot) return Promise.resolve(snapshot);
    pendingIndex = scan().finally(() => { pendingIndex = null; });
    return pendingIndex;
  }
  globalThis.CILEStatistics = {publicIndex};

  import('./geography-statistics.js?v=reading-20261212').catch(() => {
    const note = document.createElement('p');
    note.textContent = 'Il grafico geografico non è disponibile in questo momento.';
    ui.quality.after(note);
  });
  import('./categorisation-statistics.js?v=reading-20261212').then(() => {
    const categorisation = document.querySelector('#categorisation-statistics');
    if (categorisation && ui.content?.parentNode) ui.content.after(categorisation);
  }).catch(() => {
    const note = document.createElement('p');
    note.textContent = 'Le statistiche per categoria non sono disponibili in questo momento.';
    ui.empty.after(note);
  });

  const format = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
  const cell = (tag, value, className = "") => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  };
  const authorsOf = (record) => String(record.authors || "").split(";").map((value) => value.trim()).filter(Boolean);
  const venueOf = (record) => String(record.venue || "").trim();
  const yearOf = (record) => {
    if (record.year === null || record.year === undefined || record.year === "") return null;
    const year = Number(record.year);
    return Number.isInteger(year) && year > 0 ? year : null;
  };
  const pending = () => state.register.filter((record) => pendingStatuses.has(record.reviewStatus));
  const records = () => state.includePending ? state.archive.concat(pending()) : state.archive;

  function counts(values) {
    const result = new Map();
    values.filter((value) => value !== "" && value !== null && value !== undefined)
      .forEach((value) => result.set(value, (result.get(value) || 0) + 1));
    return result;
  }

  function rank(map, limit = 10) {
    return [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "it")).slice(0, limit);
  }

  function yearRange(data) {
    const observed = data.map(yearOf).filter((year) => year !== null);
    if (!observed.length) return [];
    const first = Math.min(...observed);
    const last = Math.max(...observed);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  }

  // Link a count only if the active population and the register coincide.
  function registerCell(key,value,count) {
    const node=cell('th',String(value));
    if(count && state.includePending && !state.archive.length && pending().length===state.register.length){
      const a=document.createElement('a');
      a.href='./index.html?'+key+'='+encodeURIComponent(value);
      a.textContent=String(value);a.title='Apri nel registro';
      node.replaceChildren(a);
    }
    return node;
  }
  function renderAnnual(data) {
    ui.annual.replaceChildren();
    const byYear = counts(data.map(yearOf));
    const years = yearRange(data);
    const maximum = Math.max(1, ...byYear.values());
    let cumulative = 0;
    years.forEach((year) => {
      const value = byYear.get(year) || 0;
      cumulative += value;
      const row = document.createElement("tr");
      const barCell = document.createElement("td");
      const track = document.createElement("span");
      track.className = "bibliometric-bar-track";
      const fill = document.createElement("span");
      fill.className = "bibliometric-bar-fill";
      fill.style.width = `${(value / maximum) * 100}%`;
      track.append(fill);
      barCell.append(track);
      row.append(registerCell("year", year,value), cell("td", String(value)), cell("td", String(cumulative)), barCell);
      ui.annual.append(row);
    });
  }

  function renderJournalRanking(data) {
    ui.journals.replaceChildren();
    const ranking = rank(counts(data.map(venueOf)));
    ranking.forEach(([venue, value], index) => {
      const row = document.createElement("tr");
      row.append(cell("td", String(index + 1)), registerCell("venue",venue,value), cell("td", String(value)), cell("td", `${format.format((value / data.length) * 100)}%`));
      ui.journals.append(row);
    });
    if (!ranking.length) {
      const row = document.createElement("tr");
      const message = cell("td", "Nessun journal/sede disponibile nei metadata correnti.");
      message.colSpan = 4;
      row.append(message);
      ui.journals.append(row);
    }
    return ranking.map(([venue]) => venue);
  }

  function renderAuthorRanking(data) {
    ui.authorRanking.replaceChildren();
    const raw = new Map();
    const fractional = new Map();
    data.forEach((record) => {
      const authors = authorsOf(record);
      authors.forEach((author) => {
        raw.set(author, (raw.get(author) || 0) + 1);
        fractional.set(author, (fractional.get(author) || 0) + 1 / authors.length);
      });
    });
    const ranking = rank(raw);
    ranking.forEach(([author, value], index) => {
      const row = document.createElement("tr");
      row.append(cell("td", String(index + 1)), registerCell("author",author,value), cell("td", String(value)), cell("td", format.format(fractional.get(author) || 0)));
      ui.authorRanking.append(row);
    });
    if (!ranking.length) {
      const row = document.createElement("tr");
      const message = cell("td", "Nessun autore disponibile nei metadata correnti.");
      message.colSpan = 4;
      row.append(message);
      ui.authorRanking.append(row);
    }
    return ranking.map(([author]) => author);
  }

  function renderMatrix(host, data, entities, extractor, label) {
    host.replaceChildren();
    const years = yearRange(data);
    if (!entities.length || !years.length) {
      host.append(cell("p", `Dati insufficienti per l'evoluzione per ${label.toLowerCase()}.`));
      return;
    }
    const table = document.createElement("table");
    table.className = "bibliometric-matrix";
    const thead = document.createElement("thead");
    const header = document.createElement("tr");
    header.append(cell("th", label));
    years.forEach((year) => header.append(cell("th", String(year))));
    thead.append(header);
    table.append(thead);

    const body = document.createElement("tbody");
    const matrix = entities.map((entity) => {
      const byYear = new Map(years.map((year) => [year, 0]));
      data.forEach((record) => {
        const year = yearOf(record);
        if (year !== null && byYear.has(year) && extractor(record).includes(entity)) byYear.set(year, byYear.get(year) + 1);
      });
      return [entity, byYear];
    });
    const maximum = Math.max(1, ...matrix.flatMap(([, byYear]) => [...byYear.values()]));
    matrix.forEach(([entity, byYear]) => {
      const row = document.createElement("tr");
      const name = cell("th", entity);
      name.scope = "row";
      row.append(name);
      years.forEach((year) => {
        const value = byYear.get(year) || 0;
        const valueCell = cell("td", String(value), "matrix-count");
        valueCell.dataset.level = value === 0 ? "0" : String(Math.max(1, Math.ceil((value / maximum) * 4)));
        valueCell.title = `${entity} · ${year}: ${value}`;
        row.append(valueCell);
      });
      body.append(row);
    });
    table.append(body);
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.append(table);
    host.append(scroll);
  }

  function updateMatrix(host, ...args) {
    const disclosure = host.closest("details");
    const draw = () => renderMatrix(host, ...args);
    if (!disclosure) return draw();
    host.replaceChildren();
    if (disclosure.open) draw();
    disclosure.ontoggle = () => {
      if (disclosure.open && !host.childElementCount) draw();
    };
  }

  function renderQuality(data) {
    const withYear = data.filter((record) => yearOf(record) !== null).length;
    const withAuthors = data.filter((record) => authorsOf(record).length).length;
    const withVenue = data.filter((record) => venueOf(record)).length;
    const pct = (value) => data.length ? `${format.format((value / data.length) * 100)}%` : "—";
    ui.quality.textContent = `Metadati disponibili · Anno ${withYear}/${data.length} (${pct(withYear)}) · Autori ${withAuthors}/${data.length} (${pct(withAuthors)}) · Rivista o sede ${withVenue}/${data.length} (${pct(withVenue)}). Le varianti dei nomi restano separate.`;
  }

  function render() {
    const data = records();
    const pendingCount = pending().length;
    const uniqueAuthors = new Set(data.flatMap(authorsOf));
    const uniqueVenues = new Set(data.map(venueOf).filter(Boolean));
    const years = yearRange(data);

    ui.total.textContent = String(data.length);
    ui.authors.textContent = String(uniqueAuthors.size);
    ui.venues.textContent = String(uniqueVenues.size);
    ui.years.textContent = years.length ? `${years[0]}–${years[years.length - 1]}` : "—";
    ui.scope.textContent = state.includePending
      ? `Vista esplorativa con ${pendingCount} record provvisori oltre al corpus valutato. I record in attesa rimangono esclusi dal corpus scientifico.`
      : `Stai consultando il corpus valutato (${state.archive.length} record). Altri ${pendingCount} record sono in attesa.`;

    const browse=$('#open-pending');
    if(browse){
      browse.hidden=!pendingCount||state.includePending;
      browse.textContent='Esplora '+pendingCount+' paper';
      browse.onclick=()=>{
        ui.toggle.checked=true;
        ui.toggle.dispatchEvent(new Event('change'));
        ui.toggle.focus();
      };
    }
    ui.empty.hidden = data.length !== 0;
    ui.content.hidden = data.length === 0;
    globalThis.CILEBibliometricView = data;
    globalThis.dispatchEvent(new Event('cile:bibliometric-view'));
    if (!data.length) return;

    renderAnnual(data);
    const journals = renderJournalRanking(data);
    updateMatrix(ui.journalEvolution, data, journals, (record) => venueOf(record) ? [venueOf(record)] : [], "Journal / sede");
    const authors = renderAuthorRanking(data);
    updateMatrix(ui.authorEvolution, data, authors, authorsOf, "Autore");
    renderQuality(data);
  }

  ui.toggle.addEventListener("change", (event) => {
    state.includePending = event.target.checked;
    render();
  });

  Promise.all([
    fetch("./data/archive.json", { cache: "no-store" }).then((response) => { if (!response.ok) throw new Error("archive unavailable"); return response.json(); }),
    fetch("./data/paper-register.json", { cache: "no-store" }).then((response) => { if (!response.ok) throw new Error("register unavailable"); return response.json(); }),
  ]).then(([archive, register]) => {
    if(!Array.isArray(archive.records)||register.schemaVersion!==1||!Array.isArray(register.records))throw Error('invalid_bibliometric_data');
    state.archive=archive.records;state.register=register.records;ui.toggle.disabled=false;globalThis.CILEBibliometricState='ready';
    render();
  }).catch(() => {
    globalThis.CILEBibliometricState='error';globalThis.CILEBibliometricView=[];
    globalThis.dispatchEvent(new Event('cile:bibliometric-view'));
    ui.scope.textContent='Impossibile caricare i dati bibliografici. Ricarica la pagina.';
    ui.error.hidden = false;
    ui.content.hidden = true;
    ui.empty.hidden = true;
  });
})();
