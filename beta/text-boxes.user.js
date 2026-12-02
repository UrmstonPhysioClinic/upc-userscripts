// ==UserScript==
// @name         UPC Look: Auto-expanding text boxes (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      1.4
// @upc-was      textarea-autogrow.user.js
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/text-boxes.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/text-boxes.user.js
// @description  Makes multi-line text boxes and rich text editors in Halaxy grow to fit their content instead of scrolling; editors show every toolbar button and start single-spaced; "- " lines carry on in clinical notes.
// @match        https://*.halaxy.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  if (window.__hxTextBoxes) return;   // a second copy (an old stand-alone install) does nothing
  window.__hxTextBoxes = true;

  // Optional cap in pixels (e.g. 600). Leave as 0 for no cap: the box always fits its text.
  const MAX_HEIGHT = 0;

  const SKIP = 'textarea[readonly], textarea[aria-hidden="true"], .cke textarea';

  // Rich text editors (CKEditor 5): Halaxy caps them at 350px (800px in the composer) and
  // scrolls. Remove the cap so they grow with their content. Minimum heights and full-screen
  // mode are left as Halaxy has them; CKEditor keeps its toolbar pinned while you scroll.
  const editorCss = `
    div.ck-editor:not(.fullscreen) .ck-editor__editable,
    div.ck-editor:not(.fullscreen) .ck-editor__editable_inline {
      max-height: ${MAX_HEIGHT > 0 ? MAX_HEIGHT + 'px' : 'none'} !important;
    }
    .ck.ck-toolbar.upc-tb-all > .ck-toolbar__items { flex-wrap: wrap !important; }
  `;
  const editorStyle = document.createElement('style');
  editorStyle.textContent = editorCss;
  (function addStyle() {
    const target = document.head || document.documentElement;
    if (target) target.appendChild(editorStyle);
    else setTimeout(addStyle, 10);
  })();

  function fit(ta) {
    if (!(ta instanceof HTMLTextAreaElement) || ta.matches(SKIP)) return;
    if (!ta.offsetParent && getComputedStyle(ta).position !== 'fixed') return; // hidden: fit later when shown

    // Remember scroll positions so the page (or a modal) doesn't jump while we measure.
    const scrollers = [];
    for (let el = ta.parentElement; el; el = el.parentElement) {
      if (el.scrollTop) scrollers.push([el, el.scrollTop]);
    }
    const winY = window.scrollY;

    const cs = getComputedStyle(ta);
    const borders = cs.boxSizing === 'border-box'
      ? parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
      : -(parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom));

    ta.style.setProperty('height', 'auto', 'important'); // natural height, never smaller than its rows
    let h = ta.scrollHeight + borders;
    const capped = MAX_HEIGHT > 0 && h > MAX_HEIGHT;
    if (capped) h = MAX_HEIGHT;

    ta.style.setProperty('height', h + 'px', 'important');
    ta.style.setProperty('overflow-y', capped ? 'auto' : 'hidden', 'important');
    ta.dataset.hxAutogrow = h;

    scrollers.forEach(([el, top]) => { el.scrollTop = top; });
    if (window.scrollY !== winY) window.scrollTo(window.scrollX, winY);
  }

  // Re-fit when a hidden box (e.g. in a modal or tab) becomes visible or changes width.
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const ta = e.target;
      if (e.contentRect.width && ta.dataset.hxWidth !== String(e.contentRect.width)) {
        ta.dataset.hxWidth = e.contentRect.width;
        fit(ta);
      }
    }
  });

  // Halaxy (or another script) resetting the inline height: put ours back.
  const styleWatch = new MutationObserver((muts) => {
    for (const m of muts) {
      const ta = m.target;
      if (ta.dataset.hxAutogrow && ta.style.height !== ta.dataset.hxAutogrow + 'px') fit(ta);
    }
  });

  function attach(ta) {
    if (ta.dataset.hxAttached) return;
    ta.dataset.hxAttached = '1';
    ro.observe(ta);
    styleWatch.observe(ta, { attributes: true, attributeFilter: ['style'] });
    fit(ta);
  }

  function scan(root) {
    if (root.tagName === 'TEXTAREA') attach(root);
    else if (root.querySelectorAll) root.querySelectorAll('textarea').forEach(attach);
  }

  // Typing, pasting, focus.
  document.addEventListener('input', (e) => fit(e.target), true);
  document.addEventListener('focusin', (e) => fit(e.target), true);

  // Text set by code (Halaxy loading a saved note, other userscripts inserting text) fires no input event.
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  Object.defineProperty(HTMLTextAreaElement.prototype, 'value', {
    configurable: true,
    enumerable: desc.enumerable,
    get: desc.get,
    set(v) {
      desc.set.call(this, v);
      if (this.dataset.hxAttached) requestAnimationFrame(() => fit(this));
    },
  });

  // Rich text editors' toolbars (CH, 2 Dec 2026): every button shown, on as many rows as it takes, instead of the
  // ones that don't fit going under "Show more items" (the three dots). CKEditor 5 (35.2.1 in Halaxy) groups them when
  // its toolbar is made with shouldGroupWhenFull, which can't be changed afterwards, so the grouping is switched off
  // and the grouped buttons put back. Single spacing by default (CH, 2 Dec 2026): in editors whose paragraph menu
  // offers "Single space" (Halaxy's div.single-spacing; notes saved before Dec 2026 open in this kind), an empty
  // editor's first line becomes single-spaced as typing starts. Newer notes are single-spaced already
  // (Halaxy's customParagraph, saved as div.ck-customParagraph).
  const editorsDone = new WeakSet();
  function showAllButtons(ed) {
    const tb = ed.ui && ed.ui.view && ed.ui.view.toolbar;
    const b = tb && tb._behavior;
    if (!tb || !tb.element || !b || !b.groupedItems || b.upcAll) return;
    b.upcAll = true;
    b._updateGrouping = function () { /* never group: every button stays on the toolbar */ };
    while (b.groupedItems.length) b._ungroupFirstItem();
    tb.element.classList.remove('ck-toolbar_grouping');
    tb.element.classList.add('upc-tb-all');
  }
  function singleSpaceName(ed) {
    try {
      const o = ((ed.config.get('heading') || {}).options || []).find((x) => x.view && [].concat(x.view.classes || []).includes('single-spacing'));
      return o && ed.model.schema.isRegistered(o.model) ? o.model : null;
    } catch (e) { return null; }
  }
  const emptyParagraph = (root) => root.childCount === 1 && root.getChild(0).is('element', 'paragraph') && root.getChild(0).isEmpty;
  function singleByDefault(ed) {
    const name = singleSpaceName(ed);
    const root = ed.model.document.getRoot();
    if (!name || !root) return;
    // Enter after a single-spaced line: the editor treats the spacing menu as headings, and a new line after a
    // heading is made a paragraph (double-spaced). Kept single instead, in the same step, so Undo takes it back too.
    const enter = ed.commands.get('enter');
    if (enter) enter.on('afterExecute', (evt, data) => {
      const p = ed.model.document.selection.getFirstPosition().parent;
      const prev = p && p.previousSibling;
      if (data && data.writer && p.is('element', 'paragraph') && p.isEmpty && prev && prev.is('element', name)) data.writer.rename(p, name);
    }, { priority: 'low' });
    if (!emptyParagraph(root)) return;
    const off = () => ed.model.document.off('change:data', first);
    // Halaxy loading a saved note is not undoable: a note that loads with text in it is left as it is.
    function first(evt, batch) {
      if (!batch || !batch.isUndoable) { if (!emptyParagraph(root)) off(); return; }
      off();
      const p = root.childCount === 1 && root.getChild(0);
      if (p && p.is('element', 'paragraph')) ed.model.enqueueChange({ isUndoable: false }, (w) => w.rename(p, name));
    }
    ed.model.document.on('change:data', first);
  }
  // "- " lines in clinical notes (CH, 2 Dec 2026), as in Task stamps' boxes: Enter on a "- " line starts the next
  // line with "- "; Enter on an empty "- " line ends the list (the "- " goes, leaving a plain line); Shift+Enter is a
  // plain new line; Backspace on an empty "- " takes the "- " off. Only the note itself (not emails or letters, nor a
  // pop-up's editor on the note page). A line is a block's text between line breaks (Shift+Enter) or its ends.
  const notePage = () => /\/patient\/\d+\/clinical\/(category\/note\/id\/\d+|\d+\/?$)/.test(location.pathname);
  function lineOf(block, offset) {
    let start = 0, end = block.maxOffset;
    for (const c of block.getChildren()) {
      if (!c.is('element', 'softBreak')) continue;
      if (c.startOffset < offset) start = c.endOffset;
      else if (end === block.maxOffset) end = c.startOffset;
    }
    let text = '';
    for (const c of block.getChildren()) {
      if (c.is('$text') && c.endOffset > start && c.startOffset < end) text += c.data.slice(Math.max(0, start - c.startOffset), Math.min(c.offsetSize, end - c.startOffset));
    }
    return { start, end, text };
  }
  function dashLines(ed) {
    const model = ed.model;
    const enter = ed.commands.get('enter');
    if (enter) enter.on('afterExecute', (evt, data) => {
      const w = data && data.writer;
      const pos = model.document.selection.getFirstPosition();
      const block = pos && pos.parent;
      const prev = block && block.previousSibling;
      if (!w || !prev || !prev.is('element') || !model.schema.checkChild(block, '$text') || pos.offset !== 0) return;
      const line = lineOf(prev, prev.maxOffset);
      if (!/^-[ \t]/.test(line.text) && line.text !== '-') return;
      if (/^-[ \t]*$/.test(line.text) && block.isEmpty) {   // an empty "- ": the list ends here
        w.remove(block);
        w.remove(w.createRange(w.createPositionAt(prev, line.start), w.createPositionAt(prev, line.end)));
        w.setSelection(prev, line.start);
        return;
      }
      w.insertText('- ', pos);
    }, { priority: 'lowest' });
    ed.editing.view.document.on('delete', (evt, data) => {
      if (data.direction !== 'backward') return;
      const sel = model.document.selection;
      if (!sel.isCollapsed) return;
      const pos = sel.getFirstPosition();
      const line = lineOf(pos.parent, pos.offset);
      if (pos.offset !== line.end || !/^-[ \t]+$/.test(line.text)) return;
      model.change((w) => w.remove(w.createRange(w.createPositionAt(pos.parent, line.start), w.createPositionAt(pos.parent, line.end))));
      data.preventDefault();
      evt.stop();
    }, { priority: 'high' });
  }

  function setUpEditor(ed, el) {
    if (!ed || editorsDone.has(ed)) return;
    editorsDone.add(ed);
    const go = () => {
      try { showAllButtons(ed); } catch (e) { console.warn('[upc-text-boxes] toolbar', e); }
      try { singleByDefault(ed); } catch (e) { console.warn('[upc-text-boxes] spacing', e); }
      try { if (notePage() && el && !el.closest('.modal, .modal-dialog, .upc-dialog')) dashLines(ed); } catch (e) { console.warn('[upc-text-boxes] dashes', e); }
    };
    if (ed.state === 'ready') go(); else if (ed.once) ed.once('ready', go);
  }
  const findEditors = () => document.querySelectorAll('.ck-editor__editable').forEach((el) => setUpEditor(el.ckeditorInstance, el));

  function start() {
    scan(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n));
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', () => document.querySelectorAll('textarea[data-hx-attached]').forEach(fit));
    findEditors();
    setInterval(findEditors, 1000);   // editors are made after their element appears; a light look once a second
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
