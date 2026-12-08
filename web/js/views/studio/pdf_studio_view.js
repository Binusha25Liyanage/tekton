/* PdfStudioView — the PDF Studio screen (controller).
 * Owns a StudioDocument + History, draws pages/thumbnails, handles tools and page operations.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, $$, esc, api } = TK;

  const PT_TO_PX = 96 / 72;                    // 100 % zoom = real size on a 96-dpi screen
  const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  const TOOLS = {
    select: { icon: 'mouse-pointer-2', label: 'Select / move', short: 'Select', key: 'V' },
    text: { icon: 'type', label: 'Add text', short: 'Text', key: 'T' },
    highlight: { icon: 'highlighter', label: 'Highlight', short: 'Highlight', key: 'H' },
    rect: { icon: 'square', label: 'Rectangle', short: 'Rectangle', key: 'R' },
    whiteout: { icon: 'eraser', label: 'White-out (cover text)', short: 'White-out', key: 'W' },
    ink: { icon: 'pen-line', label: 'Pen / draw', short: 'Pen', key: 'P' },
  };

  class PdfStudioView {
    constructor(app) {
      this.app = app;
      this.doc = null;
      this.history = null;
      this.zoom = 1;
      this.fitWidth = true;
      this.tool = 'select';
      this.sel = null;                     // { page: StudioPage, obj: Annotation }
      this.cur = 0;                        // current page index
      this.hits = [];
      this.hitIdx = -1;
      this.defaults = {
        text: { font: 'Helvetica', size: 14, color: '#1F1C1A', bold: false, italic: false },
        highlight: { color: '#FFE14D', opacity: 0.35 },
        rect: { color: '#A4442F', stroke: 2 },
        ink: { color: '#1F1C1A', stroke: 2 },
      };
      this.signature = null;
      this.el = {
        pages: $('#st-pages'), scroll: $('#st-scroll'), thumbs: $('#st-thumbs'), props: $('#st-props'),
        empty: $('#st-empty'), work: $('#st-work'), title: $('#st-title'), tools: $('#st-tools'),
        zoom: $('#st-zoom'), search: $('#st-search'), hitCount: $('#st-hitcount'),
      };
      this.observer = new IntersectionObserver((entries) => entries.forEach((en) => {
        if (en.isIntersecting) this.loadPageImage(en.target);
      }), { root: this.el.scroll, rootMargin: '600px 0px' });
      this.buildToolButtons();
      this.bindEvents();
      this.actions = {
        'st-open': () => this.openDialog(),
        'st-new': () => this.newBlank(),
        'st-merge': () => this.mergePdf(),
        'st-image-page': () => this.insertImagePage(),
        'st-blank': () => this.insertBlank(),
        'st-save': () => this.save(false),
        'st-save-as': () => this.save(true),
        'st-send': () => this.sendToQueue(),
        'st-to-word': () => this.toWord(),
        'st-undo': () => this.undo(),
        'st-redo': () => this.redo(),
        'st-zoom-in': () => this.stepZoom(1),
        'st-zoom-out': () => this.stepZoom(-1),
        'st-fit': () => this.setZoom('fit'),
        'st-image': () => this.placeImage(),
        'st-signature': () => this.placeSignature(),
        'st-search-prev': () => this.gotoHit(this.hitIdx - 1),
        'st-search-next': () => this.gotoHit(this.hitIdx + 1),
        'st-close': () => this.closeDoc(),
      };
      this.render();
    }

    handles(act) { return act in this.actions || act.startsWith('stp-'); }

    run(act, btn) {
      if (act.startsWith('stp-')) return this.pageAction(act.slice(4), btn);
      return this.actions[act]();
    }

    get scale() { return this.zoom * PT_TO_PX; }
    get page() { return this.doc ? this.doc.pages[this.cur] : null; }

    // =================================================================
    //  document lifecycle
    // =================================================================
    async confirmDiscard() {
      if (!this.doc || !this.doc.dirty) return true;
      return TK.ConfirmDialog.ask({ title: 'Unsaved changes', icon: 'alert-triangle', tone: 'warn', ok: 'Discard changes',
        message: `“${this.doc.name}” has changes that are not saved.\nDiscard them?` });
    }

    setDoc(doc) {
      this.doc = doc;
      this.history = doc ? new TK.History(doc) : null;
      this.sel = null;
      this.cur = 0;
      this.clearSearch();
      this.fitWidth = true;
      this.render();
      if (doc) requestAnimationFrame(() => this.setZoom('fit'));
    }

    async openDialog() {
      if (!(await this.confirmDiscard())) return;
      const res = await api.studio_open_dialog();
      if (res && !res.error) this.setDoc(new TK.StudioDocument(res));
      else if (res && res.error) TK.ConfirmDialog.alert('Cannot open PDF', res.error, 'danger', 'file-x');
    }

    async openQueueItem(row) {
      if (!(await this.confirmDiscard())) return;
      this.app.navigate('studio');
      TK.Toast.show(`Opening ${row.name}…`, 'ok', 1500);
      const res = await api.studio_open_item(row.id);
      if (!res || res.error) return TK.ConfirmDialog.alert('Cannot open in PDF Studio', res ? res.error : 'Unknown error', 'danger', 'file-x');
      if (res.imagePage) {
        const doc = new TK.StudioDocument({ name: row.name.replace(/\.[^.]+$/, '') + '.pdf' });
        doc.pages = [this.imagePage(res.imagePage)];
        this.setDoc(doc);
      } else {
        this.setDoc(new TK.StudioDocument(res));
      }
    }

    async newBlank() {
      if (!(await this.confirmDiscard())) return;
      this.setDoc(TK.StudioDocument.blank());
      this.setTool('text');
    }

    async closeDoc() {
      if (!(await this.confirmDiscard())) return;
      api.studio_close();
      this.setDoc(null);
    }

    // =================================================================
    //  rendering
    // =================================================================
    render() {
      const has = !!this.doc;
      this.el.empty.hidden = has;
      this.el.work.hidden = !has;
      $$('#view-studio [data-needs-doc]').forEach((b) => { b.disabled = !has; });
      if (!has) { this.el.title.textContent = 'No document'; this.renderProps(); return; }
      this.renderTitle();
      this.renderPages();
      this.renderThumbs();
      this.renderProps();
      this.renderUndo();
    }

    renderTitle() {
      const d = this.doc;
      this.el.title.innerHTML = `${esc(d.name)}${d.dirty ? ' <span class="text-ochre" title="Unsaved changes">●</span>' : ''}
        <span class="text-light-on-surface-variant font-normal"> · ${d.pages.length} page${d.pages.length === 1 ? '' : 's'}</span>`;
    }

    renderUndo() {
      $('[data-act="st-undo"]').disabled = !this.history || !this.history.canUndo;
      $('[data-act="st-redo"]').disabled = !this.history || !this.history.canRedo;
    }

    renderPages() {
      const s = this.scale;
      this.observer.disconnect();
      this.el.pages.innerHTML = '';
      this.doc.pages.forEach((p, i) => {
        const div = document.createElement('div');
        div.className = 'st-page';
        div.dataset.uid = p.uid;
        div.style.width = `${p.dispW * s}px`;
        div.style.height = `${p.dispH * s}px`;
        div.innerHTML = `<img class="st-img" alt="" draggable="false"${p.isBlank ? ' hidden' : ''}>
          <div class="st-hits"></div><div class="st-layer tool-${this.tool}"></div>
          <span class="st-pno">${i + 1}</span>`;
        this.el.pages.appendChild(div);
        this.renderObjects(p, div);
        if (!p.isBlank) this.observer.observe(div);
      });
      this.renderHits();
    }

    pageEl(page) {
      return this.el.pages.querySelector(`.st-page[data-uid="${page.uid}"]`);
    }

    renderObjects(page, div = this.pageEl(page)) {
      if (!div) return;
      const layer = div.querySelector('.st-layer');
      layer.innerHTML = '';
      const s = this.scale;
      page.objects.forEach((o) => {
        const el = o.createElement(s);
        if (this.sel && this.sel.obj === o) this.decorateSelected(el, o);
        layer.appendChild(el);
        if (o instanceof TK.TextAnnotation) o.measure(el, s);
      });
    }

    decorateSelected(el, o) {
      el.classList.add('annot-selected');
      if (o.resizable) el.insertAdjacentHTML('beforeend', '<span class="annot-handle" data-handle></span>');
    }

    async loadPageImage(div) {
      const p = this.doc && this.doc.page(div.dataset.uid);
      if (!p || p.isBlank) return;
      const scale = this.scale * (window.devicePixelRatio || 1);
      const key = `${p.src}:${p.index}:${p.rotate}:${scale.toFixed(2)}`;
      const img = div.querySelector('.st-img');
      if (img.dataset.key === key) return;
      img.dataset.key = key;
      const url = await api.studio_page(p.src, p.index, p.rotate, scale, false);
      if (img.dataset.key === key && url) img.src = url;
    }

    renderThumbs() {
      const t = this.el.thumbs;
      t.innerHTML = this.doc.pages.map((p, i) => {
        const ratio = p.dispH / p.dispW;
        const w = 96, h = Math.round(w * ratio);
        return `<div class="st-thumb ${i === this.cur ? 'is-current' : ''}" draggable="true" data-i="${i}" data-uid="${p.uid}">
          <div class="st-thumb-img" style="width:${w}px;height:${h}px">${p.isBlank ? '' : '<img alt="" draggable="false">'}
            ${p.objects.length ? `<span class="st-thumb-badge" title="${p.objects.length} object(s) added">${p.objects.length}</span>` : ''}</div>
          <span class="font-mono text-mono-xs">${i + 1}</span></div>`;
      }).join('');
      this.doc.pages.forEach(async (p, i) => {
        if (p.isBlank) return;
        const url = await api.studio_page(p.src, p.index, p.rotate, 0.25, true);
        const img = t.querySelector(`.st-thumb[data-uid="${p.uid}"] img`);
        if (img && url) img.src = url;
        if (i === this.cur) img && img.scrollIntoView({ block: 'nearest' });
      });
    }

    markCurrentThumb() {
      $$('.st-thumb', this.el.thumbs).forEach((t) => t.classList.toggle('is-current', +t.dataset.i === this.cur));
    }

    // ---------------- properties panel ----------------
    renderProps() {
      const el = this.el.props;
      if (!this.doc) { el.innerHTML = ''; return; }
      const p = this.page;
      const o = this.sel ? this.sel.obj : null;
      const sizeMm = p ? `${Math.round(p.dispW * 25.4 / 72)} × ${Math.round(p.dispH * 25.4 / 72)} mm` : '';
      const ib = 'inline-flex items-center justify-center w-8 h-8 rounded border border-granite bg-parchment hover:bg-limestone disabled:opacity-40';
      let html = `<section class="border-b border-light-outline-variant pb-gutter-md">
        <h2 class="section-title mb-gutter-sm">PAGE ${this.cur + 1} OF ${this.doc.pages.length}</h2>
        <p class="font-mono text-mono-xs text-light-on-surface-variant mb-gutter-sm">${sizeMm}${p && p.isBlank ? ' · blank page' : ''}</p>
        <div class="grid grid-cols-4 gap-1.5">
          <button type="button" class="${ib}" data-act="stp-rotl" title="Rotate left"><i data-lucide="rotate-ccw" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-rotr" title="Rotate right"><i data-lucide="rotate-cw" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-up" title="Move page up" ${this.cur === 0 ? 'disabled' : ''}><i data-lucide="arrow-up" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-down" title="Move page down" ${this.cur >= this.doc.pages.length - 1 ? 'disabled' : ''}><i data-lucide="arrow-down" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-dup" title="Duplicate page"><i data-lucide="copy" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-blank" title="Insert blank page after"><i data-lucide="file-plus-2" class="w-4 h-4"></i></button>
          <button type="button" class="${ib}" data-act="stp-clear" title="Remove all added objects from this page" ${p && p.objects.length ? '' : 'disabled'}><i data-lucide="brush-cleaning" class="w-4 h-4"></i></button>
          <button type="button" class="${ib} !text-terracotta !border-terracotta" data-act="stp-delete" title="Delete page" ${this.doc.pages.length < 2 ? 'disabled' : ''}><i data-lucide="trash-2" class="w-4 h-4"></i></button>
        </div></section>`;

      // selected object, or defaults for the current tool
      const target = o || (this.defaults[this.tool] ? { type: this.tool === 'ink' ? 'ink' : this.tool, ...this.defaults[this.tool] } : null);
      if (target) {
        const title = o ? `SELECTED: ${o.label.toUpperCase()}` : `${TOOLS[this.tool].label.toUpperCase()} — STYLE`;
        html += `<section class="border-b border-light-outline-variant pb-gutter-md"><h2 class="section-title mb-gutter-sm">${title}</h2>
          <div class="space-y-2 text-body-sm">${this.propControls(target)}</div>
          ${o ? `<div class="flex gap-1.5 mt-gutter-md">
            <button type="button" class="btn-secondary flex-1 justify-center" data-act="stp-objdup"><i data-lucide="copy" class="w-4 h-4"></i>Duplicate</button>
            <button type="button" class="btn-danger flex-1 justify-center" data-act="stp-objdel"><i data-lucide="trash-2" class="w-4 h-4"></i>Delete</button></div>` : ''}
          </section>`;
      }
      html +=`<section><h2 class="section-title mb-gutter-xs">TIPS</h2>
        <ul class="text-body-sm text-light-on-surface-variant space-y-1 leading-snug list-disc pl-4">
          <li>Double-click text to edit it.</li>
          <li>Drag thumbnails to reorder pages.</li>
          <li>White-out + Text = replace words on a page.</li>
          <li>Arrow keys nudge the selected object (Shift = 10 pt).</li>
          <li>Ctrl+Z undo · Ctrl+Y redo · Ctrl+S save.</li></ul></section>`;
      el.innerHTML = html;
      TK.icons();
      el.querySelectorAll('[data-prop]').forEach((inp) => {
        inp.addEventListener(inp.type === 'color' || inp.type === 'range' ? 'input' : 'change', () => this.setProp(inp.dataset.prop, inp));
      });
    }

    propControls(t) {
      const row = (label, ctl) => `<div class="grid grid-cols-[80px_1fr] items-center gap-2"><label class="text-light-on-surface-variant">${label}</label>${ctl}</div>`;
      const color = (v) => row('Colour', `<input type="color" data-prop="color" value="${esc(v)}" class="h-8 w-full rounded border border-granite bg-limestone p-0.5">`);
      if (t.type === 'text') {
        return row('Font', `<select data-prop="font" class="field">${['Helvetica', 'Times', 'Courier'].map((f) => `<option${f === t.font ? ' selected' : ''}>${f}</option>`).join('')}</select>`)
          + row('Size', `<input type="number" min="4" max="200" data-prop="size" value="${t.size}" class="field font-mono">`)
          + color(t.color)
          + row('Style', `<div class="flex gap-1.5">
              <label class="btn-sm !py-1 flex items-center gap-1"><input type="checkbox" data-prop="bold" class="check" ${t.bold ? 'checked' : ''}><b>B</b></label>
              <label class="btn-sm !py-1 flex items-center gap-1"><input type="checkbox" data-prop="italic" class="check" ${t.italic ? 'checked' : ''}><i>I</i></label></div>`)
          + (this.sel ? row('Align', `<select data-prop="align" class="field">${['left', 'center', 'right'].map((a) => `<option${a === t.align ? ' selected' : ''}>${a}</option>`).join('')}</select>`) : '');
      }
      if (t.type === 'highlight') {
        return color(t.color) + row('Opacity', `<input type="range" min="0.1" max="0.8" step="0.05" data-prop="opacity" value="${t.opacity}" class="w-full accent-bronze">`);
      }
      if (t.type === 'rect' || t.type === 'ink') {
        return color(t.color) + row('Line', `<input type="number" min="0.5" max="20" step="0.5" data-prop="stroke" value="${t.stroke}" class="field font-mono">`);
      }
      if (t.type === 'image') {
        return `<p class="text-light-on-surface-variant">Drag to move · drag the corner handle to resize (keeps proportions).</p>`;
      }
      if (t.type === 'whiteout') {
        return `<p class="text-light-on-surface-variant">Covers what is underneath with white when saved / printed.</p>`;
      }
      return '';
    }

    setProp(name, inp) {
      let v = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (['size', 'stroke', 'opacity'].includes(name)) v = parseFloat(v) || 1;
      if (this.sel) {
        if (!this._propEditing) { this.history.checkpoint(); this._propEditing = true; setTimeout(() => { this._propEditing = false; }, 600); }
        this.sel.obj[name] = v;
        this.renderObjects(this.sel.page);
        this.afterChange(false);
      } else if (this.defaults[this.tool]) {
        this.defaults[this.tool][name] = v;
      }
    }

    // =================================================================
    //  tools
    // =================================================================
    buildToolButtons() {
      const html = Object.entries(TOOLS).map(([k, t]) => `<button type="button" class="st-tool" data-tool="${k}" title="${t.label} (${t.key})" data-needs-doc>
        <i data-lucide="${t.icon}" class="w-4 h-4"></i><span>${t.short}</span></button>`).join('')
        + `<span class="divider-v"></span>
          <button type="button" class="st-tool" data-act="st-image" title="Insert image (I)" data-needs-doc><i data-lucide="image-plus" class="w-4 h-4"></i><span>Image</span></button>
          <button type="button" class="st-tool" data-act="st-signature" title="Signature (S)" data-needs-doc><i data-lucide="signature" class="w-4 h-4"></i><span>Signature</span></button>`;
      this.el.tools.innerHTML = html;
      this.el.tools.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tool]');
        if (b && !b.disabled) this.setTool(b.dataset.tool);
      });
      this.markTool();
    }

    setTool(t) {
      this.tool = t;
      if (t !== 'select') this.select(null, false);
      this.markTool();
      $$('.st-layer', this.el.pages).forEach((l) => { l.className = `st-layer tool-${t}`; });
      this.renderProps();
    }

    markTool() {
      $$('[data-tool]', this.el.tools).forEach((b) => b.classList.toggle('is-active', b.dataset.tool === this.tool));
    }

    select(page, obj, rerender = true) {
      const prev = this.sel;
      this.sel = obj ? { page, obj } : null;
      if (rerender) {
        if (prev && prev.page !== page) this.renderObjects(prev.page);
        if (page) this.renderObjects(page);
        else if (prev) this.renderObjects(prev.page);
        this.renderProps();
      }
    }

    afterChange(rebuildThumbs = true) {
      this.renderTitle();
      this.renderUndo();
      if (rebuildThumbs) this.renderThumbs();
    }

    // ---------------- pointer handling ----------------
    bindEvents() {
      const pages = this.el.pages;
      pages.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      pages.addEventListener('dblclick', (e) => {
        const a = e.target.closest('.annot-text');
        if (a) this.editText(a);
      });
      this.el.scroll.addEventListener('scroll', () => this.trackCurrentPage(), { passive: true });
      new ResizeObserver(() => { if (this.fitWidth && this.doc) this.setZoom('fit', true); }).observe(this.el.scroll);
      this.el.zoom.addEventListener('change', () => this.setZoom(this.el.zoom.value));
      this.el.search.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) this.gotoHit(this.hitIdx - 1); else this.runSearch(); }
        if (e.key === 'Escape') { this.el.search.value = ''; this.clearSearch(); this.el.search.blur(); }
      });
      // thumbnails: click = go to page, drag = reorder
      const t = this.el.thumbs;
      t.addEventListener('click', (e) => { const th = e.target.closest('.st-thumb'); if (th) this.gotoPage(+th.dataset.i); });
      t.addEventListener('dragstart', (e) => { const th = e.target.closest('.st-thumb'); if (th) { this.dragFrom = +th.dataset.i; e.dataTransfer.effectAllowed = 'move'; } });
      t.addEventListener('dragover', (e) => { const th = e.target.closest('.st-thumb'); if (th) { e.preventDefault(); $$('.st-thumb', t).forEach((x) => x.classList.toggle('drop-target', x === th)); } });
      t.addEventListener('dragleave', () => $$('.st-thumb', t).forEach((x) => x.classList.remove('drop-target')));
      t.addEventListener('drop', (e) => {
        e.preventDefault();
        const th = e.target.closest('.st-thumb');
        $$('.st-thumb', t).forEach((x) => x.classList.remove('drop-target'));
        if (th && this.dragFrom != null) this.movePage(this.dragFrom, +th.dataset.i);
        this.dragFrom = null;
      });
    }

    pointToPage(e, layer) {
      const r = layer.getBoundingClientRect();
      return [(e.clientX - r.left) / this.scale, (e.clientY - r.top) / this.scale];
    }

    onPointerDown(e) {
      if (e.button !== 0) return;
      const layer = e.target.closest('.st-layer');
      if (!layer) return;
      const pageDiv = layer.parentElement;
      const page = this.doc.page(pageDiv.dataset.uid);
      const idx = this.doc.pageIndex(page.uid);
      if (idx !== this.cur) { this.cur = idx; this.markCurrentThumb(); }
      const annEl = e.target.closest('.annot');
      if (annEl && annEl.isContentEditable) return;               // typing in a text box
      const [x, y] = this.pointToPage(e, layer);

      if (this.tool === 'select') {
        if (!annEl) { this.select(null, null); return; }
        const obj = page.find(annEl.dataset.oid);
        if (!this.sel || this.sel.obj !== obj) this.select(page, obj);
        const el = layer.querySelector(`[data-oid="${obj.id}"]`);
        if (e.target.closest('[data-handle]')) this.dragResize(e, page, obj, el, layer);
        else this.dragMove(e, page, obj, el, layer, x, y);
        return;
      }
      if (this.tool === 'text') {
        e.preventDefault();
        this.history.checkpoint();
        const obj = new TK.TextAnnotation({ type: 'text', x, y: y - this.defaults.text.size * 0.6, ...this.defaults.text });
        page.objects.push(obj);
        this.select(page, obj);
        const el = layer.querySelector(`[data-oid="${obj.id}"]`);
        this.editText(el, true);
        return;
      }
      if (['highlight', 'rect', 'whiteout'].includes(this.tool)) return this.dragBox(e, page, layer, x, y);
      if (this.tool === 'ink') return this.dragInk(e, page, layer, x, y);
      return null;
    }

    capture(e, onMove, onUp) {
      const target = e.target;
      try { target.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      const move = (ev) => onMove(ev);
      const up = (ev) => {
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', up);
        target.removeEventListener('pointercancel', up);
        onUp(ev);
      };
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', up);
      target.addEventListener('pointercancel', up);
    }

    dragMove(e, page, obj, el, layer, x0, y0) {
      let moved = false, lx = x0, ly = y0;
      this.capture(e, (ev) => {
        const [x, y] = this.pointToPage(ev, layer);
        if (!moved && Math.hypot(x - x0, y - y0) < 1.5) return;
        if (!moved) { this.history.checkpoint(); moved = true; }
        obj.moveBy(x - lx, y - ly);
        lx = x; ly = y;
        obj.paint(el, this.scale);
      }, () => { if (moved) this.afterChange(); });
    }

    dragResize(e, page, obj, el, layer) {
      e.stopPropagation();
      this.history.checkpoint();
      this.capture(e, (ev) => {
        const [x, y] = this.pointToPage(ev, layer);
        obj.resizeTo(x - obj.x, y - obj.y);
        obj.paint(el, this.scale);
      }, () => this.afterChange());
    }

    dragBox(e, page, layer, x0, y0) {
      e.preventDefault();
      const ghost = document.createElement('div');
      ghost.className = `annot annot-${this.tool} annot-ghost`;
      layer.appendChild(ghost);
      const style = { ...(this.defaults[this.tool] || {}) };
      let box = null;
      this.capture(e, (ev) => {
        const [x, y] = this.pointToPage(ev, layer);
        box = new TK.BoxAnnotation({ type: this.tool, x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0), ...style });
        box.paint(ghost, this.scale);
      }, () => {
        ghost.remove();
        if (!box || box.w < 3 || box.h < 3) return;
        this.history.checkpoint();
        page.objects.push(box);
        this.select(page, box);
        this.afterChange();
      });
    }

    dragInk(e, page, layer, x0, y0) {
      e.preventDefault();
      const ghost = document.createElement('div');
      ghost.className = 'annot annot-ink annot-ghost';
      layer.appendChild(ghost);
      const ink = new TK.InkAnnotation({ type: 'ink', points: [[x0, y0]], ...this.defaults.ink });
      this.capture(e, (ev) => {
        const [x, y] = this.pointToPage(ev, layer);
        const [px, py] = ink.points[ink.points.length - 1];
        if (Math.hypot(x - px, y - py) < 0.8) return;
        ink.points.push([x, y]);
        ink.paint(ghost, this.scale);
      }, () => {
        ghost.remove();
        if (ink.points.length < 2) return;
        this.history.checkpoint();
        page.objects.push(ink);
        this.renderObjects(page);
        this.afterChange();
      });
    }

    editText(el, isNew = false) {
      const page = this.doc.page(el.closest('.st-page').dataset.uid);
      const obj = page.find(el.dataset.oid);
      if (!obj) return;
      if (!isNew) this.history.checkpoint();
      el.querySelectorAll('[data-handle]').forEach((h) => h.remove());
      el.contentEditable = 'plaintext-only';
      el.classList.add('annot-editing');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
      const finish = () => {
        el.removeEventListener('blur', finish);
        el.contentEditable = 'false';
        el.classList.remove('annot-editing');
        obj.text = el.innerText.replace(/\n$/, '');
        if (!obj.text.trim()) {
          page.remove(obj);
          if (this.sel && this.sel.obj === obj) this.sel = null;
        }
        this.renderObjects(page);
        this.renderProps();
        this.afterChange();
      };
      el.addEventListener('blur', finish);
      el.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') el.blur();
      });
      el.addEventListener('input', () => obj.measure(el, this.scale));
    }

    // ---------------- images & signatures ----------------
    async placeImage() {
      if (!this.doc) return;
      const info = await api.studio_pick_image();
      if (info) this.placeImageObject(info.url, info.w, info.h, info.name);
    }

    placeImageObject(url, iw, ih, name = 'image', widthFrac = 0.4) {
      const page = this.page;
      const w = page.dispW * widthFrac, h = w * (ih / iw);
      this.history.checkpoint();
      const obj = new TK.ImageAnnotation({ type: 'image', url, name, x: (page.dispW - w) / 2, y: Math.max(20, (page.dispH - h) / 2), w, h });
      page.objects.push(obj);
      this.setTool('select');
      this.select(page, obj);
      this.afterChange();
      this.pageEl(page).scrollIntoView({ block: 'nearest' });
    }

    async placeSignature() {
      if (!this.doc) return;
      const res = await TK.SignatureDialog.ask(this.app.signature);
      if (!res) return;
      if (res.remember) { this.app.signature = res.url; api.save_signature(res.url); }
      const img = new Image();
      img.onload = () => this.placeImageObject(res.url, img.naturalWidth, img.naturalHeight, 'signature', 0.25);
      img.src = res.url;
    }

    imagePage(info) {
      const land = info.w > info.h;
      const page = land ? TK.StudioPage.blank(TK.StudioPage.A4.h, TK.StudioPage.A4.w) : TK.StudioPage.blank();
      const m = 36, maxW = page.w - 2 * m, maxH = page.h - 2 * m;
      const r = Math.min(maxW / info.w, maxH / info.h);
      const w = info.w * r, h = info.h * r;
      page.objects.push(new TK.ImageAnnotation({ type: 'image', url: info.url, name: info.name, x: (page.w - w) / 2, y: (page.h - h) / 2, w, h }));
      return page;
    }

    // =================================================================
    //  page operations
    // =================================================================
    pageAction(a) {
      const d = this.doc;
      if (!d) return;
      const i = this.cur, p = d.pages[i];
      if (a === 'objdel' && this.sel) return this.deleteSelected();
      if (a === 'objdup' && this.sel) {
        this.history.checkpoint();
        const c = this.sel.obj.clone();
        c.moveBy(12, 12);
        this.sel.page.objects.push(c);
        this.select(this.sel.page, c);
        return this.afterChange();
      }
      this.history.checkpoint();
      if (a === 'rotl' || a === 'rotr') p.rotateBy(a === 'rotr' ? 1 : -1);
      else if (a === 'up' && i > 0) { [d.pages[i - 1], d.pages[i]] = [d.pages[i], d.pages[i - 1]]; this.cur = i - 1; }
      else if (a === 'down' && i < d.pages.length - 1) { [d.pages[i + 1], d.pages[i]] = [d.pages[i], d.pages[i + 1]]; this.cur = i + 1; }
      else if (a === 'dup') { d.pages.splice(i + 1, 0, p.clone(false)); this.cur = i + 1; }
      else if (a === 'blank') { d.pages.splice(i + 1, 0, TK.StudioPage.blank(p.dispW, p.dispH)); this.cur = i + 1; }
      else if (a === 'clear') { p.objects = []; this.sel = null; }
      else if (a === 'delete' && d.pages.length > 1) { d.pages.splice(i, 1); this.cur = Math.min(i, d.pages.length - 1); this.sel = null; }
      this.clearSearch();
      this.render();
      this.gotoPage(this.cur);
    }

    movePage(from, to) {
      if (from === to) return;
      this.history.checkpoint();
      const [p] = this.doc.pages.splice(from, 1);
      this.doc.pages.splice(to, 0, p);
      this.cur = to;
      this.clearSearch();
      this.render();
      this.gotoPage(to);
    }

    insertBlank() {
      if (!this.doc) return this.newBlank();
      return this.pageAction('blank');
    }

    async insertImagePage() {
      const info = await api.studio_pick_image();
      if (!info) return;
      if (!this.doc) { const d = new TK.StudioDocument({ name: info.name.replace(/\.[^.]+$/, '') + '.pdf' }); d.pages = [this.imagePage(info)]; this.setDoc(d); return; }
      this.history.checkpoint();
      this.doc.pages.splice(this.cur + 1, 0, this.imagePage(info));
      this.cur += 1;
      this.render();
      this.gotoPage(this.cur);
    }

    async mergePdf() {
      const pages = await api.studio_add_pdf();
      if (!pages || !pages.length) return;
      if (!this.doc) { this.setDoc(new TK.StudioDocument({ name: 'Merged.pdf', pages })); return; }
      this.history.checkpoint();
      this.doc.pages.push(...pages.map((p) => new TK.StudioPage(p)));
      this.render();
      this.gotoPage(this.doc.pages.length - pages.length);
      TK.Toast.show(`Added ${pages.length} page(s) at the end`);
    }

    deleteSelected() {
      if (!this.sel) return;
      this.history.checkpoint();
      const { page, obj } = this.sel;
      page.remove(obj);
      this.sel = null;
      this.renderObjects(page);
      this.renderProps();
      this.afterChange();
    }

    nudge(dx, dy) {
      if (!this.sel) return;
      if (!this._nudging) { this.history.checkpoint(); this._nudging = true; }
      clearTimeout(this._nudgeTimer);
      this._nudgeTimer = setTimeout(() => { this._nudging = false; this.afterChange(); }, 500);
      this.sel.obj.moveBy(dx, dy);
      this.renderObjects(this.sel.page);
    }

    undo() {
      if (this.history && this.history.undo()) { this.sel = null; this.clampCur(); this.render(); }
    }

    redo() {
      if (this.history && this.history.redo()) { this.sel = null; this.clampCur(); this.render(); }
    }

    clampCur() {
      this.cur = TK.clamp(this.cur, 0, this.doc.pages.length - 1);
    }

    // =================================================================
    //  navigation & zoom
    // =================================================================
    gotoPage(i) {
      if (!this.doc) return;
      this.cur = TK.clamp(i, 0, this.doc.pages.length - 1);
      const el = this.pageEl(this.doc.pages[this.cur]);
      if (el) el.scrollIntoView({ block: 'start' });
      this.markCurrentThumb();
      this.renderProps();
    }

    trackCurrentPage() {
      if (!this.doc) return;
      const top = this.el.scroll.getBoundingClientRect().top + 80;
      let best = 0;
      $$('.st-page', this.el.pages).forEach((el, i) => { if (el.getBoundingClientRect().top <= top) best = i; });
      if (best !== this.cur) { this.cur = best; this.markCurrentThumb(); if (!this.sel) this.renderProps(); }
    }

    setZoom(v, keepFit = false) {
      if (!this.doc) return;
      const before = this.el.scroll.scrollTop / Math.max(1, this.el.scroll.scrollHeight);
      if (v === 'fit') {
        const widest = Math.max(...this.doc.pages.map((p) => p.dispW));
        const avail = this.el.scroll.clientWidth - 64;
        this.zoom = TK.clamp(avail / (widest * PT_TO_PX), 0.25, 3);
        this.fitWidth = true;
      } else {
        this.zoom = TK.clamp(parseFloat(v), 0.25, 4);
        if (!keepFit) this.fitWidth = false;
      }
      this.el.zoom.value = this.fitWidth ? 'fit' : String(this.zoom);
      $('#st-zoom-label').textContent = `${Math.round(this.zoom * 100)}%`;
      this.renderPages();
      this.el.scroll.scrollTop = before * this.el.scroll.scrollHeight;
    }

    stepZoom(d) {
      const i = ZOOMS.findIndex((z) => z >= this.zoom - 0.01);
      const next = ZOOMS[TK.clamp((i < 0 ? ZOOMS.length - 1 : i) + d, 0, ZOOMS.length - 1)];
      this.setZoom(next);
    }

    // =================================================================
    //  search
    // =================================================================
    async runSearch() {
      const q = this.el.search.value.trim();
      if (!this.doc || !q) return this.clearSearch();
      if (this.hits.length && this._lastQuery === q) return this.gotoHit(this.hitIdx + 1);
      this._lastQuery = q;
      const res = await api.studio_search(q, this.doc.pages.map((p) => ({ src: p.src, index: p.index, rotate: p.rotate, w: p.w, h: p.h })));
      this.hits = [];
      (res || []).forEach((r) => r.rects.forEach((rect) => this.hits.push({ page: r.page, rect })));
      this.hitIdx = this.hits.length ? 0 : -1;
      this.renderHits();
      if (this.hits.length) this.gotoHit(0);
      else this.el.hitCount.textContent = 'No matches';
    }

    clearSearch() {
      this.hits = [];
      this.hitIdx = -1;
      this._lastQuery = null;
      if (this.el.hitCount) this.el.hitCount.textContent = '';
      $$('.st-hits', this.el.pages).forEach((h) => { h.innerHTML = ''; });
    }

    renderHits() {
      const s = this.scale;
      $$('.st-hits', this.el.pages).forEach((h) => { h.innerHTML = ''; });
      this.hits.forEach((hit, k) => {
        const page = this.doc.pages[hit.page];
        const layer = page && this.pageEl(page)?.querySelector('.st-hits');
        if (!layer) return;
        const [x, y, w, h] = hit.rect;
        layer.insertAdjacentHTML('beforeend', `<div class="st-hit${k === this.hitIdx ? ' st-hit-current' : ''}" style="left:${(x - 1) * s}px;top:${(y - 1) * s}px;width:${(w + 2) * s}px;height:${(h + 2) * s}px"></div>`);
      });
    }

    gotoHit(k) {
      if (!this.hits.length) return;
      this.hitIdx = (k + this.hits.length) % this.hits.length;
      this.renderHits();
      this.el.hitCount.textContent = `${this.hitIdx + 1} / ${this.hits.length}`;
      const el = $$('.st-hit-current', this.el.pages)[0];
      if (el) el.scrollIntoView({ block: 'center' });
    }

    // =================================================================
    //  save / send
    // =================================================================
    defaultSaveName() {
      const base = this.doc.name.replace(/\.pdf$/i, '');
      return this.doc.sourcePath ? `${base}_edited.pdf` : `${base}.pdf`;
    }

    async save(asNew) {
      if (!this.doc) return;
      const path = !asNew && this.doc.savePath ? this.doc.savePath : null;
      const res = await api.studio_save(this.doc.toJSON(), path, this.defaultSaveName());
      if (!res) return;
      if (res.error) return TK.ConfirmDialog.alert('Save failed', res.error, 'danger', 'x-octagon');
      this.doc.savePath = res;
      this.doc.dirty = false;
      this.doc.name = res.split(/[\\/]/).pop();
      this.renderTitle();
      TK.Toast.show(`Saved ${this.doc.name}`);
    }

    async sendToQueue() {
      if (!this.doc) return;
      const res = await api.studio_send_to_queue(this.doc.toJSON(), this.doc.name);
      if (!res || res.error) return TK.ConfirmDialog.alert('Could not send', res ? res.error : 'Unknown error', 'danger', 'x-octagon');
      this.app.queue.table.set(res.rows);
      this.app.navigate('queue');
      TK.Toast.show('Edited PDF added to the print queue');
    }

    /** Convert the pages (as arranged, with annotations) into an editable Word document. */
    async toWord() {
      if (!this.doc) return;
      TK.Toast.show('Converting to Word — reading text, tables and pictures…', 'ok', 2500);
      const res = await api.studio_to_word(this.doc.toJSON(), this.doc.name);
      if (!res || res.error) return TK.ConfirmDialog.alert('Convert to Word failed', res ? res.error : 'Unknown error', 'danger', 'file-x');
      return this.app.docs.openConverted(res);
    }

    // =================================================================
    onKey(e) {
      if (!this.doc) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); this.openDialog(); }
        return;
      }
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); this.redo(); }
      else if (ctrl && k === 's') { e.preventDefault(); this.save(e.shiftKey); }
      else if (ctrl && k === 'o') { e.preventDefault(); this.openDialog(); }
      else if (ctrl && k === 'f') { e.preventDefault(); this.el.search.focus(); this.el.search.select(); }
      else if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); this.stepZoom(1); }
      else if (ctrl && k === '-') { e.preventDefault(); this.stepZoom(-1); }
      else if ((k === 'delete' || k === 'backspace') && this.sel) { e.preventDefault(); this.deleteSelected(); }
      else if (k === 'escape') { this.select(null, null); this.setTool('select'); }
      else if (this.sel && k.startsWith('arrow')) {
        e.preventDefault();
        const st = e.shiftKey ? 10 : 1;
        this.nudge(k === 'arrowleft' ? -st : k === 'arrowright' ? st : 0, k === 'arrowup' ? -st : k === 'arrowdown' ? st : 0);
      } else if (!ctrl && !e.altKey) {
        const tool = Object.entries(TOOLS).find(([, t]) => t.key.toLowerCase() === k);
        if (tool) this.setTool(tool[0]);
        else if (k === 'i') this.placeImage();
        else if (k === 's') this.placeSignature();
        else if (k === 'pagedown') this.gotoPage(this.cur + 1);
        else if (k === 'pageup') this.gotoPage(this.cur - 1);
      }
    }
  }

  TK.PdfStudioView = PdfStudioView;
})();
