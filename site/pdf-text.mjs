/* Offsets are UTF-16 indices in one PDF.js page. Keep extraction order and
   explicit line breaks identical in the graphical and reflowable views. */
export function pageText(items) {
  return items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('');
}

export function passageText(text, start, end) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 ||
      end <= start || end > text.length) return null;
  const raw = text.slice(start, end);
  return raw.trim() ? raw : null;
}

export function selectionSpan(text, start, end, page) {
  const raw = passageText(text,start,end);
  if (!raw) return null;
  const passage = raw.trim();
  start += raw.length - raw.trimStart().length;
  return {page, start, end:start + passage.length, text:passage};
}

// Return only slices that have selectable glyphs. Each Range must stay in
// one text node to avoid the duplicate rectangles of absolutely placed spans.
export function fragments(runs, mark, text) {
  const {start, end} = mark;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 ||
      end <= start || end > text.length ||
      (mark.text !== undefined && text.slice(start, end) !== mark.text)) return [];
  const parts = [];
  for (const run of runs) {
    if (run.start >= end) break;
    if (run.end <= start) continue;
    parts.push({node:run.node, from:Math.max(0, start - run.start), to:Math.min(end,run.end) - run.start});
  }
  return parts;
}

function offset(root, node, pos) {
  const prefix = document.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(node, pos);
  return prefix.toString().length;
}

export function pageSelection(root, page) {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const start = offset(root, range.startContainer, range.startOffset);
  return selectionSpan(root.textContent, start, start + range.toString().length, page);
}

// A paragraph and a positioned layer have very different DOM structures.
// The shared index relates both to exactly the same per-page source text.
export function textRuns(root) {
  const runs = [], iterator = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let length = 0, node;
  while ((node = iterator.nextNode())) {
    const start = length;
    length += node.length;
    if (node.data.trim()) runs.push({node, start, end:length});
  }
  return runs;
}

export function paintMarks(layer, marks, page, seek) {
  const {ink, root, runs} = layer;
  const bounds = ink.getBoundingClientRect();
  const text = root.textContent;
  const doc = document.createDocumentFragment(), range = document.createRange();
  let active;
  for (const mark of marks) {
    if (mark.page !== page || !['method','finding','taxonomy'].includes(mark.kind)) continue;
    for (const {node,from,to} of fragments(runs,mark,text)) {
      range.setStart(node,from);
      range.setEnd(node,to);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        const patch = document.createElement('span');
        patch.className = 'pdf-mark pdf-' + mark.kind;
        if (mark.active) {
          patch.classList.add('is-active');
          active ||= patch;
        }
        patch.style.left = rect.left - bounds.left + 'px';
        patch.style.top = rect.top - bounds.top + 'px';
        patch.style.width = rect.width + 'px';
        patch.style.height = rect.height + 'px';
        doc.append(patch);
      }
    }
  }
  ink.replaceChildren(doc);
  if (active && seek) active.scrollIntoView({block:'center', inline:'nearest'});
}

// Shift + arrows in the focused viewport also works without caret browsing.
export function extendSelection(root, event) {
  const sel = document.getSelection();
  if (!sel?.modify) return;
  event.preventDefault();
  const forward = event.key === 'ArrowRight';
  if (!root.contains(sel.focusNode) || !root.contains(sel.anchorNode)) {
    sel.selectAllChildren(root);
    if (forward) sel.collapseToStart();
    else sel.collapseToEnd();
  }
  sel.modify('extend', forward ? 'forward' : 'backward', event.ctrlKey || event.altKey ? 'word' : 'character');
  if (!root.contains(sel.focusNode)) sel.extend(root,forward ? root.childNodes.length : 0);
}
