/* Dialog class hierarchy.
 *
 *   Dialog (base: backdrop, shell, open/close, Esc handling)
 *    ├─ ConfirmDialog      → ConfirmDialog.ask({...}) / ConfirmDialog.alert(...)
 *    ├─ FileSettingsDialog per-file print settings
 *    ├─ RulesDialog        rule list manager
 *    ├─ RuleEditor         one rule
 *    ├─ PauseDialog        "load Legal paper" during a print run
 *    └─ SignatureDialog    draw / reuse a signature (PDF Studio)
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { esc } = TK;

  // =====================================================================
  class Dialog {
    static stack = [];

    static top() {
      return Dialog.stack[Dialog.stack.length - 1];
    }

    constructor() {
      this.el = null;
      this._closed = false;
    }

    /** Subclasses return the dialog's inner HTML. */
    render() {
      return '';
    }

    /** Subclasses wire their buttons here. */
    bind() {}

    /** Called once when the dialog closes (any way). */
    onClose() {}

    open() {
      const wrap = document.createElement('div');
      wrap.className = 'backdrop';
      wrap.innerHTML = this.render();
      TK.$('#modal-root').appendChild(wrap);
      this.el = wrap;
      Dialog.stack.push(this);
      TK.icons();
      wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => this.close()));
      this.bind();
      const first = wrap.querySelector('[autofocus], input:not([disabled]), select, .btn-primary');
      if (first) setTimeout(() => first.focus(), 30);
      return this;
    }

    close() {
      if (this._closed) return;
      this._closed = true;
      this.el.remove();
      Dialog.stack = Dialog.stack.filter((d) => d !== this);
      this.onClose();
    }

    $(sel) {
      return this.el.querySelector(sel);
    }

    static shell({ title, sub = '', chip = '', body = '', foot = '', width = 'w-[460px]' }) {
      return `<div role="dialog" class="dialog ${width}">
        <header class="dialog-head">
          <div class="min-w-0">
            <h1 class="dialog-title">${title}</h1>
            ${sub ? `<p class="text-body-sm text-light-on-surface-variant mt-0.5">${sub}</p>` : ''}
            ${chip}
          </div>
          <button type="button" data-close class="p-1 rounded hover:bg-parchment text-granite" aria-label="Close"><i data-lucide="x" class="w-4 h-4"></i></button>
        </header>
        <div class="overflow-y-auto">${body}</div>
        <footer class="dialog-foot">${foot}</footer>
      </div>`;
    }
  }

  // =====================================================================
  class ConfirmDialog extends Dialog {
    constructor({ title, message, ok = 'OK', cancel = 'Cancel', tone = 'normal', icon = 'help-circle' }, resolve) {
      super();
      Object.assign(this, { title, message, ok, cancel, tone, icon, resolve });
      this.answered = false;
    }

    static ask(opts) {
      return new Promise((resolve) => new ConfirmDialog(opts, resolve).open());
    }

    static alert(title, message, tone = 'warn', icon = 'alert-triangle') {
      return ConfirmDialog.ask({ title, message, ok: 'OK', cancel: '', tone, icon });
    }

    render() {
      const box = this.tone === 'danger' ? 'bg-[#F3DED8] border-terracotta text-terracotta'
        : this.tone === 'warn' ? 'bg-ochre-tint border-ochre text-ochre-ink' : 'bg-limestone border-granite text-bronze';
      const okCls = this.tone === 'danger' ? 'btn-primary !bg-terracotta !border-terracotta' : 'btn-primary';
      return `<div role="alertdialog" class="dialog w-[460px]">
        <div class="p-gutter-xl flex items-start gap-gutter-lg">
          <div class="w-12 h-12 rounded border ${box} flex items-center justify-center shrink-0"><i data-lucide="${this.icon}" class="w-6 h-6"></i></div>
          <div class="min-w-0"><h1 class="dialog-title mb-gutter-xs">${esc(this.title)}</h1>
            <p class="text-body-md text-ink leading-relaxed whitespace-pre-line">${esc(this.message)}</p></div>
        </div>
        <footer class="dialog-foot justify-end">
          ${this.cancel ? `<button type="button" class="btn-secondary" data-no>${esc(this.cancel)}</button>` : ''}
          <button type="button" class="${okCls}" data-yes autofocus>${esc(this.ok)}</button>
        </footer></div>`;
    }

    bind() {
      this.$('[data-yes]').onclick = () => this.finish(true);
      const no = this.$('[data-no]');
      if (no) no.onclick = () => this.finish(false);
    }

    finish(v) {
      this.answered = true;
      this.close();
      this.resolve(v);
    }

    onClose() {
      if (!this.answered) this.resolve(false);
    }
  }

  // =====================================================================
  /** Renders / reads the per-file setting rows used by FileSettingsDialog and RuleEditor. */
  class OverrideFields {
    static LABELS = {
      pages: 'Pages', copies: 'Copies', paper: 'Paper size', orientation: 'Orientation', sides: 'Sides',
      color: 'Color', scaling: 'Scaling', custom_pct: 'Custom %', per_sheet: 'Pages per sheet',
    };
    static TEXT = ['pages', 'copies', 'custom_pct'];

    constructor(keys, choices, values, blank) {
      Object.assign(this, { keys, choices, values: values || {}, blank });
    }

    html() {
      return this.keys.map((k) => {
        const v = this.values[k];
        const set = v !== undefined && v !== null && v !== '';
        const cls = `field ${set ? 'field-set' : ''} w-full`;
        let input;
        if (OverrideFields.TEXT.includes(k)) {
          input = `<input type="text" data-f="${k}" value="${set ? esc(v) : ''}" placeholder="${this.blank}" class="${cls} font-mono placeholder:text-light-on-surface-variant">`;
        } else {
          const opts = [`<option value="">${this.blank}</option>`].concat((this.choices[k] || []).map((o) =>
            `<option value="${esc(o)}"${String(o) === String(v) ? ' selected' : ''}>${esc(o)}</option>`));
          input = `<select data-f="${k}" class="${cls} ${set ? '' : 'text-light-on-surface-variant'}">${opts.join('')}</select>`;
        }
        return `<div class="form-row"><label class="text-ink font-medium">${OverrideFields.LABELS[k]}</label>${input}</div>`;
      }).join('');
    }

    static wire(root) {
      root.querySelectorAll('[data-f]').forEach((el) => {
        const upd = () => {
          const set = el.value.trim() !== '';
          el.classList.toggle('field-set', set);
          el.classList.toggle('text-light-on-surface-variant', !set && el.tagName === 'SELECT');
        };
        el.addEventListener('input', upd);
        el.addEventListener('change', upd);
      });
    }

    static read(root) {
      const out = {};
      for (const el of root.querySelectorAll('[data-f]')) {
        const k = el.dataset.f, v = el.value.trim();
        if (!v) continue;
        if (k === 'copies' || k === 'custom_pct') {
          const n = parseInt(v, 10);
          if (Number.isNaN(n) || n < 1) throw new Error(`${OverrideFields.LABELS[k]} must be a number of 1 or more`);
          out[k] = n;
        } else if (k === 'pages') {
          if (!/^\s*(all|\d+\s*(-\s*\d*)?(\s*,\s*\d+\s*(-\s*\d*)?)*)\s*$/i.test(v)) throw new Error('Pages: use All or something like 1-3, 5, 8-');
          out[k] = v;
        } else out[k] = v;
      }
      return out;
    }
  }

  // =====================================================================
  class FileSettingsDialog extends Dialog {
    constructor(app, ids, info, onSaved) {
      super();
      Object.assign(this, { app, ids, info, onSaved });
    }

    render() {
      const one = this.info.count === 1;
      const title = one ? `<span class="normal-case font-body text-body-md font-semibold tracking-normal break-all">${esc(this.info.name)}</span>`
        : `${this.info.count} FILES SELECTED`;
      const chip = one ? `<div class="mt-gutter-sm inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-sm bg-parchment border border-light-outline-variant font-mono text-mono-xs text-ink">
          <i data-lucide="file-check" class="w-3.5 h-3.5 text-bronze"></i><span>Detected: ${esc(this.info.info)}</span></div>` : '';
      const fields = new OverrideFields(this.app.perFileKeys, this.app.choices, this.info.manual, '(Default)');
      return Dialog.shell({
        title, chip, sub: '(Default) = use the main settings panel / rules',
        body: `<form class="p-gutter-lg space-y-2.5 text-body-md" onsubmit="return false">${fields.html()}</form>`,
        foot: `<button type="button" class="text-body-sm text-terracotta hover:underline font-medium" data-clear>Clear all overrides</button>
               <div class="flex items-center gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button>
               <button type="button" class="btn-primary" data-apply>Apply to ${this.info.count} file(s)</button></div>`,
      });
    }

    bind() {
      OverrideFields.wire(this.el);
      this.$('[data-apply]').onclick = async () => {
        let values;
        try { values = OverrideFields.read(this.el); } catch (e) { return ConfirmDialog.alert('Check the values', e.message); }
        this.onSaved(await TK.api.edit_files(this.ids, values));
        this.close();
      };
      this.$('[data-clear]').onclick = async () => {
        this.onSaved(await TK.api.reset_files(this.ids));
        this.close();
      };
    }
  }

  // =====================================================================
  class RulesDialog extends Dialog {
    constructor(app, rules, onSaved) {
      super();
      this.app = app;
      this.rules = JSON.parse(JSON.stringify(rules || []));
      this.cur = null;
      this.onSaved = onSaved;
    }

    static describe(settings) {
      return Object.entries(settings || {}).map(([k, v]) => `${k.replace('_', ' ')} = ${v}`).join(', ') || '(nothing)';
    }

    render() {
      const sq = 'inline-flex items-center justify-center w-8 h-8 rounded border border-granite bg-parchment hover:bg-limestone';
      return Dialog.shell({
        width: 'w-[860px]', title: 'RULES — AUTOMATIC SETTINGS BY FILE NAME',
        sub: 'Rules run when files are added. If several match, the lower rule wins. Manual settings always win.',
        body: `<div class="p-gutter-lg"><div class="bg-parchment border border-granite rounded overflow-hidden min-h-[220px] max-h-[52vh] overflow-y-auto">
          <table class="w-full text-left border-collapse">
            <thead><tr class="bg-limestone border-b border-granite text-light-on-surface-variant">
              <th class="px-gutter-md py-gutter-xs font-label text-label-sm w-16">On</th>
              <th class="px-gutter-md py-gutter-xs font-label text-label-sm w-44">Name</th>
              <th class="px-gutter-md py-gutter-xs font-label text-label-sm w-48">Matches</th>
              <th class="px-gutter-md py-gutter-xs font-label text-label-sm">Applies</th></tr></thead>
            <tbody data-rules class="divide-y divide-light-outline-variant text-body-md"></tbody></table>
          <p data-norules class="text-center text-body-sm text-light-on-surface-variant py-gutter-xl">No rules yet — click <b>Add</b> or <b>Examples</b>.</p>
          </div></div>`,
        foot: `<div class="flex items-center gap-gutter-xs">
            <button type="button" class="btn-secondary" data-r="add">Add</button>
            <button type="button" class="btn-secondary" data-r="edit">Edit</button>
            <button type="button" class="btn-secondary !text-terracotta" data-r="del">Delete</button>
            <span class="divider-v"></span>
            <button type="button" class="${sq}" data-r="up" title="Move up"><i data-lucide="arrow-up" class="w-4 h-4"></i></button>
            <button type="button" class="${sq}" data-r="down" title="Move down"><i data-lucide="arrow-down" class="w-4 h-4"></i></button>
            <span class="divider-v"></span>
            <button type="button" class="btn-secondary !border-light-outline-variant" data-r="examples">Examples</button></div>
          <div class="flex items-center gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn-primary" data-r="save">Save &amp; Apply</button></div>`,
      });
    }

    draw() {
      const tb = this.$('[data-rules]');
      tb.innerHTML = this.rules.map((r, i) => `<tr data-i="${i}" class="${i === this.cur ? 'bg-ochre-tint' : 'bg-parchment hover:bg-limestone'} cursor-default">
        <td class="px-gutter-md py-gutter-sm"><button type="button" role="switch" aria-checked="${r.enabled !== false}" class="switch" data-toggle="${i}"><span></span></button></td>
        <td class="px-gutter-md py-gutter-sm font-medium text-ink">${esc(r.name)}</td>
        <td class="px-gutter-md py-gutter-sm font-mono text-mono-sm text-ink">${esc(r.pattern)}</td>
        <td class="px-gutter-md py-gutter-sm font-mono text-mono-sm ${i === this.cur ? 'text-ink' : 'text-light-on-surface-variant'}">${esc(RulesDialog.describe(r.settings))}</td></tr>`).join('');
      this.$('[data-norules]').hidden = this.rules.length > 0;
    }

    bind() {
      this.draw();
      const tb = this.$('[data-rules]');
      tb.addEventListener('click', (e) => {
        const t = e.target.closest('[data-toggle]');
        if (t) { const i = +t.dataset.toggle; this.rules[i].enabled = this.rules[i].enabled === false; this.draw(); return; }
        const tr = e.target.closest('tr[data-i]');
        if (tr) { this.cur = +tr.dataset.i; this.draw(); }
      });
      tb.addEventListener('dblclick', (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) { this.cur = +tr.dataset.i; this.act('edit'); } });
      this.el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => this.act(b.dataset.r); });
    }

    act(a) {
      const { rules } = this;
      if (a === 'add') new RuleEditor(this.app, {}, (r) => { rules.push(r); this.cur = rules.length - 1; this.draw(); }).open();
      if (a === 'edit' && this.cur != null) new RuleEditor(this.app, rules[this.cur], (r) => { rules[this.cur] = r; this.draw(); }).open();
      if (a === 'del' && this.cur != null) { rules.splice(this.cur, 1); this.cur = null; this.draw(); }
      if ((a === 'up' || a === 'down') && this.cur != null) {
        const j = this.cur + (a === 'up' ? -1 : 1);
        if (j >= 0 && j < rules.length) { [rules[this.cur], rules[j]] = [rules[j], rules[this.cur]]; this.cur = j; this.draw(); }
      }
      if (a === 'examples') TK.api.example_rules().then((ex) => { this.rules = rules.concat(ex); this.draw(); });
      if (a === 'save') TK.api.save_rules(this.rules).then((rows) => { this.onSaved(rows); this.close(); });
    }
  }

  // =====================================================================
  class RuleEditor extends Dialog {
    constructor(app, rule, onOk) {
      super();
      Object.assign(this, { app, rule, onOk });
    }

    render() {
      const r = this.rule;
      const fields = new OverrideFields(this.app.perFileKeys, this.app.choices, r.settings || {}, '(Not set)');
      return Dialog.shell({
        title: 'RULE',
        body: `<form class="p-gutter-lg space-y-3 text-body-md" onsubmit="return false">
          <div class="form-row"><label class="text-ink font-medium">Rule name</label>
            <input type="text" data-rn value="${esc(r.name || '')}" class="field w-full"></div>
          <div class="grid grid-cols-[140px_1fr] items-start gap-gutter-md"><label class="text-ink font-medium pt-1.5">File name matches</label>
            <div><input type="text" data-rp value="${esc(r.pattern || '')}" class="field w-full font-mono">
            <p class="text-body-sm text-light-on-surface-variant mt-1">Text = name contains · .xlsx = extension · *Legal*.pdf = wildcard</p></div></div>
          <div class="form-row"><label class="text-ink font-medium">Enabled</label>
            <div><button type="button" role="switch" aria-checked="${r.enabled !== false}" class="switch" data-re><span></span></button></div></div>
          <div class="pt-gutter-sm border-t border-light-outline-variant">
            <h2 class="section-title text-light-on-surface-variant mb-gutter-sm">SETTINGS THIS RULE APPLIES</h2>
            <div class="space-y-2">${fields.html()}</div></div>
        </form>`,
        foot: `<span></span><div class="flex items-center gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button>
          <button type="button" class="btn-primary" data-ok>OK</button></div>`,
      });
    }

    bind() {
      OverrideFields.wire(this.el);
      const sw = this.$('[data-re]');
      sw.onclick = () => sw.setAttribute('aria-checked', sw.getAttribute('aria-checked') !== 'true');
      this.$('[data-ok]').onclick = () => {
        const pattern = this.$('[data-rp]').value.trim();
        if (!pattern) return ConfirmDialog.alert('Missing pattern', 'Enter what the file name should match.');
        let settings;
        try { settings = OverrideFields.read(this.el); } catch (e) { return ConfirmDialog.alert('Check the values', e.message); }
        if (!Object.keys(settings).length) return ConfirmDialog.alert('No settings', 'Choose at least one setting for this rule.');
        this.onOk({ name: this.$('[data-rn]').value.trim() || pattern, pattern, enabled: sw.getAttribute('aria-checked') === 'true', settings });
        this.close();
      };
    }
  }

  // =====================================================================
  class PauseDialog extends Dialog {
    constructor(event) {
      super();
      this.e = event;
      this.answered = false;
    }

    render() {
      return `<div role="alertdialog" class="dialog w-[440px]">
        <div class="p-gutter-xl flex items-start gap-gutter-lg">
          <div class="w-12 h-12 rounded bg-ochre-tint border border-ochre flex items-center justify-center shrink-0">
            <svg viewBox="0 0 24 24" class="w-7 h-7 text-ochre-ink" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 14H4a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2h-2"></path>
              <path d="M7 14V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v10"></path><path d="M9.5 7h5"></path><path d="M9.5 10h5"></path></svg>
          </div>
          <div><h1 class="dialog-title mb-gutter-xs">${esc(this.e.title)}</h1>
            <p class="text-body-md text-ink leading-relaxed">${esc(this.e.message)}</p></div>
        </div>
        <footer class="dialog-foot justify-end">
          <button type="button" class="btn-secondary" data-no>Cancel</button>
          <button type="button" class="btn-primary" data-yes autofocus>OK, continue</button></footer></div>`;
    }

    bind() {
      this.$('[data-yes]').onclick = () => this.answer(true);
      this.$('[data-no]').onclick = () => this.answer(false);
    }

    answer(ok) {
      this.answered = true;
      TK.api.answer(this.e.token, ok);
      this.close();
    }

    onClose() {
      if (!this.answered) TK.api.answer(this.e.token, false);
    }
  }

  // =====================================================================
  class SignatureDialog extends Dialog {
    constructor(saved, resolve) {
      super();
      this.saved = saved;
      this.resolve = resolve;
      this.result = null;
      this.strokes = [];
    }

    static ask(saved) {
      return new Promise((resolve) => new SignatureDialog(saved, resolve).open());
    }

    render() {
      return Dialog.shell({
        width: 'w-[560px]', title: 'SIGNATURE', sub: 'Draw your signature with the mouse or a pen. It is placed as an image you can move and resize.',
        body: `<div class="p-gutter-lg space-y-3">
          ${this.saved ? `<div class="flex items-center gap-3 p-2 rounded border border-light-outline-variant bg-limestone">
              <img src="${this.saved}" alt="" class="h-12 bg-white border border-light-outline-variant rounded-sm px-2">
              <button type="button" class="btn-secondary" data-use>Use saved signature</button></div>` : ''}
          <canvas data-pad width="1000" height="320" class="w-full h-40 bg-white border border-granite rounded cursor-crosshair touch-none"></canvas>
          <div class="flex items-center justify-between text-body-sm">
            <label class="flex items-center gap-2"><input type="checkbox" data-remember class="check" checked> Remember this signature</label>
            <button type="button" class="text-terracotta hover:underline" data-clear>Clear</button></div></div>`,
        foot: `<span></span><div class="flex items-center gap-gutter-sm"><button type="button" class="btn-secondary" data-close>Cancel</button>
          <button type="button" class="btn-primary" data-ok>Place signature</button></div>`,
      });
    }

    bind() {
      const cv = this.$('[data-pad]');
      const ctx = cv.getContext('2d');
      ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1F1C1A';
      let drawing = false;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
      cv.addEventListener('pointerdown', (e) => { drawing = true; cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); this.strokes.push(1); });
      cv.addEventListener('pointermove', (e) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
      cv.addEventListener('pointerup', () => { drawing = false; });
      this.$('[data-clear]').onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); this.strokes = []; };
      const use = this.$('[data-use]');
      if (use) use.onclick = () => { this.result = { url: this.saved, remember: false }; this.close(); };
      this.$('[data-ok]').onclick = () => {
        if (!this.strokes.length) return ConfirmDialog.alert('Empty signature', 'Draw your signature first.');
        this.result = { url: SignatureDialog.trim(cv), remember: this.$('[data-remember]').checked };
        this.close();
      };
    }

    /** Crop the canvas to the drawn area so the placed image has no big empty margins. */
    static trim(cv) {
      const ctx = cv.getContext('2d');
      const { data, width, height } = ctx.getImageData(0, 0, cv.width, cv.height);
      let x0 = width, y0 = height, x1 = 0, y1 = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      const pad = 10;
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width, x1 + pad); y1 = Math.min(height, y1 + pad);
      const out = document.createElement('canvas');
      out.width = x1 - x0; out.height = y1 - y0;
      out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    }

    onClose() {
      this.resolve(this.result);
    }
  }

  Object.assign(TK, { Dialog, ConfirmDialog, OverrideFields, FileSettingsDialog, RulesDialog, RuleEditor, PauseDialog, SignatureDialog });
})();
