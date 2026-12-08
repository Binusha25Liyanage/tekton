/* Formatting helpers for the Documents ribbon.
 *   TextTools        wrap the selection in a styled span, change case
 *   ParagraphTools   paragraphs in the selection: spacing, line spacing, shading, borders, indents, sort, list styles
 *   FormatPainter    copy formatting from one place, paint it onto the next selection
 *   Structure        repairs invalid nesting the browser creates (a list or table inside a <p>)
 */
(() => {
  'use strict';
  const TK = window.TK;

  const BLOCK_SEL = 'p,h1,h2,h3,h4,h5,h6,blockquote,li,div,td,th';
  const CONTAINER_SEL = 'p,h1,h2,h3,h4,h5,h6,blockquote,li,div,table,ul,ol';

  // =====================================================================
  class TextTools {
    constructor(editor) {
      this.editor = editor;
    }

    /** Wraps every selected piece of text in its own <span style="…"> (innermost, so it wins).
     *  Done by hand rather than with execCommand, which would strip other sizes / fonts / colours. */
    wrapSelection(style) {
      const sel = window.getSelection();
      if (!sel.rangeCount || sel.isCollapsed) return [];
      const spans = [];
      this.selectedTextSegments().forEach(({ node, start, end }) => {
        if (!node.data.slice(start, end).length) return;
        let t = node;
        if (end < t.data.length) t.splitText(end);
        if (start > 0) t = t.splitText(start);
        const parent = t.parentElement;
        if (parent && parent.tagName === 'SPAN' && parent.childNodes.length === 1) {   // reuse a span that holds only this text
          Object.assign(parent.style, style);
          spans.push(parent);
          return;
        }
        const span = document.createElement('span');
        Object.assign(span.style, style);
        t.replaceWith(span);
        span.appendChild(t);
        spans.push(span);
      });
      if (spans.length) {                                        // keep the selection on the styled text
        const r = document.createRange();
        r.setStart(spans[0].firstChild, 0);
        const last = spans[spans.length - 1].lastChild;
        r.setEnd(last, last.data.length);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      return spans;
    }

    /** Text nodes (with start/end offsets) covered by the selection. */
    selectedTextSegments() {
      const sel = window.getSelection();
      if (!sel.rangeCount) return [];
      const range = sel.getRangeAt(0);
      const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const segs = [];
      let n;
      while ((n = walker.nextNode())) {
        if (!range.intersectsNode(n)) continue;
        const start = n === range.startContainer ? range.startOffset : 0;
        const end = n === range.endContainer ? range.endOffset : n.data.length;
        if (end > start) segs.push({ node: n, start, end });
      }
      return segs;
    }

    static CASES = {
      sentence: (t) => t.toLowerCase().replace(/(^\s*|[.!?]\s+)([a-zÀ-ɏ])/g, (m, a, b) => a + b.toUpperCase()),
      lower: (t) => t.toLowerCase(),
      upper: (t) => t.toUpperCase(),
      title: (t) => t.toLowerCase().replace(/(^|[\s\-(/"'])([a-zÀ-ɏ])/g, (m, a, b) => a + b.toUpperCase()),
      toggle: (t) => [...t].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join(''),
    };

    /** Change case without losing any formatting (edits text nodes in place). */
    changeCase(mode) {
      const segs = this.selectedTextSegments();
      if (!segs.length) return false;
      const full = segs.map((s) => s.node.data.slice(s.start, s.end)).join('');
      const out = TextTools.CASES[mode](full);
      if (out.length !== full.length) return false;
      let pos = 0;
      segs.forEach((s) => {
        const len = s.end - s.start;
        const d = s.node.data;
        s.node.data = d.slice(0, s.start) + out.slice(pos, pos + len) + d.slice(s.end);
        pos += len;
      });
      const r = document.createRange();
      r.setStart(segs[0].node, segs[0].start);
      const last = segs[segs.length - 1];
      r.setEnd(last.node, last.end);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
  }

  // =====================================================================
  class ParagraphTools {
    constructor(editor, keeper) {
      this.editor = editor;
      this.keeper = keeper;
    }

    /** Leaf block elements touched by the selection (creates a <p> if the caret is in bare text). */
    blocks() {
      const sel = window.getSelection();
      let range = sel.rangeCount && this.editor.contains(sel.anchorNode) ? sel.getRangeAt(0) : this.keeper.range;
      if (!range) return [];
      const leaf = (el) => !el.querySelector(CONTAINER_SEL);
      let list = [...this.editor.querySelectorAll(BLOCK_SEL)].filter((el) => range.intersectsNode(el) && leaf(el));
      if (!list.length) {
        document.execCommand('formatBlock', false, '<p>');
        range = sel.getRangeAt(0);
        list = [...this.editor.querySelectorAll(BLOCK_SEL)].filter((el) => range.intersectsNode(el) && leaf(el));
      }
      return list.filter((el) => el !== this.editor);
    }

    style(prop, value) {
      this.blocks().forEach((b) => { b.style[prop] = value; });
    }

    lineSpacing(v) { this.style('lineHeight', String(v)); }

    spaceBefore(pt) { this.style('marginTop', `${pt}pt`); }

    spaceAfter(pt) { this.style('marginBottom', `${pt}pt`); }

    indent(side, cm) { this.style(side === 'left' ? 'marginLeft' : 'marginRight', cm ? `${cm}cm` : ''); }

    shading(color) { this.style('backgroundColor', color || ''); }

    borders(kind) {
      const line = '1px solid #000000';
      this.blocks().forEach((b) => {
        const s = b.style;
        if (kind === 'none') { s.border = ''; s.borderTop = s.borderBottom = s.borderLeft = s.borderRight = ''; return; }
        if (kind === 'all') { s.border = line; return; }
        if (kind === 'top') s.borderTop = line;
        if (kind === 'bottom') s.borderBottom = line;
        if (kind === 'left') s.borderLeft = line;
        if (kind === 'right') s.borderRight = line;
      });
    }

    /** Current paragraph measurements for the Layout tab boxes. */
    current() {
      const b = this.blocks()[0];
      if (!b) return null;
      const cs = getComputedStyle(b);
      const px2cm = (v) => Math.round((parseFloat(v) * 2.54 / 96) * 100) / 100;
      const px2pt = (v) => Math.round(parseFloat(v) * 0.75 * 10) / 10;
      return { left: px2cm(cs.marginLeft), right: px2cm(cs.marginRight), before: px2pt(cs.marginTop), after: px2pt(cs.marginBottom) };
    }

    /** Sort the selected paragraphs / list items alphabetically. */
    sort(desc = false) {
      const blocks = this.blocks();
      if (blocks.length < 2) return false;
      const parent = blocks[0].parentNode;
      if (!blocks.every((b) => b.parentNode === parent)) return false;
      const anchor = blocks[blocks.length - 1].nextSibling;
      const sorted = [...blocks].sort((a, b) => a.textContent.trim().localeCompare(b.textContent.trim(), undefined, { numeric: true, sensitivity: 'base' }));
      if (desc) sorted.reverse();
      sorted.forEach((b) => parent.insertBefore(b, anchor));
      return true;
    }

    /** Bullet / numbering style of the list at the caret. */
    listStyle(type) {
      const el = this.keeper.anchorElement();
      const list = el && el.closest('ul,ol');
      if (list) list.style.listStyleType = type;
    }
  }

  // =====================================================================
  class FormatPainter {
    constructor(view) {
      this.view = view;
      this.fmt = null;
      this.sticky = false;
      view.el.editor.addEventListener('mouseup', () => setTimeout(() => this.paint(), 0));
    }

    get armed() { return !!this.fmt; }

    pick(sticky = false) {
      if (this.fmt) { this.cancel(); return; }
      const el = this.view.keeper.anchorElement();
      if (!el) return;
      const cs = getComputedStyle(el);
      const q = (c) => document.queryCommandState(c);
      let bg = '', n = el;
      while (n && n !== this.view.el.editor && !bg) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') bg = c;
        n = n.parentElement;
      }
      this.fmt = {
        bold: q('bold'), italic: q('italic'), underline: q('underline'), strikeThrough: q('strikeThrough'),
        fontName: cs.fontFamily,                                   // whole list (keeps the Sinhala font)
        sizePt: Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2,
        color: cs.color, bg,
        caps: cs.textTransform === 'uppercase', smallCaps: cs.fontVariantCaps === 'small-caps' || cs.fontVariant.includes('small-caps'),
      };
      this.sticky = sticky;
      this.view.el.editor.classList.add('painter-on');
      document.querySelector('[data-act="dc-painter"]')?.classList.add('is-on');
      TK.Toast.show(sticky ? 'Format Painter locked — select text to paint (Esc to stop)' : 'Select the text to paint the formatting onto', 'ok', 2200);
    }

    cancel() {
      this.fmt = null;
      this.view.el.editor.classList.remove('painter-on');
      document.querySelector('[data-act="dc-painter"]')?.classList.remove('is-on');
    }

    paint() {
      const f = this.fmt;
      const sel = window.getSelection();
      if (!f || !sel.rangeCount || sel.isCollapsed || !this.view.el.editor.contains(sel.anchorNode)) return;
      this.view.edit(() => {
        document.execCommand('removeFormat');
        ['bold', 'italic', 'underline', 'strikeThrough'].forEach((c) => { if (f[c] !== document.queryCommandState(c)) document.execCommand(c); });
        const style = { fontFamily: f.fontName, fontSize: `${f.sizePt}pt`, color: f.color };
        if (f.bg) style.backgroundColor = f.bg;
        if (f.caps) style.textTransform = 'uppercase';
        if (f.smallCaps) style.fontVariant = 'small-caps';
        this.view.text.wrapSelection(style);
      });
      if (!this.sticky) this.cancel();
    }
  }

  // =====================================================================
  class Structure {
    static BLOCK = /^(UL|OL|TABLE|P|DIV|BLOCKQUOTE|H[1-6]|HR)$/;

    /** Chromium sometimes puts a list / table inside a <p> (e.g. Bullets on an empty paragraph).
     *  That is invalid HTML, breaks Enter-to-leave-the-list, and would save oddly — split such
     *  paragraphs so the block stands on its own. The caret is kept where it was. */
    static normalize(editor) {
      const bad = [...editor.querySelectorAll('p,h1,h2,h3,h4,h5,h6')].filter((p) => [...p.children].some((c) => Structure.BLOCK.test(c.tagName)));
      if (!bad.length) return false;
      // remember the selection by node (empty blocks like a new <li><br></li> have no text offset)
      const sel = window.getSelection();
      const r0 = sel.rangeCount ? sel.getRangeAt(0) : null;
      const pin = (node, off) => {
        if (!bad.includes(node)) return [node, off];
        const child = node.childNodes[off];
        return child ? ['before', child] : ['after', node.lastChild];
      };
      const saved = r0 && editor.contains(r0.startContainer) ? [pin(r0.startContainer, r0.startOffset), pin(r0.endContainer, r0.endOffset)] : null;
      const caret = saved ? null : TK.Caret.get(editor);
      bad.forEach((p) => {
        if (!p.isConnected) return;
        const out = [];
        let run = null;
        [...p.childNodes].forEach((n) => {
          if (n.nodeType === 1 && Structure.BLOCK.test(n.tagName)) { run = null; out.push(n); return; }
          if (!run) { run = p.cloneNode(false); out.push(run); }
          run.appendChild(n);
        });
        // drop the empty leftovers (a clone holding only whitespace) — never a block, text, picture or <br>
        const keep = out.filter((n) => Structure.BLOCK.test(n.tagName || '') || n.textContent.trim() || n.querySelector('img,br'));
        p.replaceWith(...keep);
      });
      Structure.normalize(editor);                         // nested cases (p inside p inside …)
      if (saved) {
        try {
          const r = document.createRange();
          const put = (fn, [a, b]) => {
            if (a === 'before') r[fn === 'start' ? 'setStartBefore' : 'setEndBefore'](b);
            else if (a === 'after') { if (b && b.isConnected) r[fn === 'start' ? 'setStartAfter' : 'setEndAfter'](b); }
            else r[fn === 'start' ? 'setStart' : 'setEnd'](a, Math.min(b, a.nodeType === 3 ? a.data.length : a.childNodes.length));
          };
          put('start', saved[0]);
          put('end', saved[1]);
          sel.removeAllRanges();
          sel.addRange(r);
        } catch (_) { /* selection stays where the browser put it */ }
      } else {
        TK.Caret.set(editor, caret);
      }
      return true;
    }
  }

  Object.assign(TK, { TextTools, ParagraphTools, FormatPainter, Structure });
})();
