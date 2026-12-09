/* Documents screen — a word processor for .docx files, with a Word-style ribbon.
 *   WordDocumentState     name / paths / page setup / dirty flag of the open document
 *   TemplatePickerDialog  choose a template for a new document
 *   InsertTableDialog     rows × columns
 *   PromptDialog          ask for one line of text (template name)
 *   WordEditorView        the screen controller (ribbon commands, formatting, file operations)
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, $$, esc, api } = TK;

  const PAPERS = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6], A5: [148, 210] };
  const MARGINS = { Normal: [25.4, 25.4, 25.4, 25.4], Narrow: [12.7, 12.7, 12.7, 12.7], Moderate: [25.4, 19.1, 25.4, 19.1], Wide: [25.4, 50.8, 25.4, 50.8] };
  const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];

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
    static STYLES = [
      { id: 'normal', name: 'Normal', tag: 'p', cls: null, css: 'font-size:11pt' },
      { id: 'nospacing', name: 'No Spacing', tag: 'p', cls: 'no-spacing', css: 'font-size:11pt' },
      { id: 'h1', name: 'Heading 1', tag: 'h1', cls: null, css: "font-family:'Calibri Light';font-size:16pt;color:#2F5496" },
      { id: 'h2', name: 'Heading 2', tag: 'h2', cls: null, css: "font-family:'Calibri Light';font-size:13pt;color:#2F5496" },
      { id: 'h3', name: 'Heading 3', tag: 'h3', cls: null, css: 'font-size:12pt;color:#1F3763' },
      { id: 'title', name: 'Title', tag: 'p', cls: 'doc-title', css: "font-family:'Calibri Light';font-size:20pt" },
      { id: 'subtitle', name: 'Subtitle', tag: 'p', cls: 'doc-subtitle', css: 'font-size:11pt;color:#595959;letter-spacing:.5pt' },
      { id: 'quote', name: 'Quote', tag: 'blockquote', cls: null, css: 'font-style:italic;color:#404040' },
    ];
    static SYMBOLS = ['©', '®', '™', '°', '±', '×', '÷', '≈', '≠', '≤', '≥', '€', '£', '$', '¥', '₹', 'Rs.', '§', '¶', '•', '–', '—', '…', '“', '”', '‘', '’', '«', '»', '←', '→', '↑', '↓', '✓', '✗', '★', '☐', '☑', '½', '¼', '¾', '²', '³', 'µ', 'Ω', 'π', '∑', '∞'];

    constructor(app) {
      this.app = app;
      this.doc = null;
      this.templates = [];
      this.zoom = 1;
      this.lastHilite = '#FFFF00';
      this.lastColor = '#C00000';
      this.lastShade = '#F4EAD2';
      this.el = {
        editor: $('#dc-editor'), sheet: $('#dc-sheet'), guides: $('#dc-guides'), scroll: $('#dc-scroll'),
        work: $('#dc-work'), empty: $('#dc-empty'), title: $('#dc-title'), gallery: $('#dc-gallery'),
        font: $('#dc-font'), size: $('#dc-size'), zoom: $('#dc-zoom'), stats: $('#dc-stats'),
        styles: $('#dc-styles'), ribbon: $('#dc-ribbon'),
        indLeft: $('#dc-ind-left'), indRight: $('#dc-ind-right'), spBefore: $('#dc-sp-before'), spAfter: $('#dc-sp-after'),
      };
      this.keeper = new TK.SelectionKeeper(this.el.editor);
      this.history = new TK.EditorHistory(this.el.editor, () => this.afterRestore());
      this.text = new TK.TextTools(this.el.editor);
      this.para = new TK.ParagraphTools(this.el.editor, this.keeper);
      this.images = new TK.ImageResizer(this.el.editor, this.el.sheet, () => this.committed());
      this.tables = new TK.TableTools(this.keeper, () => {});
      this.guides = new TK.PageGuides(this.el.editor, this.el.guides);
      this.painter = new TK.FormatPainter(this);
      this.find = new TK.FindReplace(this);
      this.dictation = new TK.DictationBar(this);
      this.singlish = new TK.SinglishTyping(this);         // phonetic Sinhala typing
      this.oldFonts = new TK.OldFontConverter(this);       // FM Abhaya / DL-Manel -> Unicode
      this.ribbon = new TK.Ribbon(this.el.ribbon, () => this.updateToolbar());
      TK.PasteSanitizer.attach(this.el.editor, () => this.committed(), () => this.pasteCopiedFiles());
      this.fillSelects();
      this.bind();
      this.render();
    }

    handles(act) { return act.startsWith('dc-'); }

    run(act, btn) {
      const A = {
        // file
        'dc-new': () => this.newDocument(), 'dc-open': () => this.openDialog(), 'dc-save': () => this.save(false),
        'dc-save-as': () => this.save(true), 'dc-pdf': () => this.exportPdf(), 'dc-send': () => this.sendToQueue(),
        'dc-word': () => this.openInWord(), 'dc-template': () => this.saveAsTemplate(), 'dc-close': () => this.closeDoc(),
        // history
        'dc-undo': () => this.undo(), 'dc-redo': () => this.redo(),
        // clipboard
        'dc-paste': () => this.paste('source'), 'dc-cut': () => this.clip('cut'), 'dc-copy': () => this.clip('copy'),
        'dc-painter': () => this.painter.pick(false),
        // font
        'dc-cmd': () => this.command(btn.dataset.cmd, btn.dataset.arg),
        'dc-grow': () => this.stepSize(1), 'dc-shrink': () => this.stepSize(-1),
        'dc-clear': () => this.edit(() => { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, '<p>'); this.para.blocks().forEach((b) => { b.removeAttribute('style'); b.removeAttribute('class'); }); }),
        'dc-hilite': () => this.highlight(this.lastHilite), 'dc-color': () => this.fontColor(this.lastColor),
        // paragraph
        'dc-bullets': () => this.list('ul', null), 'dc-numbering': () => this.list('ol', null),
        'dc-marks': () => { this.el.editor.classList.toggle('show-marks'); btn.classList.toggle('is-on'); },
        'dc-shade': () => this.edit(() => this.para.shading(this.lastShade)),
        // editing / voice / proofing
        'dc-find': () => this.find.open(false), 'dc-replace': () => this.find.open(true),
        'dc-dictate': () => this.dictation.toggle(), 'dc-spell': () => this.toggleSpelling(btn),
        // insert
        'dc-image': () => this.insertImage(), 'dc-pagebreak': () => this.insertHtml('<hr class="page-break"><p><br></p>', { after: true }),
        'dc-blankpage': () => this.insertHtml('<hr class="page-break"><p><br></p><hr class="page-break"><p><br></p>', { after: true }),
        'dc-rule': () => this.insertHtml('<hr><p><br></p>', { after: true }), 'dc-link': () => this.insertLink(),
        'dc-table-dialog': () => this.insertTable(),
        'dc-combine': () => this.pickAndCombine(),
        'dc-singlish': () => this.singlish.toggle(),
        'dc-oldfonts': () => this.oldFonts.run(),
        // table tab
        'dc-tbl': () => this.edit(() => this.tables.run(btn.dataset.op)),
      };
      if (btn && btn.dataset.menu) return this.openMenu(btn.dataset.menu, btn);
      return A[act] ? A[act]() : null;
    }

    // =================================================================
    //  setup
    // =================================================================
    fillSelects() {
      this.el.size.innerHTML = SIZES.map((s) => `<option value="${s}">${s}</option>`).join('');
      this.el.styles.innerHTML = WordEditorView.STYLES.map((st) => `<button type="button" class="rb-style" data-style="${st.id}" title="${esc(st.name)}">
          <span style="${st.css}">AaBbCc</span><small>${esc(st.name)}</small></button>`).join('');
    }

    bind() {
      const ed = this.el.editor;
      document.execCommand('defaultParagraphSeparator', false, 'p');
      ed.addEventListener('input', (e) => {
        if (/^insert(Paragraph|OrderedList|UnorderedList|FromPaste)|^format/.test(e.inputType || '')) TK.Structure.normalize(ed);
        // undo like Word: a new step at every space / new line, otherwise bursts of typing
        if (e.inputType === 'insertParagraph' || (e.inputType === 'insertText' && /\s/.test(e.data || ''))) this.history.commit();
        else this.history.record();
        this.changed();
      });
      ed.addEventListener('keyup', () => this.updateToolbar());
      ed.addEventListener('mouseup', () => this.updateToolbar());
      ed.addEventListener('keydown', (e) => this.onEditorKey(e));
      ed.addEventListener('beforeinput', (e) => {                // Undo / Redo from the right-click menu
        if (e.inputType === 'historyUndo') { e.preventDefault(); this.undo(); }
        if (e.inputType === 'historyRedo') { e.preventDefault(); this.redo(); }
      });
      document.addEventListener('selectionchange', () => {
        if (this.app.view === 'docs' && ed.contains(window.getSelection().anchorNode)) {
          cancelAnimationFrame(this._raf);
          this._raf = requestAnimationFrame(() => this.updateToolbar());
        }
      });
      this.el.ribbon.addEventListener('mousedown', (e) => {   // keep the editor's selection when using the ribbon
        if (e.target.closest('button')) e.preventDefault();
      });
      this.el.ribbon.addEventListener('dblclick', (e) => {
        if (e.target.closest('[data-act="dc-painter"]')) { this.painter.cancel(); this.painter.pick(true); }
      });
      this.fontPicker = new TK.FontPicker(this.el.font, (name) => (name ? this.applyFont(name) : this.keeper.restore()),
        () => this.documentFonts());
      this.el.size.addEventListener('change', () => this.setFontSize(parseFloat(this.el.size.value)));
      this.el.styles.addEventListener('click', (e) => { const b = e.target.closest('[data-style]'); if (b) this.applyStyle(b.dataset.style); });
      this.el.zoom.addEventListener('change', () => this.setZoom(this.el.zoom.value));
      const num = (inp, fn) => {                          // Layout boxes: apply on Enter, arrows, leaving the box
        const apply = () => {
          const v = parseFloat(inp.value);
          if (Number.isNaN(v) || String(v) === inp.dataset.applied) return;
          inp.dataset.applied = String(v);
          this.edit(() => fn(v));
        };
        inp.addEventListener('change', apply);
        inp.addEventListener('blur', apply);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
      };
      num(this.el.indLeft, (v) => this.para.indent('left', v));
      num(this.el.indRight, (v) => this.para.indent('right', v));
      num(this.el.spBefore, (v) => this.para.spaceBefore(v));
      num(this.el.spAfter, (v) => this.para.spaceAfter(v));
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
      if (!this.fontPicker.fonts.length) this.fontPicker.load();
      this.app.setStatus(this.doc ? `Documents · ${this.doc.name}` : 'Documents');
      if (this.doc) this.refreshGuides();
    }

    // =================================================================
    //  menus (drop-downs on the ribbon)
    // =================================================================
    openMenu(name, btn) {
      const L = TK.RibbonMenu.list;
      const P = TK.Palettes;
      const today = new Date();
      const fmtDate = (o) => today.toLocaleDateString('en-GB', o);
      const menus = {
        paste: [L([{ value: 'source', label: 'Keep Source Formatting', icon: 'clipboard-paste' }, { value: 'text', label: 'Keep Text Only', icon: 'type' }, { value: 'picture', label: 'Paste Picture', icon: 'image' }]),
          (v) => this.paste(v)],
        case: [L([{ value: 'sentence', label: 'Sentence case.' }, { value: 'lower', label: 'lowercase' }, { value: 'upper', label: 'UPPERCASE' }, { value: 'title', label: 'Capitalize Each Word' }, { value: 'toggle', label: 'tOGGLE cASE' }]),
          (v) => this.edit(() => this.text.changeCase(v))],
        effects: [L([{ value: 'caps', label: 'ALL CAPS', icon: 'case-upper' }, { value: 'smallcaps', label: 'Small Caps', icon: 'case-sensitive', style: 'font-variant:small-caps' }, '-', { value: 'none', label: 'Remove effects', icon: 'eraser' }]),
          (v) => this.edit(() => this.text.wrapSelection(v === 'caps' ? { textTransform: 'uppercase' } : v === 'smallcaps' ? { fontVariant: 'small-caps' } : { textTransform: 'none', fontVariant: 'normal' }))],
        hilite: [P.highlightMenu(), (v) => { if (v !== 'none') this.lastHilite = v; this.highlight(v === 'none' ? 'transparent' : v); this.swatches(); }],
        color: [P.colorMenu(), (v) => { const c = v === 'auto' ? '#000000' : v; this.lastColor = c; this.fontColor(c); this.swatches(); }],
        bullets: [L([{ value: 'disc', label: '●  Filled circle' }, { value: 'circle', label: '○  Hollow circle' }, { value: 'square', label: '▪  Square' }, '-', { value: 'none', label: 'None', icon: 'ban' }]),
          (v) => this.list('ul', v)],
        numbering: [L([{ value: 'decimal', label: '1.  2.  3.' }, { value: 'lower-alpha', label: 'a.  b.  c.' }, { value: 'upper-alpha', label: 'A.  B.  C.' }, { value: 'lower-roman', label: 'i.  ii.  iii.' }, { value: 'upper-roman', label: 'I.  II.  III.' }, '-', { value: 'none', label: 'None', icon: 'ban' }]),
          (v) => this.list('ol', v)],
        multilevel: [L([{ value: 'in', label: 'Increase list level', icon: 'indent-increase', hint: 'Tab' }, { value: 'out', label: 'Decrease list level', icon: 'indent-decrease', hint: 'Shift+Tab' }]),
          (v) => this.edit(() => document.execCommand(v === 'in' ? 'indent' : 'outdent'))],
        sort: [L([{ value: 'asc', label: 'Sort A → Z', icon: 'arrow-down-a-z' }, { value: 'desc', label: 'Sort Z → A', icon: 'arrow-down-z-a' }]),
          (v) => { let ok; this.edit(() => { ok = this.para.sort(v === 'desc'); }); if (!ok) TK.Toast.show('Select two or more paragraphs (or list items) to sort', 'warn'); }],
        spacing: [L([{ value: '1', label: '1.0' }, { value: '1.15', label: '1.15' }, { value: '1.5', label: '1.5' }, { value: '2', label: '2.0' }, { value: '2.5', label: '2.5' }, { value: '3', label: '3.0' }, '-',
          { value: 'before', label: 'Add space before paragraph', icon: 'arrow-up-to-line' }, { value: 'after0', label: 'Remove space after paragraph', icon: 'arrow-down-to-line' }]),
          (v) => this.edit(() => { if (v === 'before') this.para.spaceBefore(12); else if (v === 'after0') this.para.spaceAfter(0); else this.para.lineSpacing(v); })],
        shade: [P.colorMenu('No Color'), (v) => { const c = v === 'auto' ? '' : v; if (c) this.lastShade = c; this.edit(() => this.para.shading(c)); this.swatches(); }],
        borders: [L([{ value: 'bottom', label: 'Bottom Border', icon: 'panel-bottom' }, { value: 'top', label: 'Top Border', icon: 'panel-top' }, { value: 'left', label: 'Left Border', icon: 'panel-left' }, { value: 'right', label: 'Right Border', icon: 'panel-right' }, '-',
          { value: 'all', label: 'Outside Borders', icon: 'square' }, { value: 'none', label: 'No Border', icon: 'square-dashed' }, '-', { value: 'line', label: 'Horizontal Line', icon: 'minus' }]),
          (v) => (v === 'line' ? this.insertHtml('<hr><p><br></p>') : this.edit(() => this.para.borders(v)))],
        dictate: [null, (v) => (v === 'windows' ? this.dictate() : this.dictation.start(v))],
        select: [L([{ value: 'all', label: 'Select All', icon: 'text-select', hint: 'Ctrl+A' }]), () => { this.el.editor.focus(); document.execCommand('selectAll'); }],
        table: [TK.RibbonMenu.grid() + L([{ value: 'dialog', label: 'Insert Table…', icon: 'table' }]),
          (v) => { if (v === 'dialog') this.insertTable(); else { const [r, c] = v.slice(5).split('x').map(Number); this.insertTableHtml(r, c, true); } }],
        date: [L([fmtDate({ day: '2-digit', month: '2-digit', year: 'numeric' }), fmtDate({ day: 'numeric', month: 'long', year: 'numeric' }),
          fmtDate({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), today.toISOString().slice(0, 10),
          today.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })].map((d) => ({ value: d, label: d }))),
          (v) => this.edit(() => document.execCommand('insertText', false, v))],
        symbol: [`<div class="rb-symbols">${WordEditorView.SYMBOLS.map((c) => `<button type="button" data-pick="${esc(c)}">${esc(c)}</button>`).join('')}</div>`,
          (v) => this.edit(() => document.execCommand('insertText', false, v))],
        margins: [L(Object.keys(MARGINS).map((m) => ({ value: m, label: m, hint: MARGINS[m].map((x) => `${(x / 10).toFixed(1)}`).join(' / ') + ' cm' }))), (v) => this.setPage({ margins: v })],
        orientation: [L([{ value: 'portrait', label: 'Portrait', icon: 'rectangle-vertical' }, { value: 'landscape', label: 'Landscape', icon: 'rectangle-horizontal' }]), (v) => this.setPage({ landscape: v === 'landscape' })],
        size: [L(Object.keys(PAPERS).map((p) => ({ value: p, label: p, hint: `${PAPERS[p][0]} × ${PAPERS[p][1]} mm` }))), (v) => this.setPage({ paper: v })],
        cellshade: [P.colorMenu('No Color'), (v) => this.edit(() => { const td = this.tables.cell(); if (td) td.style.backgroundColor = v === 'auto' ? '' : v; })],
      };
      const m = menus[name];
      if (!m) return null;
      if (m[0] === null) {                                   // menus whose items are loaded first
        if (name === 'dictate') this.dictation.menuHtml().then((html) => { const menu = TK.RibbonMenu.open(btn, html, (it) => m[1](it.dataset.pick)); return menu; });
        return null;
      }
      const menu = TK.RibbonMenu.open(btn, m[0], (it) => m[1](it.dataset.pick));
      const more = menu.querySelector('[data-more]');
      if (more) more.addEventListener('change', () => { TK.RibbonMenu.close(); m[1](more.value.toUpperCase()); });
      return menu;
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
      this.painter.cancel();
      this.el.editor.innerHTML = html || '<p><br></p>';
      this.applyPage();
      this.render();
      this.el.scroll.scrollTop = 0;
      this.placeCaretAtStart();
      this.history.reset();
      this.ribbon.show('home');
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
      TK.Toast.show('Opening…', 'ok', 1200);
      this.openResult(await api.docs_open_dialog());
    }

    async openQueueItem(row) {
      if (!(await this.confirmDiscard())) return;
      this.app.navigate('docs');
      TK.Toast.show(`Opening ${row.name}…`, 'ok', 1500);
      this.openResult(await api.docs_open_item(row.id));
    }

    /** From PDF Studio: the converted PDF arrives here. */
    async openConverted(res) {
      if (!(await this.confirmDiscard())) return;
      this.app.navigate('docs');
      this.openResult(res);
    }

    openResult(res) {
      if (!res) return;
      if (res.error) { TK.ConfirmDialog.alert('Cannot open document', res.error, 'danger', 'file-x'); return; }
      this.load(new WordDocumentState(res), res.html);
      if (res.stats) {
        const s = res.stats;
        TK.Toast.show(`PDF converted: ${s.pages} page(s), ${s.tables} table(s), ${s.images} picture(s) — Save creates a .docx`, 'ok', 5000);
        (s.warnings || []).forEach((w) => TK.Toast.show(w, 'warn', 6000));
      } else if (res.converted) {
        TK.Toast.show(`${res.name}: converted for editing — Save will create a .docx`, 'warn', 4500);
      }
    }

    async closeDoc() {
      if (!(await this.confirmDiscard())) return;
      if (this.dictation.on) this.dictation.stop();
      this.doc = null;
      this.el.editor.innerHTML = '';
      this.images.clear();
      this.find.close();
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
      if (!has) { this.el.title.textContent = ''; this.el.stats.textContent = ''; this.ribbon.show('file'); return; }
      this.renderTitle();
      this.updateToolbar();
      this.refreshGuides();
      this.swatches();
    }

    renderTitle() {
      const d = this.doc;
      if (!d) return;
      this.el.title.innerHTML = `${esc(d.name)}${d.dirty ? ' <span class="text-ochre" title="Unsaved changes">●</span>' : ''}`;
      this.app.setStatus(`Documents · ${d.name}${d.path ? ` · ${d.path}` : ' · not saved yet'}`);
    }

    swatches() {
      const set = (act, c) => { const b = $(`[data-act="${act}"]`); if (b) b.style.setProperty('--swatch', c); };
      set('dc-hilite', this.lastHilite);
      set('dc-color', this.lastColor);
      set('dc-shade', this.lastShade);
    }

    applyPage() {
      const p = this.doc.page, s = this.el.sheet.style;
      s.width = `${p.width_mm}mm`;
      s.minHeight = `${p.height_mm}mm`;
      s.padding = `${p.margin_top_mm}mm ${p.margin_right_mm}mm ${p.margin_bottom_mm}mm ${p.margin_left_mm}mm`;
      const lbl = $('#dc-page-label');
      if (lbl) lbl.textContent = `${this.doc.paperName} · ${this.doc.landscape ? 'Landscape' : 'Portrait'} · ${this.doc.marginsName} margins`;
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
      this.images.place();
    }

    /** A change made outside a ribbon command (image resize, paste) — its own undo step. */
    committed() {
      this.history.commit();
      this.changed();
    }

    afterRestore() {
      this.images.clear();
      this.changed();
      this.updateToolbar();
      if (!this.find.panel.hidden) this.find.search(true);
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

    // ---------------- ribbon state ----------------
    updateToolbar() {
      if (!this.doc) return;
      const q = (c) => { try { return document.queryCommandState(c); } catch (_) { return false; } };
      $$('#view-docs [data-cmd]').forEach((b) => {
        const c = b.dataset.cmd;
        if (['bold', 'italic', 'underline', 'strikeThrough', 'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull', 'superscript', 'subscript'].includes(c)) {
          b.classList.toggle('is-on', q(c));
        }
      });
      const el = this.keeper.anchorElement();
      if (!el) return;
      $('[data-act="dc-bullets"]').classList.toggle('is-on', !!el.closest('ul'));
      $('[data-act="dc-numbering"]').classList.toggle('is-on', !!el.closest('ol'));
      const block = el.closest('h1,h2,h3,blockquote,p,li,td,th,div');
      let style = 'normal';
      if (block) {
        const t = block.tagName.toLowerCase();
        if (['h1', 'h2', 'h3'].includes(t)) style = t;
        else if (t === 'blockquote' && !block.getAttribute('style')) style = 'quote';
        else if (block.classList.contains('doc-title')) style = 'title';
        else if (block.classList.contains('doc-subtitle')) style = 'subtitle';
        else if (block.classList.contains('no-spacing')) style = 'nospacing';
      }
      $$('[data-style]', this.el.styles).forEach((b) => b.classList.toggle('is-on', b.dataset.style === style));
      const cs = getComputedStyle(el);
      const fam = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      this.fontPicker.set(fam);
      const pt = Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2;
      if (!this.el.size.querySelector(`option[value="${pt}"]`)) this.el.size.insertAdjacentHTML('beforeend', `<option value="${pt}">${pt}</option>`);
      this.el.size.value = String(pt);
      this.ribbon.setTableContext(!!el.closest('td,th'));
      if (this.ribbon.tab === 'layout') {
        const c = this.para.current();
        if (c) {
          const put = (inp, v) => { if (document.activeElement !== inp) { inp.value = v; inp.dataset.applied = String(v); } };
          put(this.el.indLeft, c.left);
          put(this.el.indRight, c.right);
          put(this.el.spBefore, c.before);
          put(this.el.spAfter, c.after);
        }
      }
      $('[data-act="dc-undo"]').disabled = !this.history.canUndo;
      $('[data-act="dc-redo"]').disabled = !this.history.canRedo;
    }

    // =================================================================
    //  editing commands — every change goes through edit() → one undo step
    // =================================================================
    edit(fn) {
      if (!this.doc) return;
      this.keeper.restore();
      this.history.commit();
      fn();
      TK.Structure.normalize(this.el.editor);
      this.keeper.capture();
      this.history.commit();
      this.changed();
      this.updateToolbar();
    }

    command(cmd, arg = null) {
      if (cmd === 'subscript' || cmd === 'superscript') return this.script(cmd === 'subscript' ? 'SUB' : 'SUP', cmd);
      this.edit(() => {
        document.execCommand('styleWithCSS', false, ['foreColor', 'hiliteColor', 'fontName'].includes(cmd));
        document.execCommand(cmd, false, arg);
        document.execCommand('styleWithCSS', false, false);
      });
    }

    /** Subscript / superscript toggle (Chromium does not reliably switch them off inside styled text). */
    script(tag, cmd) {
      this.edit(() => {
        const sel = window.getSelection();
        if (!sel.rangeCount) return;
        const r = sel.getRangeAt(0);
        const start = (r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer).closest(tag.toLowerCase());
        const inside = [...this.el.editor.querySelectorAll(tag.toLowerCase())].filter((el) => r.intersectsNode(el));
        if (start) inside.push(start);
        if (!inside.length) { document.execCommand(cmd); return; }
        const first = r.startContainer, fo = r.startOffset, last = r.endContainer, lo = r.endOffset;
        new Set(inside).forEach((el) => el.replaceWith(...el.childNodes));     // switch off: unwrap
        try { const nr = document.createRange(); nr.setStart(first, fo); nr.setEnd(last, lo); sel.removeAllRanges(); sel.addRange(nr); } catch (_) { /* keep */ }
      });
    }

    /** Font picker → selection. A Latin-only font keeps the Sinhala font behind it. */
    applyFont(name) {
      this.command('fontName', this.fontPicker.family(name));
    }

    /** Fonts used in this document (first family of every styled run), for the picker's top group. */
    documentFonts() {
      const out = new Set(['Calibri']);
      this.el.editor.querySelectorAll('[style*="font-family"], font[face]').forEach((el) => {
        const v = el.style.fontFamily || el.getAttribute('face') || '';
        const first = v.split(',')[0].replace(/["']/g, '').trim();
        if (first) out.add(first);
      });
      return [...out].slice(0, 12);
    }

    setFontSize(pt) {
      if (!pt) return;
      this.edit(() => this.text.wrapSelection({ fontSize: `${pt}pt` }));
    }

    stepSize(d) {
      const cur = parseFloat(this.el.size.value) || 11;
      const next = d > 0 ? SIZES.find((s) => s > cur) : [...SIZES].reverse().find((s) => s < cur);
      if (next) this.setFontSize(next);
    }

    highlight(color) { this.command('hiliteColor', color); }

    fontColor(color) { this.command('foreColor', color); }

    applyStyle(id) {
      const st = WordEditorView.STYLES.find((s) => s.id === id);
      if (!st) return;
      this.edit(() => {
        document.execCommand('formatBlock', false, `<${st.tag}>`);
        this.para.blocks().forEach((b) => {
          b.classList.remove('doc-title', 'doc-subtitle', 'no-spacing');
          if (st.cls) b.classList.add(st.cls);
          if (!b.className) b.removeAttribute('class');
          if (st.tag === 'blockquote') b.removeAttribute('style');
        });
      });
    }

    list(kind, type) {
      this.edit(() => {
        const el = this.keeper.anchorElement();
        const inList = el && el.closest(kind);
        if (type === 'none') { if (inList) document.execCommand(kind === 'ul' ? 'insertUnorderedList' : 'insertOrderedList'); return; }
        if (!inList) document.execCommand(kind === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
        else if (!type) { document.execCommand(kind === 'ul' ? 'insertUnorderedList' : 'insertOrderedList'); return; }
        this.keeper.capture();
        if (type) this.para.listStyle(['disc', 'decimal'].includes(type) ? '' : type);
      });
    }

    /** Insert HTML at the caret. Blocks (tables, pictures, page breaks) go after a selection, never over it. */
    insertHtml(html, { after = false, newLine = false } = {}) {
      this.edit(() => {
        if (after) this.collapseToEnd();
        if (newLine) {                                   // blocks start on their own line, like Word
          const el = this.keeper.anchorElement();
          const block = el && el.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,div');
          if (block && block !== this.el.editor && (block.textContent.trim() || block.querySelector('img,table'))) {
            document.execCommand('insertParagraph');
          }
        }
        document.execCommand('insertHTML', false, html);
      });
    }

    collapseToEnd() {
      const s = window.getSelection();
      if (s.rangeCount && !s.isCollapsed) s.collapseToEnd();
    }

    async insertImage() {
      if (!this.doc) return;
      const info = await api.docs_pick_image();
      if (!info) return;
      const w = Math.round(Math.min(info.w, this.el.editor.clientWidth * 0.7));
      this.insertHtml(`<img src="${info.url}" style="width:${w}px">`, { after: true });
    }

    async insertTable() {
      if (!this.doc) return;
      const r = await InsertTableDialog.ask();
      if (r) this.insertTableHtml(r.rows, r.cols, r.header);
    }

    insertTableHtml(rows, cols, header) {
      this.edit(() => {
        this.collapseToEnd();
        document.execCommand('insertHTML', false, TK.TableTools.html(rows, cols, header).replace('<table class="doc-table">', '<table class="doc-table" data-new="1">'));
        const table = this.el.editor.querySelector('table[data-new]');
        if (!table) return;
        table.removeAttribute('data-new');
        const range = document.createRange();                 // cursor into the first cell
        range.selectNodeContents(table.querySelector('td,th'));
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
    }

    async insertLink() {
      if (!this.doc) return;
      const selText = window.getSelection().toString() || (this.keeper.range ? this.keeper.range.toString() : '');
      const url = await PromptDialog.ask({ title: 'INSERT LINK', label: 'Address (web page or e-mail)', value: 'https://', ok: 'Insert link' });
      if (!url) return;
      const href = /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(url) ? `mailto:${url}` : url;
      this.edit(() => {
        if (selText) document.execCommand('createLink', false, href);
        else document.execCommand('insertHTML', false, `<a href="${esc(href)}">${esc(url)}</a>&nbsp;`);
      });
    }

    clip(kind) {
      this.keeper.restore();
      if (kind === 'cut') this.edit(() => document.execCommand('cut'));
      else document.execCommand('copy');
    }

    async paste(mode) {
      if (!this.doc) return;
      const c = await api.clipboard_read();
      if (!c) return TK.Toast.show('The clipboard is empty', 'warn');
      if (c.files && c.files.items.length && mode !== 'text') return this.combine(c.files.items);
      if (mode === 'picture' || (mode === 'source' && !c.html && !c.text && c.image)) {
        if (!c.image) return TK.Toast.show('There is no picture on the clipboard', 'warn');
        const w = Math.round(Math.min(c.imageWidth || 400, this.el.editor.clientWidth * 0.7));
        return this.insertHtml(`<img src="${c.image}" style="width:${w}px">`);
      }
      if (mode === 'text' || !c.html) return this.edit(() => document.execCommand('insertText', false, c.text || ''));
      return this.insertHtml(TK.PasteSanitizer.clean(c.html));
    }

    // =================================================================
    //  combine files: copied in File Explorer → Ctrl+V, or Insert › Combine Files
    // =================================================================
    async pasteCopiedFiles() {
      if (!this.doc) return false;
      const res = await api.clipboard_files();
      if (!res || !res.items.length) return false;
      await this.combine(res.items);
      return true;
    }

    async pickAndCombine() {
      if (!this.doc) return;
      const res = await api.docs_pick_files();
      if (res && res.items.length) await this.combine(res.items, true);
    }

    /** One file → straight in. Several → "Arrange pasted items" pop-up first. */
    async combine(items, alwaysAsk = false) {
      const usable = items.filter((i) => i.ok);
      if (!usable.length) {
        return TK.ConfirmDialog.alert('Cannot paste these files', items.map((i) => `${i.name}: ${i.reason || 'not supported'}`).join('\n'), 'warn', 'file-x');
      }
      this.keeper.capture();
      let plan;
      if (items.length === 1 && !alwaysAsk) plan = { items: usable, separator: 'none', picture: 'fit', heading: false };
      else plan = await TK.PasteOrderDialog.ask(items);
      if (!plan) return null;
      return this.runCombine(plan);
    }

    async runCombine(plan) {
      const opts = { picture: plan.picture, heading: plan.heading, max_px: Math.max(200, Math.floor(this.el.editor.clientWidth - 4)) };
      const sep = { page: '<hr class="page-break">', line: '<p><br></p>', none: '' }[plan.separator] ?? '';
      const total = plan.items.length;
      const progress = total > 1 ? new TK.CombineProgress(total).open() : null;
      const parts = [], failed = [];
      let half = [];                                               // "half width" pictures go two per line
      const flushHalf = () => { if (half.length) { parts.push(`<p>${half.join('&nbsp;')}</p>`); half = []; } };
      for (let i = 0; i < total; i++) {
        const it = plan.items[i];
        if (progress) { if (progress.cancelled) break; progress.step(i, it.name); }
        const res = await api.docs_import_item(it.path, opts);
        if (!res || res.error) { failed.push(`${it.name}: ${res ? res.error : 'no answer'}`); continue; }
        if (plan.picture === 'half' && res.kind === 'image' && !plan.heading) {
          half.push(res.html.replace(/^<p[^>]*>|<\/p>$/g, ''));
          if (half.length === 2) flushHalf();
          continue;
        }
        flushHalf();
        parts.push(res.html);
      }
      flushHalf();
      if (progress) { progress.step(total, 'done'); progress.close(); }
      if (parts.length) {
        let html = parts.map((p, k) => (k ? sep : '') + p).join('') + '<p><br></p>';
        // an item that already ends with a page break + a "new page" separator would leave a blank page
        html = html.replace(/(<hr class="page-break">(\s*<p><br><\/p>)*\s*){2,}/g, '<hr class="page-break">');
        this.insertHtml(html, { after: true, newLine: true });      // one undo step for the whole combine
        TK.Toast.show(`Added ${parts.length === total ? `all ${total}` : `${parts.length} of ${total}`} item${total === 1 ? '' : 's'} — Ctrl+Z undoes it in one step`, 'ok', 4000);
      }
      if (failed.length) TK.ConfirmDialog.alert('Some files could not be added', failed.join('\n\n'), 'warn', 'file-x');
      return parts.length;
    }

    undo() {
      if (this.history.undo()) this.updateToolbar();
    }

    redo() {
      if (this.history.redo()) this.updateToolbar();
    }

    /** A phrase from TEKTON dictation → typed at the cursor (one undo step per phrase). */
    insertDictated(text) {
      if (!this.doc || !text) return;
      if (this.app.view !== 'docs') this.app.navigate('docs');      // text always lands where you can see it
      this.edit(() => {
        const sel = window.getSelection();
        let before = '';
        if (sel.rangeCount) {
          const r = sel.getRangeAt(0).cloneRange();
          r.collapse(true);
          const pre = document.createRange();
          pre.selectNodeContents(this.el.editor);
          pre.setEnd(r.startContainer, r.startOffset);
          before = pre.toString().slice(-1);
        }
        const lines = text.split('\n');
        lines.forEach((line, i) => {
          if (i > 0) document.execCommand('insertParagraph');
          let t = line.trim();
          if (!t) return;
          if (i === 0 && before && !/\s/.test(before) && !/^[.,?!:;]/.test(t)) t = ` ${t}`;
          document.execCommand('insertText', false, t);
        });
      });
    }

    /** Windows voice typing (Win+H) — for languages Windows supports. */
    async dictate() {
      if (!this.doc) return;
      this.el.editor.focus();
      const res = await api.start_dictation();
      if (res && res.error) TK.ConfirmDialog.alert('Dictation', res.error, 'warn', 'mic-off');
      else TK.Toast.show('Windows voice typing is on — speak now. Press Win+H again (or click the mic) to stop.', 'ok', 5000);
    }

    toggleSpelling(btn) {
      const ed = this.el.editor;
      const on = ed.getAttribute('spellcheck') !== 'false';
      ed.setAttribute('spellcheck', on ? 'false' : 'true');
      btn.classList.toggle('is-on', !on);
      ed.blur();                                           // WebView2 re-checks (or clears) the red underlines on focus
      ed.focus({ preventScroll: true });
      this.keeper.restore();
      TK.Toast.show(on ? 'Spelling check off' : 'Spelling check on — right-click a red word for suggestions');
    }

    onEditorKey(e) {
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); return; }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); this.redo(); return; }
      if (k === 'escape' && this.painter.armed) { this.painter.cancel(); return; }
      if (ctrl && !e.shiftKey && !e.altKey) {
        const keys = { ']': () => this.stepSize(1), '[': () => this.stepSize(-1), l: () => this.command('justifyLeft'), e: () => this.command('justifyCenter'),
          r: () => this.command('justifyRight'), j: () => this.command('justifyFull'), k: () => this.insertLink(), enter: () => this.insertHtml('<hr class="page-break"><p><br></p>', { after: true }) };
        if (keys[k]) { e.preventDefault(); keys[k](); return; }
      }
      if (k === 'tab') {                       // Tab = next cell / list level / tab space
        const cell = this.tables.cell();
        e.preventDefault();
        if (cell) {
          const cells = [...cell.closest('table').querySelectorAll('td,th')];
          const next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
          if (next) { const r = document.createRange(); r.selectNodeContents(next); r.collapse(true); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
          return;
        }
        if (this.keeper.anchorElement()?.closest('li')) this.edit(() => document.execCommand(e.shiftKey ? 'outdent' : 'indent'));
        else this.edit(() => document.execCommand('insertHTML', false, '&emsp;'));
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
      else if (ctrl && e.shiftKey && k === 'l' && this.doc) { e.preventDefault(); this.singlish.toggle(); }
      else if (ctrl && k === 'f' && this.doc) { e.preventDefault(); this.find.open(false); }
      else if (ctrl && k === 'h' && this.doc) { e.preventDefault(); this.find.open(true); }
    }
  }

  Object.assign(TK, { WordDocumentState, TemplatePickerDialog, InsertTableDialog, PromptDialog, WordEditorView });
})();
