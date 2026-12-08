/* FindReplace — Word-style Find / Replace panel for the Documents editor.
 * Highlights every match (CSS Custom Highlight API), steps through them, replaces one or all
 * (replacements are undoable through EditorHistory).
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $ } = TK;

  class FindReplace {
    constructor(view) {
      this.view = view;
      this.editor = view.el.editor;
      this.panel = $('#dc-find');
      this.input = $('#dc-find-text');
      this.repl = $('#dc-repl-text');
      this.caseBox = $('#dc-find-case');
      this.wordBox = $('#dc-find-word');
      this.count = $('#dc-find-count');
      this.ranges = [];
      this.idx = -1;
      this.input.addEventListener('input', () => this.search(true));
      this.caseBox.addEventListener('change', () => this.search(true));
      this.wordBox.addEventListener('change', () => this.search(true));
      this.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
        if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      });
      this.repl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); this.replaceOne(); }
        if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      });
      this.panel.addEventListener('click', (e) => {
        const b = e.target.closest('[data-find]');
        if (!b) return;
        ({ next: () => this.step(1), prev: () => this.step(-1), replace: () => this.replaceOne(), all: () => this.replaceAll(), close: () => this.close() })[b.dataset.find]();
      });
    }

    open(withReplace) {
      this.panel.hidden = false;
      this.panel.classList.toggle('with-replace', !!withReplace);
      const sel = window.getSelection().toString();
      if (sel && sel.length < 80 && !sel.includes('\n')) this.input.value = sel;
      this.input.focus();
      this.input.select();
      this.search(true);
    }

    close() {
      this.panel.hidden = true;
      this.clearHighlights();
      this.editor.focus();
    }

    clearHighlights() {
      if (window.CSS && CSS.highlights) { CSS.highlights.delete('tk-find'); CSS.highlights.delete('tk-find-current'); }
    }

    /** Text of the editor with a map back to text nodes. Blocks are separated so matches never span paragraphs. */
    textMap() {
      const walker = document.createTreeWalker(this.editor, NodeFilter.SHOW_TEXT);
      const parts = [];
      let text = '', n, lastBlock = null;
      while ((n = walker.nextNode())) {
        const block = n.parentElement.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,div');
        if (lastBlock && block !== lastBlock) text += '\u0000';
        lastBlock = block;
        parts.push({ node: n, start: text.length });
        text += n.data;
      }
      return { text, parts };
    }

    locate(parts, offset) {
      let lo = 0, hi = parts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (parts[mid].start <= offset) lo = mid; else hi = mid - 1;
      }
      const p = parts[lo];
      return [p.node, Math.min(offset - p.start, p.node.data.length)];
    }

    search(keepPosition = false) {
      const q = this.input.value;
      this.ranges = [];
      if (!q) { this.idx = -1; this.render(); return; }
      const { text, parts } = this.textMap();
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // whole words in any script: Sinhala vowel signs (\p{M}) are part of a word, \b only knows English
      const W = '[\\p{L}\\p{M}\\p{N}_\\u200C\\u200D]';
      const pat = this.wordBox.checked ? `(?<!${W})${esc}(?!${W})` : esc;
      const re = new RegExp(pat, this.caseBox.checked ? 'gu' : 'giu');
      let m;
      while ((m = re.exec(text))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        const r = document.createRange();
        r.setStart(...this.locate(parts, m.index));
        r.setEnd(...this.locate(parts, m.index + m[0].length));
        this.ranges.push(r);
      }
      if (!keepPosition || this.idx >= this.ranges.length) this.idx = this.ranges.length ? 0 : -1;
      if (keepPosition && this.idx < 0 && this.ranges.length) this.idx = 0;
      this.render();
    }

    render() {
      const n = this.ranges.length;
      this.count.textContent = this.input.value ? (n ? `${this.idx + 1} of ${n}` : 'No results') : '';
      if (!(window.CSS && CSS.highlights && window.Highlight)) return;
      CSS.highlights.set('tk-find', new Highlight(...this.ranges));
      if (this.idx >= 0) CSS.highlights.set('tk-find-current', new Highlight(this.ranges[this.idx]));
      else CSS.highlights.delete('tk-find-current');
    }

    step(d) {
      if (!this.ranges.length) return;
      this.idx = (this.idx + d + this.ranges.length) % this.ranges.length;
      this.render();
      const r = this.ranges[this.idx];
      const rect = r.getBoundingClientRect();
      const sc = this.view.el.scroll, box = sc.getBoundingClientRect();
      if (rect.top < box.top + 60 || rect.bottom > box.bottom - 40) sc.scrollTop += rect.top - box.top - box.height / 3;
    }

    /** Replace the text of a match in place, so it keeps the formatting of the text it replaces. */
    static replaceRange(r, text) {
      const sc = r.startContainer, ec = r.endContainer;
      if (sc === ec) { sc.replaceData(r.startOffset, r.endOffset - r.startOffset, text); return; }
      const walker = document.createTreeWalker(r.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      const mids = [];
      let n;
      while ((n = walker.nextNode())) if (n !== sc && n !== ec && r.intersectsNode(n)) mids.push(n);
      const endOff = r.endOffset;
      sc.replaceData(r.startOffset, sc.data.length - r.startOffset, text);
      mids.forEach((m) => { m.data = ''; });
      ec.deleteData(0, endOff);
    }

    replaceOne() {
      if (this.idx < 0 || !this.ranges.length) { this.search(); return; }
      this.view.edit(() => FindReplace.replaceRange(this.ranges[this.idx], this.repl.value));
      this.search(true);
      this.input.focus();
    }

    replaceAll() {
      this.search();
      const total = this.ranges.length;
      if (!total) return;
      this.view.edit(() => {
        for (let i = this.ranges.length - 1; i >= 0; i--) FindReplace.replaceRange(this.ranges[i], this.repl.value);
      });
      this.search();
      TK.Toast.show(`Replaced ${total} occurrence${total === 1 ? '' : 's'}`);
    }
  }

  TK.FindReplace = FindReplace;
})();
