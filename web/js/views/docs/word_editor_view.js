/* Documents screen — a word processor for .docx files.
 *   WordDocumentState     name / paths / page setup / dirty flag of the open document
 *   TemplatePickerDialog  choose a template for a new document
 *   InsertTableDialog     rows × columns
 *   PromptDialog          ask for one line of text (template name)
 *   WordEditorView        the screen controller (toolbar, formatting, file operations)
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, $$, esc, api } = TK;

  const PAPERS = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6], A5: [148, 210] };
  const MARGINS = { Normal: [25.4, 25.4, 25.4, 25.4], Narrow: [12.7, 12.7, 12.7, 12.7], Moderate: [25.4, 19.1, 25.4, 19.1], Wide: [25.4, 50.8, 25.4, 50.8] };
  const FONTS = ['Calibri', 'Arial', 'Times New Roman', 'Cambria', 'Georgia', 'Verdana', 'Tahoma', 'Segoe UI', 'Courier New', 'Iskoola Pota', 'Nirmala UI', 'Latha'];
  const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
  const BLOCKS = { p: 'Normal', h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', blockquote: 'Quote' };

  // =====================================================================
  class WordDocumentState {
    constructor({ name = 'Document.docx', path = null, base = null, page = null, converted = false } = {}) {
      Object.assign(this, { name, path, base, converted });
      this.page = page && page.width_mm ? page : WordDocumentState.defaultPage();
      this.dirty = false;
    }

    static defaultPage(paper = 'A4', landscape = false, margins = 'Normal') {
      let [w, h] = PAPERS[paper];
      if (landscape) [w, h] = [h, w];
      const [t, r, b, l] = MARGINS[margins];
      return { width_mm: w, height_mm: h, margin_top_mm: t, margin_right_mm: r, margin_bottom_mm: b, margin_left_mm: l };
    }

    get paperName() {
      const [a, b] = [this.page.width_mm, this.page.height_mm].sort((x, y) => x - y);
      return Object.keys(PAPERS).find((k) => Math.abs(PAPERS[k][0] - a) < 2 && Math.abs(PAPERS[k][1] - b) < 2) || 'Custom';
    }

    get landscape() { return this.page.width_mm > this.page.height_mm; }

    get marginsName() {
      const p = this.page;
      return Object.keys(MARGINS).find((k) => {
        const [t, r, b, l] = MARGINS[k];
        return [t, r, b, l].every((v, i) => Math.abs(v - [p.margin_top_mm, p.margin_right_mm, p.margin_bottom_mm, p.margin_left_mm][i]) < 1);
      }) || 'Custom';
    }
  }

  // =====================================================================
  class TemplatePickerDialog extends TK.Dialog {
    constructor(templates, resolve) {
      super();
      this.templates = templates;
      this.resolve = resolve;
      this.choice = null;
    }

    static ask(templates) {
      return new Promise((resolve) => new TemplatePickerDialog(templates, resolve).open());
    }

    static cards(templates) {
      const icon = (n) => (/letter/i.test(n) ? 'mail' : /memo/i.test(n) ? 'clipboard-list' : /notice/i.test(n) ? 'megaphone'
        : /report/i.test(n) ? 'file-bar-chart' : /blank/i.test(n) ? 'file' : 'file-text');
      return templates.map((t) => `<button type="button" class="tpl-card" data-tpl="${esc(t.id)}">
          <span class="tpl-icon"><i data-lucide="${icon(t.name)}" class="w-6 h-6"></i></span>
          <span class="font-medium text-ink text-body-md">${esc(t.name)}${t.kind === 'user' ? ' <em class="pill-rule not-italic ml-1">mine</em>' : ''}</span>
          <span class="text-body-sm text-light-on-surface-variant leading-snug">${esc(t.description)}</span></button>`).join('');
    }

    render() {
      return TK.Dialog.shell({
        width: 'w-[760px]', title: 'NEW DOCUMENT', sub: 'Pick a template. Text in [brackets] is highlighted so you can replace it.',
        body: `<div class="p-gutter-lg grid grid-cols-3 gap-gutter-md">${TemplatePickerDialog.cards(this.templates)}</div>`,
        foot: '<span></span><button type="button" class="btn-secondary" data-close>Cancel</button>',
      });
    }

    bind() {
      this.el.querySelectorAll('[data-tpl]').forEach((b) => { b.onclick = () => { this.choice = b.dataset.tpl; this.close(); }; });
    }

    onClose() { this.resolve(this.choice); }
  }

  // =====================================================================
  class InsertTableDialog extends TK.Dialog {
    constructor(resolve) {
      super();
      this.resolve = resolve;
      this.result = null;
    }

    static ask() { return new Promise((resolve) => new InsertTableDialog(resolve).open()); }

    render() {
      return TK.Dialog.shell({
        width: 'w-[360px]', title: 'INSERT TABLE',
        body: `<form class="p-gutter-lg space-y-3 text-body-md" onsubmit="return false">
          <div class="form-row !grid-cols-[110px_1fr]"><label class="font-medium">Rows</label><input type="number" min="1" max="60" value="3" data-rows class="field w-full font-mono"></div>
          <div class="form-row !grid-cols-[110px_1fr]"><label class="font-medium">Columns</label><input type="number" min="1" max="12" value="3" data-cols class="field w-full font-mono"></div>
          <label class="flex items-center gap-2"><input type="checkbox" data-head class="check" checked> First row is a header (bold)</label></form>`,
        foot: '<span></span><div class="flex gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button><button type="button" class="btn-primary" data-ok>Insert</button></div>',
      });
    }

    bind() {
      this.$('[data-ok]').onclick = () => {
        this.result = { rows: TK.clamp(+this.$('[data-rows]').value || 3, 1, 60), cols: TK.clamp(+this.$('[data-cols]').value || 3, 1, 12), header: this.$('[data-head]').checked };
        this.close();
      };
    }

    onClose() { this.resolve(this.result); }
  }

  // =====================================================================
  class PromptDialog extends TK.Dialog {
    constructor({ title, label, value = '', ok = 'OK' }, resolve) {
      super();
      Object.assign(this, { title, label, value, ok, resolve });
      this.result = null;
    }

    static ask(opts) { return new Promise((resolve) => new PromptDialog(opts, resolve).open()); }

    render() {
      return TK.Dialog.shell({
        width: 'w-[420px]', title: esc(this.title),
        body: `<form class="p-gutter-lg space-y-2 text-body-md" onsubmit="return false"><label class="font-medium">${esc(this.label)}</label>
          <input type="text" data-v value="${esc(this.value)}" class="field w-full" autofocus></form>`,
        foot: `<span></span><div class="flex gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button><button type="button" class="btn-primary" data-ok>${esc(this.ok)}</button></div>`,
      });
    }

    bind() {
      const done = () => { const v = this.$('[data-v]').value.trim(); if (v) { this.result = v; this.close(); } };
      this.$('[data-ok]').onclick = done;
      this.$('[data-v]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
    }

    onClose() { this.resolve(this.result); }
  }

  // =====================================================================
  class WordEditorView {
    constructor(app) {
      this.app = app;
      this.doc = null;
      this.templates = [];
      this.zoom = 1;
      this.el = {
        editor: $('#dc-editor'), sheet: $('#dc-sheet'), guides: $('#dc-guides'), scroll: $('#dc-scroll'),
        work: $('#dc-work'), empty: $('#dc-empty'), title: $('#dc-title'), gallery: $('#dc-gallery'),
        block: $('#dc-block'), font: $('#dc-font'), size: $('#dc-size'), color: $('#dc-color'), hilite: $('#dc-hilite'),
        paper: $('#dc-paper'), orient: $('#dc-orient'), margins: $('#dc-margins'), zoom: $('#dc-zoom'),
        tableGroup: $('#dc-table-tools'), stats: $('#dc-stats'),
      };
      this.keeper = new TK.SelectionKeeper(this.el.editor);
      this.images = new TK.ImageResizer(this.el.editor, this.el.sheet, () => this.changed());
      this.tables = new TK.TableTools(this.keeper, () => this.changed());
      this.guides = new TK.PageGuides(this.el.editor, this.el.guides);
      TK.PasteSanitizer.attach(this.el.editor, () => this.changed());
      this.fillSelects();
      this.bind();
      this.render();
    }

    handles(act) { return act.startsWith('dc-'); }

    run(act, btn) {
      const map = {
        'dc-new': () => this.newDocument(),
        'dc-open': () => this.openDialog(),
        'dc-save': () => this.save(false),
        'dc-save-as': () => this.save(true),
        'dc-pdf': () => this.exportPdf(),
        'dc-send': () => this.sendToQueue(),
        'dc-word': () => this.openInWord(),
        'dc-template': () => this.saveAsTemplate(),
        'dc-close': () => this.closeDoc(),
        'dc-cmd': () => this.command(btn.dataset.cmd, btn.dataset.arg),
        'dc-image': () => this.insertImage(),
        'dc-table': () => this.insertTable(),
        'dc-pagebreak': () => this.insertHtml('<hr class="page-break"><p><br></p>'),
        'dc-rule': () => this.insertHtml('<hr><p><br></p>'),
        'dc-tbl': () => this.tables.run(btn.dataset.op) && this.updateToolbar(),
        'dc-orient-toggle': () => this.setPage({ landscape: !this.doc.landscape }),
      };
      return map[act] ? map[act]() : null;
    }

    // =================================================================
    //  setup
    // =================================================================
    fillSelects() {
      const opt = (v, label = v) => `<option value="${esc(v)}">${esc(label)}</option>`;
      this.el.block.innerHTML = Object.entries(BLOCKS).map(([k, v]) => opt(k, v)).join('');
      this.el.font.innerHTML = FONTS.map((f) => `<option value="${esc(f)}" style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('');
      this.el.size.innerHTML = SIZES.map((s) => opt(s)).join('');
      this.el.paper.innerHTML = Object.keys(PAPERS).map((p) => opt(p)).join('') + opt('Custom');
      this.el.margins.innerHTML = Object.keys(MARGINS).map((p) => opt(p)).join('') + opt('Custom');
    }

    bind() {
      const ed = this.el.editor;
      document.execCommand('defaultParagraphSeparator', false, 'p');
      ed.addEventListener('input', () => this.changed());
      ed.addEventListener('keyup', () => this.updateToolbar());
      ed.addEventListener('mouseup', () => this.updateToolbar());
      ed.addEventListener('keydown', (e) => this.onEditorKey(e));
      document.addEventListener('selectionchange', () => {
        if (this.app.view === 'docs' && ed.contains(window.getSelection().anchorNode)) {
          cancelAnimationFrame(this._raf);
          this._raf = requestAnimationFrame(() => this.updateToolbar());
        }
      });
      // keep the editor's selection when clicking toolbar buttons
      $$('#view-docs .dc-toolbar').forEach((tb) => tb.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
      }));
      this.el.block.addEventListener('change', () => this.command('formatBlock', `<${this.el.block.value}>`));
      this.el.font.addEventListener('change', () => this.command('fontName', this.el.font.value));
      this.el.size.addEventListener('change', () => this.setFontSize(parseFloat(this.el.size.value)));
      const swatch = (inp) => inp.parentElement.style.setProperty('--swatch', inp.value);
      [this.el.color, this.el.hilite].forEach(swatch);
      this.el.color.addEventListener('input', () => { swatch(this.el.color); this.command('foreColor', this.el.color.value); });
      this.el.hilite.addEventListener('input', () => { swatch(this.el.hilite); this.command('hiliteColor', this.el.hilite.value); });
      this.el.paper.addEventListener('change', () => this.setPage({ paper: this.el.paper.value }));
      this.el.margins.addEventListener('change', () => this.setPage({ margins: this.el.margins.value }));
      this.el.zoom.addEventListener('change', () => this.setZoom(this.el.zoom.value));
      this.el.gallery.addEventListener('click', (e) => {
        const c = e.target.closest('[data-tpl]');
        if (c) this.newFromTemplate(c.dataset.tpl);
      });
      new ResizeObserver(() => this.images.place()).observe(this.el.sheet);
    }

    async loadTemplates() {
      this.templates = await api.docs_templates();
      this.el.gallery.innerHTML = TemplatePickerDialog.cards(this.templates);
      TK.icons();
    }

    onShow() {
      if (!this.templates.length) this.loadTemplates();
      this.app.setStatus(this.doc ? `Documents · ${this.doc.name}` : 'Documents');
      if (this.doc) this.refreshGuides();
    }

    // =================================================================
    //  document lifecycle
    // =================================================================
    async confirmDiscard() {
      if (!this.doc || !this.doc.dirty) return true;
      return TK.ConfirmDialog.ask({ title: 'Unsaved changes', icon: 'alert-triangle', tone: 'warn', ok: 'Discard changes',
        message: `“${this.doc.name}” has changes that are not saved.\nDiscard them?` });
    }

    load(state, html) {
      this.doc = state;
      this.images.clear();
      this.el.editor.innerHTML = html || '<p><br></p>';
      this.applyPage();
      this.render();
      this.el.scroll.scrollTop = 0;
      this.placeCaretAtStart();
      if (state.converted) TK.Toast.show(`${state.name}: converted for editing — Save will create a .docx`, 'warn', 4500);
    }

    async newDocument() {
      if (!(await this.confirmDiscard())) return;
      if (!this.templates.length) await this.loadTemplates();
      const tid = await TemplatePickerDialog.ask(this.templates);
      if (tid) this.newFromTemplate(tid, true);
    }

    async newFromTemplate(tid, confirmed = false) {
      if (!confirmed && !(await this.confirmDiscard())) return;
      const res = await api.docs_template(tid);
      if (!res || res.error) return TK.ConfirmDialog.alert('Template error', res ? res.error : 'Unknown', 'danger');
      const t = this.templates.find((x) => x.id === tid);
      const name = t && !/blank/i.test(t.name) ? `${t.name.replace(/[^A-Za-z0-9 ]/g, '').trim()}.docx` : 'Document.docx';
      this.load(new WordDocumentState({ name }), res.html);
    }

    async openDialog() {
      if (!(await this.confirmDiscard())) return;
      const res = await api.docs_open_dialog();
      this.openResult(res);
    }

    async openQueueItem(row) {
      if (!(await this.confirmDiscard())) return;
      this.app.navigate('docs');
      TK.Toast.show(`Opening ${row.name}…`, 'ok', 1500);
      this.openResult(await api.docs_open_item(row.id));
    }

    openResult(res) {
      if (!res) return;
      if (res.error) { TK.ConfirmDialog.alert('Cannot open document', res.error, 'danger', 'file-x'); return; }
      this.load(new WordDocumentState(res), res.html);
    }

    async closeDoc() {
      if (!(await this.confirmDiscard())) return;
      this.doc = null;
      this.el.editor.innerHTML = '';
      this.images.clear();
      this.render();
    }

    // =================================================================
    //  rendering
    // =================================================================
    render() {
      const has = !!this.doc;
      this.el.empty.hidden = has;
      this.el.work.hidden = !has;
      $$('#view-docs [data-needs-doc]').forEach((b) => { b.disabled = !has; });
      if (!has) { this.el.title.textContent = 'No document'; this.el.stats.textContent = ''; return; }
      this.renderTitle();
      this.updateToolbar();
      this.refreshGuides();
    }

    renderTitle() {
      const d = this.doc;
      this.el.title.innerHTML = `${esc(d.name)}${d.dirty ? ' <span class="text-ochre" title="Unsaved changes">●</span>' : ''}`;
      this.app.setStatus(`Documents · ${d.name}${d.path ? ` · ${d.path}` : ' · not saved yet'}`);
    }

    applyPage() {
      const p = this.doc.page, s = this.el.sheet.style;
      s.width = `${p.width_mm}mm`;
      s.minHeight = `${p.height_mm}mm`;
      s.padding = `${p.margin_top_mm}mm ${p.margin_right_mm}mm ${p.margin_bottom_mm}mm ${p.margin_left_mm}mm`;
      this.el.paper.value = this.doc.paperName;
      this.el.margins.value = this.doc.marginsName;
      this.el.orient.textContent = this.doc.landscape ? 'Landscape' : 'Portrait';
      this.guides.setPage(p);
      this.refreshGuides();
    }

    setPage({ paper, landscape, margins }) {
      if (!this.doc) return;
      const cur = this.doc;
      const p = paper && paper !== 'Custom' ? paper : (cur.paperName === 'Custom' ? 'A4' : cur.paperName);
      const l = landscape !== undefined ? landscape : cur.landscape;
      const m = margins && margins !== 'Custom' ? margins : (cur.marginsName === 'Custom' ? 'Normal' : cur.marginsName);
      cur.page = WordDocumentState.defaultPage(p, l, m);
      this.applyPage();
      this.changed();
    }

    setZoom(v) {
      this.zoom = v === 'fit' ? TK.clamp((this.el.scroll.clientWidth - 64) / this.el.sheet.offsetWidth, 0.4, 2) : parseFloat(v);
      this.el.sheet.style.zoom = this.zoom;
      this.images.place();
    }

    refreshGuides() {
      requestAnimationFrame(() => {
        const pages = this.guides.draw();
        const text = this.el.editor.innerText || '';
        const words = (text.match(/\S+/g) || []).length;
        this.el.stats.textContent = `${words} word${words === 1 ? '' : 's'} · ${text.replace(/\s/g, '').length} characters · ~${pages} page${pages === 1 ? '' : 's'}`;
      });
    }

    changed() {
      if (!this.doc) return;
      if (!this.doc.dirty) { this.doc.dirty = true; this.renderTitle(); }
      clearTimeout(this._guideTimer);
      this._guideTimer = setTimeout(() => this.refreshGuides(), 250);
    }

    placeCaretAtStart() {
      const ed = this.el.editor;
      ed.focus({ preventScroll: true });
      const r = document.createRange();
      r.setStart(ed, 0);
      r.collapse(true);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }

    // ---------------- toolbar state ----------------
    updateToolbar() {
      if (!this.doc) return;
      const q = (c) => { try { return document.queryCommandState(c); } catch (_) { return false; } };
      $$('#view-docs [data-cmd]').forEach((b) => {
        const c = b.dataset.cmd;
        if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList',
          'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull', 'superscript', 'subscript'].includes(c)) {
          b.classList.toggle('is-on', q(c));
        }
      });
      const el = this.keeper.anchorElement();
      if (!el) return;
      const block = el.closest('h1,h2,h3,blockquote,p,li,td,th,div');
      const tag = block ? block.tagName.toLowerCase() : 'p';
      this.el.block.value = BLOCKS[tag] ? tag : 'p';
      const cs = getComputedStyle(el);
      const fam = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      if (FONTS.includes(fam)) this.el.font.value = fam;
      const pt = Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2;
      if (!SIZES.includes(pt) && !this.el.size.querySelector(`option[value="${pt}"]`)) this.el.size.insertAdjacentHTML('beforeend', `<option value="${pt}">${pt}</option>`);
      this.el.size.value = String(pt);
      this.el.tableGroup.hidden = !el.closest('td,th');
    }

    // =================================================================
    //  editing commands
    // =================================================================
    command(cmd, arg = null) {
      if (!this.doc) return;
      this.keeper.restore();
      document.execCommand('styleWithCSS', false, ['foreColor', 'hiliteColor', 'fontName'].includes(cmd));
      document.execCommand(cmd, false, arg);
      document.execCommand('styleWithCSS', false, false);
      this.keeper.capture();                 // the DOM changed: remember the new selection now
      this.changed();
      this.updateToolbar();
    }

    setFontSize(pt) {
      if (!this.doc || !pt) return;
      this.keeper.restore();
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
      this.el.editor.querySelectorAll('font[size="7"]').forEach((f) => {
        const span = document.createElement('span');
        span.style.fontSize = `${pt}pt`;
        if (f.getAttribute('color')) span.style.color = f.getAttribute('color');
        if (f.getAttribute('face')) span.style.fontFamily = f.getAttribute('face');
        span.append(...f.childNodes);
        f.replaceWith(span);
      });
      this.keeper.capture();
      this.changed();
    }

    insertHtml(html) {
      if (!this.doc) return;
      this.keeper.restore();
      document.execCommand('insertHTML', false, html);
      this.keeper.capture();
      this.changed();
    }

    async insertImage() {
      if (!this.doc) return;
      const info = await api.docs_pick_image();
      if (!info) return;
      const max = this.el.editor.clientWidth;
      const w = Math.round(Math.min(info.w, max * 0.7));
      this.insertHtml(`<img src="${info.url}" style="width:${w}px">`);
    }

    async insertTable() {
      if (!this.doc) return;
      const r = await InsertTableDialog.ask();
      if (!r) return;
      this.insertHtml(TK.TableTools.html(r.rows, r.cols, r.header).replace('<table class="doc-table">', '<table class="doc-table" data-new="1">'));
      const table = this.el.editor.querySelector('table[data-new]');
      if (!table) return;
      table.removeAttribute('data-new');
      const range = document.createRange();               // put the cursor in the first cell
      range.selectNodeContents(table.querySelector('td,th'));
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      this.updateToolbar();
    }

    onEditorKey(e) {
      if (e.key === 'Tab') {                      // Tab = indent in lists, next cell in tables, else a tab space
        const cell = this.tables.cell();
        e.preventDefault();
        if (cell) {
          const cells = [...cell.closest('table').querySelectorAll('td,th')];
          const next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
          if (next) { const r = document.createRange(); r.selectNodeContents(next); r.collapse(true); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
          return;
        }
        if (this.keeper.anchorElement()?.closest('li')) document.execCommand(e.shiftKey ? 'outdent' : 'indent');
        else document.execCommand('insertHTML', false, '&emsp;');
        this.changed();
      }
    }

    /** HTML of the document, without editor-only markup. */
    html() {
      const clone = this.el.editor.cloneNode(true);
      clone.querySelectorAll('.dc-img-selected').forEach((i) => i.classList.remove('dc-img-selected'));
      clone.querySelectorAll('[class=""]').forEach((i) => i.removeAttribute('class'));
      return clone.innerHTML;
    }

    // =================================================================
    //  file operations
    // =================================================================
    args() {
      return [this.html(), this.doc.base, this.doc.name, this.doc.page];
    }

    async save(asNew) {
      if (!this.doc) return;
      const [html, base, name, page] = this.args();
      const res = await api.docs_save(html, asNew ? null : this.doc.path, base, name, page);
      if (!res) return;
      if (res.error) { TK.ConfirmDialog.alert('Save failed', res.error, 'danger', 'x-octagon'); return; }
      if (res.pdf) { TK.Toast.show(`PDF exported: ${res.path.split(/[\\/]/).pop()}`); return; }
      Object.assign(this.doc, { path: res.path, base: res.path, name: res.path.split(/[\\/]/).pop(), dirty: false, converted: false });
      this.renderTitle();
      TK.Toast.show(`Saved ${this.doc.name}`);
    }

    async exportPdf() {
      if (!this.doc) return;
      const res = await api.docs_export_pdf(...this.args());
      if (!res) return;
      if (res.error) TK.ConfirmDialog.alert('PDF export failed', res.error, 'danger', 'x-octagon');
      else TK.Toast.show(`PDF saved: ${res.path.split(/[\\/]/).pop()}`);
    }

    async sendToQueue() {
      if (!this.doc) return;
      const res = await api.docs_send_to_queue(...this.args());
      if (!res || res.error) { TK.ConfirmDialog.alert('Could not send', res ? res.error : 'Unknown error', 'danger'); return; }
      this.app.queue.table.set(res.rows);
      this.app.navigate('queue');
      TK.Toast.show('Document added to the print queue');
    }

    async openInWord() {
      if (!this.doc) return;
      const msg = this.doc.path
        ? `TEKTON will save “${this.doc.name}” and open it in Microsoft Word.`
        : 'This document has not been saved yet. TEKTON will open a copy in Microsoft Word — use Save As in Word to keep it.';
      if (!(await TK.ConfirmDialog.ask({ title: 'Open in Word', icon: 'external-link', ok: 'Open in Word', message: msg }))) return;
      const [html, base, name, page] = this.args();
      const res = await api.docs_open_in_word(html, this.doc.path, base, name, page);
      if (res && res.error) { TK.ConfirmDialog.alert('Could not open Word', res.error, 'danger'); return; }
      if (this.doc.path) { this.doc.dirty = false; this.renderTitle(); }
    }

    async saveAsTemplate() {
      if (!this.doc) return;
      const name = await PromptDialog.ask({ title: 'SAVE AS TEMPLATE', label: 'Template name', value: this.doc.name.replace(/\.docx$/i, ''), ok: 'Save template' });
      if (!name) return;
      const res = await api.docs_save_template(name, this.html());
      if (res && res.error) { TK.ConfirmDialog.alert('Could not save template', res.error, 'danger'); return; }
      TK.Toast.show(`Template “${name}” saved`);
      this.loadTemplates();
    }

    // =================================================================
    onKey(e) {
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && k === 's') { e.preventDefault(); this.save(e.shiftKey); }
      else if (ctrl && k === 'o') { e.preventDefault(); this.openDialog(); }
      else if (ctrl && k === 'n') { e.preventDefault(); this.newDocument(); }
      else if (ctrl && k === 'p') { e.preventDefault(); this.sendToQueue(); }
    }
  }

  Object.assign(TK, { WordDocumentState, TemplatePickerDialog, InsertTableDialog, PromptDialog, WordEditorView });
})();
