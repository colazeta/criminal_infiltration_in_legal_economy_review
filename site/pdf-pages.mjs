/* A single visible page. Both the document and its rendering worker live only
   for the lifetime of the reader. No URLs, form events or PDF actions run. */
import { AnnotationMode, GlobalWorkerOptions, getDocument } from './vendor/pdfjs/pdf.min.mjs';

GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

function element(tag, text, label) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (label) {
    node.title = label;
    node.setAttribute('aria-label', label);
  }
  return node;
}

export async function renderPages(box, bytes, signal) {
  signal.throwIfAborted();
  const task = getDocument({
    data: bytes, enableXfa: false, useWorkerFetch: false, useWasm: false,
    disableWorkerRendering: true, canvasMaxAreaInBytes: 40_000_000,
  });
  let revision = 0, render, current, canvas, observer, timer;
  function dispose() {
    revision++;
    clearTimeout(timer);
    observer?.disconnect();
    render?.cancel();
    if (canvas) canvas.width = canvas.height = 0;
    void task.destroy().catch(() => {});
    box.replaceChildren();
  }
  signal.addEventListener('abort', dispose, {once:true});

  try {
    const pdf = await task.promise;
    signal.throwIfAborted();
    const total = pdf.numPages;
    let number = 1, zoom = 1, textOnly = false;
    const tools = element('div', '', 'Pagine e ingrandimento');
    tools.className = 'pdf-controls';
    tools.setAttribute('role', 'group');
    const page = element('div', '', 'Lettura del PDF');
    page.className = 'pdf-viewport';
    page.tabIndex = 0;
    page.setAttribute('role', 'region');
    const status = element('span');
    status.className = 'pdf-announcement';
    status.setAttribute('role','status');

    function button(symbol, label, action) {
      const node = element('button', symbol, label);
      node.type = 'button';
      node.addEventListener('click', action, {signal});
      return node;
    }
    const previous = button('←', 'Pagina precedente', () => go(number - 1));
    const next = button('→', 'Pagina successiva', () => go(number + 1));
    const input = element('input', '', 'Vai alla pagina');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.maxLength = String(total).length;
    input.style.width = Math.max(3, input.maxLength + 1.6) + 'ch';
    function jump() {
      const value = Number(input.value);
      input.value = String(number);
      if (Number.isInteger(value) && value >= 1 && value <= total) go(value);
      else status.textContent = 'Scegli una pagina da 1 a ' + total + '.';
    }
    input.addEventListener('focus', () => input.select(), {signal});
    input.addEventListener('change', jump, {signal});
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); jump(); page.focus(); }
    }, {signal});
    const out = button('−', 'Riduci', () => magnify(zoom - .25));
    const fit = button('100%', 'Adatta alla larghezza', () => magnify(1));
    const plus = button('+', 'Ingrandisci', () => magnify(zoom + .25));
    const mode = button('Testo', 'Mostra il testo della pagina', () => {
      textOnly = !textOnly;
      redraw(true);
    });
    out.className = 'pdf-reduce';
    fit.className = 'pdf-fit';
    mode.className = 'pdf-toggle';
    tools.append(previous, input, element('span', '/ ' + total), next, out, fit, plus, mode);
    box.replaceChildren(tools, page, status);

    function go(target) {
      if (target < 1 || target > total || target === number) return;
      number = target;
      redraw(true);
    }
    function magnify(target) {
      zoom = Math.min(3, Math.max(.5, target));
      redraw(false);
    }
    function redraw(reset) {
      draw(reset).catch(() => {
        if (signal.aborted) return;
        const message = 'Questa pagina non è leggibile. Prova la vista alternativa o apri il PDF originale.';
        status.textContent = message;
        page.replaceChildren(element('p', message));
      });
    }
    async function draw(reset) {
      const ticket = ++revision;
      render?.cancel();
      if (current && number !== current.pageNumber) current.cleanup();
      const focused = document.activeElement;
      previous.disabled = number === 1;
      next.disabled = number === total;
      input.value = String(number);
      fit.textContent = Math.round(100 * zoom) + '%';
      out.disabled = zoom <= .5;
      plus.disabled = zoom >= 3;
      if (tools.contains(focused) && focused.disabled) page.focus({preventScroll:true});
      mode.setAttribute('aria-pressed', String(textOnly));
      page.setAttribute('aria-busy', 'true');
      const label = 'Pagina ' + number + ' di ' + total;
      try {
        const source = await pdf.getPage(number);
        if (ticket !== revision) return;
        current = source;
        const y = reset ? 0 : page.scrollTop / Math.max(1, page.scrollHeight);
        if (textOnly) {
          const content = await source.getTextContent();
          if (ticket !== revision) return;
          const text = content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
          const paragraph = element('p', text || 'Nessun testo estraibile in questa pagina. Torna alla vista grafica.');
          paragraph.style.fontSize = (18 * zoom) + 'px';
          page.replaceChildren(paragraph);
        } else {
          const base = source.getViewport({scale:1});
          if (!(base.width > 0 && base.height > 0)) throw Error('invalid_page');
          const width = Math.max(1, page.clientWidth - 16) * zoom;
          const height = width * base.height / base.width;
          // Bound the backing store on high-density screens and oversized sheets.
          const ratio = Math.min(devicePixelRatio || 1, 2, 8192 / Math.max(width, height),
            Math.sqrt(10_000_000 / (width * height)));
          const viewport = source.getViewport({scale:width * ratio / base.width});
          canvas = element('canvas', '', label);
          canvas.setAttribute('role','img');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          canvas.style.width = width + 'px';
          canvas.style.height = height + 'px';
          page.replaceChildren(canvas);
          render = source.render({canvas, viewport, annotationMode:AnnotationMode.DISABLE});
          await render.promise;
        }
        if (ticket !== revision) return;
        page.scrollTo(reset ? 0 : page.scrollLeft, page.scrollHeight * y);
        status.textContent = label;
      } catch (error) {
        if (ticket === revision) throw error;
      } finally {
        if (ticket === revision) page.setAttribute('aria-busy','false');
      }
    }

    await draw(true);
    signal.throwIfAborted();
    (box.closest('dialog') || box).addEventListener('keydown', event => {
      if (event.target === input || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        go(number + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    }, {signal});
    let start;
    page.addEventListener('touchstart', event => {
      start = event.touches.length === 1 && page.scrollWidth <= page.clientWidth && !textOnly
        ? event.touches[0] : null;
    }, {signal, passive:true});
    page.addEventListener('touchend', event => {
      if (!start) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.clientX, dy = end.clientY - start.clientY;
      start = null;
      if (Math.abs(dx) > Math.max(55, 2 * Math.abs(dy))) go(number + (dx < 0 ? 1 : -1));
    }, {signal, passive:true});
    let width = page.clientWidth;
    observer = new ResizeObserver(() => {
      if (width === page.clientWidth || signal.aborted) return;
      width = page.clientWidth;
      clearTimeout(timer);
      if (!textOnly) timer = setTimeout(() => redraw(false), 100);
    });
    observer.observe(page);
  } catch (error) {
    signal.removeEventListener('abort', dispose);
    if (!signal.aborted) dispose();
    throw error;
  }
}
