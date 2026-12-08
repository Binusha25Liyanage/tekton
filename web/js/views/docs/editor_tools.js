/* Helper classes for the Documents editor.
 *   SelectionKeeper  remembers the caret/selection while toolbar controls have focus
 *   PasteSanitizer   cleans HTML pasted from Word / web pages (keeps basic formatting)
 *   ImageResizer     click an image → corner handle to resize, Delete to remove
 *   TableTools       add/delete rows & columns, delete table (where the caret is)
 *   PageGuides       dashed lines where pages will break (approximate)
 */
(() => {
  'use strict';
  const TK = window.TK;

  // =====================================================================
  class SelectionKeeper {
    constructor(editor) {
      this.editor = editor;
      this.range = null;
      document.addEventListener('selectionchange', () => this.capture());
      // selectionchange is asynchronous: also save the caret the moment it is set or the editor loses focus
      ['mouseup', 'keyup', 'blur'].forEach((ev) => editor.addEventListener(ev, () => this.capture()));
    }

    capture() {
      const s = window.getSelection();
      if (s.rangeCount && this.editor.contains(s.anchorNode)) this.range = s.getRangeAt(0).cloneRange();
    }

    restore() {
      const s = window.getSelection();
      if (s.rangeCount && this.editor.contains(s.anchorNode) && document.activeElement === this.editor) {
        this.capture();                // the live selection is in the editor: it is the newest, keep it
        return;
      }
      this.editor.focus({ preventScroll: true });
      if (!this.range) return;
      s.removeAllRanges();
      s.addRange(this.range);
    }

    /** Element the caret is in (inside the editor). */
    anchorElement() {
      const s = window.getSelection();
      const live = s.rangeCount && this.editor.contains(s.anchorNode);
      const r = live ? s.getRangeAt(0) : this.range;
      if (!r) return null;
      let n = r.startContainer;
      // a selection that starts "between" nodes (e.g. just before a <span>) → the node it starts at
      if (n.nodeType === 1 && n.childNodes[r.startOffset] && (!r.collapsed || r.startOffset === 0)) {   // caret at a line start: the text it is in front of
        n = n.childNodes[r.startOffset];
        while (n.nodeType === 1 && n.firstChild && !/^(IMG|BR|TABLE)$/.test(n.tagName)) n = n.firstChild;
      }
      if (n.nodeType === 3) n = n.parentElement;
      return this.editor.contains(n) ? n : null;
    }
  }

  // =====================================================================
  class PasteSanitizer {
    static TAGS = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'SUB', 'SUP', 'SPAN', 'FONT',
      'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'A', 'IMG', 'HR', 'BLOCKQUOTE']);
    static DROP = new Set(['STYLE', 'SCRIPT', 'META', 'LINK', 'TITLE', 'XML', 'O:P', 'HEAD', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'BUTTON', 'INPUT']);
    static STYLES = ['font-weight', 'font-style', 'text-decoration', 'color', 'background-color', 'font-size', 'font-family', 'text-align', 'margin-left', 'width'];

    static clean(html) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const walk = (node) => {
        [...node.childNodes].forEach((ch) => {
          if (ch.nodeType === 8) { ch.remove(); return; }                     // comments
          if (ch.nodeType !== 1) return;
          const tag = ch.tagName.toUpperCase();
          if (PasteSanitizer.DROP.has(tag) || tag.includes(':')) { ch.remove(); return; }
          walk(ch);
          if (!PasteSanitizer.TAGS.has(tag)) { ch.replaceWith(...ch.childNodes); return; }
          if (tag === 'IMG' && !(ch.getAttribute('src') || '').startsWith('data:')) { ch.remove(); return; }
          const keep = {};
          PasteSanitizer.STYLES.forEach((p) => { const v = ch.style.getPropertyValue(p); if (v) keep[p] = v; });
          const href = ch.getAttribute('href'), src = ch.getAttribute('src');
          [...ch.attributes].forEach((a) => ch.removeAttribute(a.name));
          const style = Object.entries(keep).map(([k, v]) => `${k}:${v}`).join(';');
          if (style) ch.setAttribute('style', style);
          if (tag === 'A' && href) ch.setAttribute('href', href);
          if (tag === 'IMG') ch.setAttribute('src', src);
          if (tag === 'TABLE') ch.className = 'doc-table';
        });
      };
      walk(doc.body);
      return doc.body.innerHTML;
    }

    /** onFiles(): async — checks for files copied in File Explorer and combines them;
     *  resolves true when it handled the paste. */
    static attach(editor, onChange, onFiles = null) {
      const insertPicture = (blob) => {
        const r = new FileReader();
        r.onload = () => { document.execCommand('insertHTML', false, `<img src="${r.result}" style="width:${Math.round(editor.clientWidth * 0.6)}px">`); onChange(); };
        r.readAsDataURL(blob);
      };
      editor.addEventListener('paste', (e) => {
        const dt = e.clipboardData;
        if (!dt) return;
        const types = [...(dt.types || [])];
        const fileItem = [...dt.items].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
        const html = dt.getData('text/html'), text = dt.getData('text/plain');
        // Files copied in File Explorer (or nothing the browser understands) → ask TEKTON for the file list
        if (onFiles && (types.includes('Files') || (!html && !text))) {
          e.preventDefault();
          const blob = fileItem ? fileItem.getAsFile() : null;           // must be taken now, not later
          onFiles().then((handled) => { if (!handled && blob) insertPicture(blob); });
          return;
        }
        if (fileItem) {
          e.preventDefault();
          insertPicture(fileItem.getAsFile());
          return;
        }
        e.preventDefault();
        if (html) document.execCommand('insertHTML', false, PasteSanitizer.clean(html));
        else document.execCommand('insertText', false, text);
        onChange();
      });
    }
  }

  // =====================================================================
  class ImageResizer {
    constructor(editor, host, onChange) {
      Object.assign(this, { editor, host, onChange });
      this.img = null;
      this.handle = document.createElement('div');
      this.handle.className = 'dc-handle';
      this.handle.hidden = true;
      host.appendChild(this.handle);
      editor.addEventListener('click', (e) => {
        if (e.target.tagName === 'IMG') this.select(e.target);
        else this.select(null);
      });
      editor.addEventListener('keydown', (e) => {
        if (this.img && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          this.img.remove();
          this.select(null);
          onChange();
        }
      });
      editor.addEventListener('input', () => this.place());
      this.handle.addEventListener('pointerdown', (e) => this.drag(e));
    }

    select(img) {
      if (this.img) this.img.classList.remove('dc-img-selected');
      this.img = img;
      if (img) img.classList.add('dc-img-selected');
      this.place();
    }

    place() {
      if (!this.img || !this.editor.contains(this.img)) { this.handle.hidden = true; this.img = null; return; }
      const h = this.host.getBoundingClientRect(), r = this.img.getBoundingClientRect();
      const z = this.zoom();
      this.handle.hidden = false;
      this.handle.style.left = `${(r.right - h.left) / z - 6}px`;
      this.handle.style.top = `${(r.bottom - h.top) / z - 6}px`;
    }

    zoom() {
      return parseFloat(getComputedStyle(this.host).zoom) || 1;
    }

    drag(e) {
      e.preventDefault();
      const img = this.img;
      if (!img) return;
      const startX = e.clientX, startW = img.getBoundingClientRect().width / this.zoom();
      const max = this.editor.clientWidth;
      this.handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const w = TK.clamp(startW + (ev.clientX - startX) / this.zoom(), 24, max);
        img.style.width = `${Math.round(w)}px`;
        img.style.height = 'auto';
        this.place();
      };
      const up = () => {
        this.handle.removeEventListener('pointermove', move);
        this.handle.removeEventListener('pointerup', up);
        this.onChange();
      };
      this.handle.addEventListener('pointermove', move);
      this.handle.addEventListener('pointerup', up);
    }

    clear() {
      this.select(null);
    }
  }

  // =====================================================================
  class TableTools {
    constructor(keeper, onChange) {
      this.keeper = keeper;
      this.onChange = onChange;
    }

    cell() {
      const el = this.keeper.anchorElement();
      return el ? el.closest('td, th') : null;
    }

    static html(rows, cols, header) {
      const cell = (tag) => `<${tag}><br></${tag}>`;
      let body = '';
      for (let r = 0; r < rows; r++) body += `<tr>${Array.from({ length: cols }, () => cell(header && r === 0 ? 'th' : 'td')).join('')}</tr>`;
      return `<table class="doc-table"><tbody>${body}</tbody></table><p><br></p>`;
    }

    run(op) {
      const td = this.cell();
      if (!td) return false;
      const tr = td.parentElement, table = td.closest('table');
      const col = [...tr.children].indexOf(td);
      if (op === 'row-below' || op === 'row-above') {
        const nr = document.createElement('tr');
        [...tr.children].forEach(() => { const c = document.createElement('td'); c.innerHTML = '<br>'; nr.appendChild(c); });
        if (op === 'row-below') tr.after(nr); else tr.before(nr);
      } else if (op === 'col-right' || op === 'col-left') {
        table.querySelectorAll('tr').forEach((row) => {
          const ref = row.children[Math.min(col, row.children.length - 1)];
          const c = document.createElement(ref && ref.tagName === 'TH' ? 'th' : 'td');
          c.innerHTML = '<br>';
          if (op === 'col-right') ref.after(c); else ref.before(c);
        });
      } else if (op === 'row-delete') {
        if (table.querySelectorAll('tr').length <= 1) table.remove(); else tr.remove();
      } else if (op === 'col-delete') {
        const rows = table.querySelectorAll('tr');
        if (tr.children.length <= 1) table.remove();
        else rows.forEach((row) => row.children[col] && row.children[col].remove());
      } else if (op === 'delete') {
        table.remove();
      }
      this.onChange();
      return true;
    }
  }

  // =====================================================================
  class PageGuides {
    constructor(editor, layer) {
      this.editor = editor;
      this.layer = layer;
      this.pageContentPx = 0;
      this.offsetPx = 0;
    }

    setPage(page) {
      const mm = (v) => (v * 96) / 25.4;
      this.pageContentPx = mm(page.height_mm - page.margin_top_mm - page.margin_bottom_mm);
      this.offsetPx = mm(page.margin_top_mm);
      this.pageHeightPx = mm(page.height_mm);
    }

    /** Draw a guide where each page ends; returns the estimated page count. */
    draw() {
      if (!this.pageContentPx) return 1;
      const h = this.editor.scrollHeight;
      const pages = Math.max(1, Math.ceil((h - 2) / this.pageContentPx));
      let html = '';
      for (let i = 1; i < pages; i++) {
        html += `<div class="dc-guide" style="top:${this.offsetPx + i * this.pageContentPx}px"><span>Page ${i + 1}</span></div>`;
      }
      this.layer.innerHTML = html;
      return pages;
    }
  }

  Object.assign(TK, { SelectionKeeper, PasteSanitizer, ImageResizer, TableTools, PageGuides });
})();
