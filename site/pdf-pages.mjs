/* A single visible page. Both the document and its rendering worker live only
   for the lifetime of the reader. No URLs, form events or PDF actions run. */
import { AnnotationMode, GlobalWorkerOptions, TextLayer, getDocument } from './vendor/pdfjs/pdf.min.mjs';
import { pageText, passageText, textRuns, pageSelection, extendSelection, paintMarks } from './pdf-text.mjs?v=1';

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

export async function renderPages(box, bytes, signal, {onSelection = () => {}, onPage = () => {}} = {}) {
  signal.throwIfAborted();
  const task = getDocument({
    data: bytes, enableXfa: false, useWorkerFetch: false, useWasm: false,
    disableWorkerRendering: true, canvasMaxAreaInBytes: 40_000_000,
  });
  let revision = 0, render, current, canvas, observer, timer, textLayer;
  let marks = [], layer = null, selected = null, pendingDraw = false;
  function clearSelection() {
    if (selected) onSelection(null);
    selected = null;
  }
  function dispose() {
    revision++;
    clearTimeout(timer);
    observer?.disconnect();
    render?.cancel();
    textLayer?.cancel();
    queueMicrotask(() => TextLayer.cleanup());
    layer = null;
    textLayer = null;
    marks = [];
    clearSelection();
    if (canvas) canvas.width = canvas.height = 0;
    canvas = current = render = null;
    void task.destroy().catch(() => {});
    box.replaceChildren();
  }
  signal.addEventListener('abort', dispose, {once:true});

  try {
    const pdf = await task.promise;
    signal.throwIfAborted();
    const total = pdf.numPages;
    let number = 1, zoom = 1, textOnly = false;

    // A coordinate-only notebook can recover a passage from the open PDF.
    // The caller verifies the exact document digest before invoking this.
    async function passage(position) {
      const {page:target, start, end} = position || {};
      if (signal.aborted || !Number.isInteger(target) || target < 1 || target > total ||
          !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
      if (layer && layer.number === target) return passageText(layer.root.textContent,start,end);
      let source;
      try {
        source = await pdf.getPage(target);
        if (signal.aborted) return null;
        const content = await source.getTextContent();
        return signal.aborted ? null : passageText(pageText(content.items),start,end);
      } catch {
        return null;
      } finally {
        if (source && !signal.aborted && source !== current && target !== number) source.cleanup();
      }
    }
    const tools = element('div', '', 'Pagine e ingrandimento');
    tools.className = 'pdf-controls';
    tools.setAttribute('role', 'group');
    const page = element('div', '', 'Lettura del PDF');
    page.className = 'pdf-viewport';
    page.tabIndex = 0;
    page.setAttribute('role', 'region');
    page.setAttribute('aria-description', 'Seleziona un passaggio con il puntatore o con Maiusc e le frecce orizzontali.');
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
      if (signal.aborted || !Number.isInteger(target) || target < 1 || target > total) return;
      if (target === number) {
        if (layer) paintMarks(layer,marks,number,true);
        return;
      }
      number = target;
      return redraw(true);
    }
    function magnify(target) {
      zoom = Math.min(3, Math.max(.5, target));
      redraw(false);
    }
    function redraw(reset) {
      return draw(reset).catch(() => {
        if (signal.aborted) return;
        const message = 'Questa pagina non è leggibile. Prova la vista alternativa o apri il PDF originale.';
        status.textContent = message;
        page.replaceChildren(element('p', message));
      });
    }
    async function draw(reset) {
      const ticket = ++revision;
      render?.cancel();
      textLayer?.cancel();
      textLayer = null;
      layer = null;
      clearSelection();
      pendingDraw = !page.clientWidth;
      if (pendingDraw) return;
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
        const surface = element('div');
        surface.className = 'pdf-surface';
        let root, message = label;
        if (textOnly) {
          const content = await source.getTextContent();
          if (ticket !== revision) return;
          const text = pageText(content.items);
          root = element('p', text.trim() ? text : 'Nessun testo estraibile in questa pagina. Torna alla vista grafica.');
          root.style.fontSize = (18 * zoom) + 'px';
          surface.append(root);
          page.replaceChildren(surface);
          if (!text.trim()) root = null;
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
          surface.style.width = width + 'px';
          surface.append(canvas);
          page.replaceChildren(surface);
          render = source.render({canvas, viewport, annotationMode:AnnotationMode.DISABLE});
          await render.promise;
          if (ticket !== revision) return;
          // A malformed text map must never make the page image unavailable.
          try {
            const content = await source.getTextContent();
            if (ticket !== revision) return;
            const text = pageText(content.items);
            if (text.trim()) {
              if (content.items.length > 20000 || text.length > 1000000) throw Error('large_text_layer');
              const view = source.getViewport({scale:width / base.width});
              root = element('div');
              root.className = 'pdf-text';
              root.style.setProperty('--total-scale-factor', view.scale * view.userUnit);
              surface.append(root);
              textLayer = new TextLayer({container:root, viewport:view, textContentSource:content});
              // Avoid a second pixel rounding step when fitting a narrow panel.
              root.style.width = (view.rotation % 180 ? height : width) + 'px';
              root.style.height = (view.rotation % 180 ? width : height) + 'px';
              await textLayer.render();
              if (ticket !== revision) return;
              // DOM Ranges skip BRs. Real newline nodes preserve the same
              // offsets when switching between a text selection and its image.
              for (const br of root.querySelectorAll('br')) br.replaceWith('\n');
              if (root.textContent !== text) throw Error('text_map_mismatch');
            } else message += '. Nessun testo selezionabile.';
          } catch {
            if (ticket !== revision) return;
            root?.remove();
            root = null;
            message += '. Prova la vista Testo per selezionare un passaggio.';
          }
        }
        if (ticket !== revision) return;
        page.scrollTo(reset ? 0 : page.scrollLeft, page.scrollHeight * y);
        if (root) {
          const ink = element('div');
          ink.className = 'pdf-ink';
          ink.setAttribute('aria-hidden', 'true');
          surface.append(ink);
          layer = {number, root, ink, runs:textRuns(root)};
          paintMarks(layer,marks,number,true);
        }
        status.textContent = message;
        onPage(number);
      } catch (error) {
        if (ticket === revision) throw error;
      } finally {
        if (ticket === revision) page.setAttribute('aria-busy','false');
      }
    }

    await draw(true);
    signal.throwIfAborted();
    document.addEventListener('selectionchange', () => {
      if (!layer) return;
      const span = pageSelection(layer.root,number);
      if (!span) return clearSelection();
      if (selected?.start === span.start && selected.end === span.end) return;
      selected = span;
      onSelection(span);
    }, {signal});

    (box.closest('dialog') || box).addEventListener('keydown', event => {
      if (box.inert || !page.clientWidth || event.defaultPrevented ||
          event.target.closest('.desk-side,.mark-menu,input,textarea,select,[contenteditable],[role=tab]')) return;
      if (event.target === page && layer && event.shiftKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
        extendSelection(layer.root,event);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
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
      if (!start || selected || !document.getSelection()?.isCollapsed) {
        start = null;
        return;
      }
      const end = event.changedTouches[0];
      const dx = end.clientX - start.clientX, dy = end.clientY - start.clientY;
      start = null;
      if (Math.abs(dx) > Math.max(55, 2 * Math.abs(dy))) go(number + (dx < 0 ? 1 : -1));
    }, {signal, passive:true});
    let width = page.clientWidth;
    function reflow() {
      if (signal.aborted || !page.clientWidth) return;
      clearTimeout(timer);
      if (pendingDraw || width !== page.clientWidth && !textOnly) {
        width = page.clientWidth;
        return redraw(pendingDraw);
      }
      width = page.clientWidth;
      if (layer) paintMarks(layer,marks,number,true);
    }
    observer = new ResizeObserver(() => {
      if (!page.clientWidth || signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(reflow, 100);
    });
    observer.observe(page);
    function setMarks(nextMarks) {
      if (signal.aborted) return;
      const active = marks.find(m => m.active)?.id;
      marks = nextMarks;
      if (layer) paintMarks(layer,marks,number,active !== marks.find(m => m.active)?.id);
    }
    return {go, setMarks, reflow, passage, total};
  } catch (error) {
    signal.removeEventListener('abort', dispose);
    if (!signal.aborted) dispose();
    throw error;
  }
}
