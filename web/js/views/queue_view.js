/* Print Queue screen.
 *   FileTable      rows, selection (click / Ctrl / Shift / Ctrl+A)
 *   SettingsPanel  right-hand defaults panel
 *   QueueView      toolbar actions, print flow, log — owns the two above
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, $$, esc, api } = TK;

  // =====================================================================
  class FileTable {
    constructor(view) {
      this.view = view;
      this.rows = [];
      this.sel = new Set();
      this.anchor = null;
      this.tbody = $('#rows');
      this.tbody.addEventListener('click', (e) => this.onClick(e));
      this.tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-id]');
        if (tr) { this.sel = new Set([+tr.dataset.id]); this.render(); view.editSelected(); }
      });
      $('#table-wrap').addEventListener('click', (e) => {
        if (!e.target.closest('tr[data-id]') && !e.target.closest('thead') && !e.target.closest('button')) { this.sel.clear(); this.render(); }
      });
    }

    set(rows) {
      this.rows = rows || [];
      const ids = new Set(this.rows.map((r) => r.id));
      this.sel = new Set([...this.sel].filter((i) => ids.has(i)));
      this.render();
    }

    selectedIds() {
      return this.rows.filter((r) => this.sel.has(r.id)).map((r) => r.id);
    }

    selectedRows() {
      return this.rows.filter((r) => this.sel.has(r.id));
    }

    selectAll() {
      this.sel = new Set(this.rows.map((r) => r.id));
      this.render();
    }

    static byCell(r) {
      if (r.kind === 'error') return `<span class="pill-error" title="${esc(r.error)}">Error</span>`;
      if (r.by === 'Default') return '<span class="text-light-on-surface-variant">Default</span>';
      if (r.by.startsWith('Manual')) return '<span class="pill-manual">Manual</span>';
      return `<span class="pill-rule">${esc(r.by)}</span>`;
    }

    render() {
      this.tbody.innerHTML = this.rows.map((r) => {
        const sel = this.sel.has(r.id) ? ' is-selected' : '';
        const sub = r.kind === 'manual' ? 'text-ochre-ink' : r.kind === 'rule' ? 'text-rule-ink' : 'text-light-on-surface-variant';
        const strong = r.paper.startsWith('Auto') ? '' : ' font-medium';
        return `<tr data-id="${r.id}" class="row-${r.kind}${sel}" title="${esc(r.info)}">
          <td class="num ${sub}">${r.n}</td>
          <td class="text-ink ${r.kind === 'manual' || sel ? 'font-medium' : ''} max-w-[340px] truncate">${esc(r.name)}</td>
          <td class="num ${sub}">${esc(r.type)}</td>
          <td class="num">${esc(r.pages)}</td>
          <td class="num${strong}">${esc(r.paper)}</td>
          <td>${esc(r.orient)}</td><td>${esc(r.scaling)}</td>
          <td class="num">${esc(r.copies)}</td><td>${esc(r.color)}</td>
          <td class="num">${esc(r.sheet)}</td><td>${FileTable.byCell(r)}</td></tr>`;
      }).join('');
      $('#empty').hidden = this.rows.length > 0;
      this.view.updateSelectionUi();
    }

    onClick(ev) {
      const tr = ev.target.closest('tr[data-id]');
      if (!tr) return;
      const id = +tr.dataset.id;
      const order = this.rows.map((r) => r.id);
      if (ev.shiftKey && this.anchor != null) {
        const a = order.indexOf(this.anchor), b = order.indexOf(id);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        if (!ev.ctrlKey) this.sel.clear();
        order.slice(lo, hi + 1).forEach((i) => this.sel.add(i));
      } else if (ev.ctrlKey || ev.metaKey) {
        if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id);
        this.anchor = id;
      } else {
        this.sel = new Set([id]);
        this.anchor = id;
      }
      this.render();
    }
  }

  // =====================================================================
  class SettingsPanel {
    constructor(view) {
      this.view = view;
      this.settings = {};
      $$('#panel [data-key]').forEach((el) => {
        el.addEventListener('change', () => this.onChange(el));
        if (el.tagName === 'INPUT' && el.type === 'text') el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); });
      });
    }

    static fillSelect(sel, values, current) {
      sel.innerHTML = values.map((v) => `<option value="${esc(v)}"${String(v) === String(current) ? ' selected' : ''}>${esc(v)}</option>`).join('');
    }

    apply(st, choices) {
      this.settings = st;
      $$('#panel [data-key]').forEach((el) => {
        const k = el.dataset.key;
        if (k === 'printer') return;
        if (el.type === 'checkbox') el.checked = !!st[k];
        else if (el.tagName === 'SELECT') SettingsPanel.fillSelect(el, choices[k] || [], st[k]);
        else el.value = st[k] ?? '';
      });
      $('#custom_pct').disabled = st.scaling !== 'Custom %';
    }

    setPrinters(list, current, custom) {
      $('#printer').innerHTML = (list.length ? list : ['(no printers found)']).map((p) => `<option${p === current ? ' selected' : ''}>${esc(p)}</option>`).join('');
      this.settings.printer = current;
      this.setDevmodeLabel(custom);
    }

    setDevmodeLabel(custom) {
      $('#devmode-label').textContent = custom ? 'Custom properties set ✔' : 'Using printer defaults';
    }

    async onChange(el) {
      const k = el.dataset.key;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (k === 'copies' || k === 'custom_pct' || k === 'margin_mm') {
        v = parseInt(v, 10);
        const min = k === 'margin_mm' ? 0 : 1;
        if (Number.isNaN(v) || v < min) v = k === 'custom_pct' ? 100 : min;
        el.value = v;
      }
      this.settings[k] = v;
      if (k === 'scaling') $('#custom_pct').disabled = v !== 'Custom %';
      this.view.table.set(await api.set_setting(k, v));
      if (k === 'printer') {
        this.view.app.setChip(await api.printer_status(v));
        this.setDevmodeLabel(false);
      }
    }

    stepCopies(d) {
      const el = $('#copies');
      el.value = Math.max(1, (parseInt(el.value, 10) || 1) + d);
      this.onChange(el);
    }
  }

  // =====================================================================
  class QueueView {
    constructor(app) {
      this.app = app;
      this.printing = false;
      this.table = new FileTable(this);
      this.panel = new SettingsPanel(this);
      this.log = new TK.ActivityLog($('#log'));
      this.actions = {
        'add-files': async () => this.table.set(await api.add_files()),
        'add-folder': async () => this.table.set(await api.add_folder()),
        remove: async () => { this.table.set(await api.remove(this.table.selectedIds())); this.table.sel.clear(); this.updateSelectionUi(); },
        clear: () => this.clearAll(),
        up: async () => this.table.set(await api.move(this.table.selectedIds(), -1)),
        down: async () => this.table.set(await api.move(this.table.selectedIds(), 1)),
        sort: async () => this.table.set(await api.sort_files()),
        edit: () => this.editSelected(),
        'reset-sel': async () => this.table.set(await api.reset_files(this.table.selectedIds())),
        rules: async () => new TK.RulesDialog(this.app, await api.get_rules(), (rows) => this.table.set(rows)).open(),
        'open-studio': () => this.openInStudio(),
        check: async () => this.app.setChip(await api.check_printer()),
        queue: () => api.open_queue(),
        'copy-log': async () => { await api.copy_text(this.log.text()); TK.Toast.show('Log copied to clipboard'); },
        'save-log': () => api.save_log(this.log.text()),
        'log-folder': () => api.open_log_folder(),
        'clear-log': () => this.log.clear(),
        'log-size': () => this.log.toggleSize(),
        'refresh-printers': async () => {
          const r = await api.refresh_printers();
          this.panel.setPrinters(r.printers, r.printer, r.devmodeCustom);
          this.app.setChip(await api.printer_status());
        },
        properties: async () => this.panel.setDevmodeLabel(await api.printer_properties()),
        'copies-dec': () => this.panel.stepCopies(-1),
        'copies-inc': () => this.panel.stepCopies(1),
        'save-defaults': async () => { if (await api.save_defaults()) TK.Toast.show('Settings saved as default'); },
        'reset-defaults': async () => {
          const r = await api.reset_defaults();
          this.panel.apply(r.settings, this.app.choices);
          this.table.set(r.rows);
          this.panel.setDevmodeLabel(false);
        },
        shortcut: () => this.app.createShortcut(),
        preview: () => this.openPreview(),
        stop: () => api.stop(),
        print: () => this.print(),
      };
    }

    /** Data-act handler lookup used by App. */
    handles(act) {
      return act in this.actions;
    }

    run(act) {
      return this.actions[act]();
    }

    load(init) {
      this.panel.apply(init.settings, init.choices);
      this.panel.setPrinters(init.printers, init.settings.printer, init.devmodeCustom);
      this.table.set(init.rows);
    }

    updateSelectionUi() {
      const rows = this.table.rows, s = this.table.sel.size, n = rows.length;
      const man = rows.filter((r) => r.kind === 'manual').length;
      const rul = rows.filter((r) => r.kind === 'rule').length;
      this.app.setStatus(n ? `${n} file${n === 1 ? '' : 's'} · ${man} with own settings · ${rul} set by rules${s ? ` · ${s} selected` : ''}` : 'No files');
      $$('#view-queue [data-needs-sel]').forEach((b) => { b.disabled = s === 0; });
      const one = s === 1 ? this.table.selectedRows()[0] : null;
      const studioBtn = $('[data-act="open-studio"]');
      if (studioBtn) studioBtn.disabled = !one;
      $('#print-label').textContent = s ? `Print ${s} selected` : 'Print';
    }

    async clearAll() {
      if (this.table.rows.length && !(await TK.ConfirmDialog.ask({ title: 'Clear list', message: `Remove all ${this.table.rows.length} file(s) from the list?`, ok: 'Clear', icon: 'trash-2' }))) return;
      this.table.sel.clear();
      this.table.set(await api.clear());
    }

    async editSelected() {
      const ids = this.table.selectedIds();
      if (!ids.length) return TK.ConfirmDialog.alert('Nothing selected', 'Select one or more files first (Ctrl / Shift + click).', 'normal', 'mouse-pointer-click');
      const info = await api.get_files(ids);
      if (info) new TK.FileSettingsDialog(this.app, ids, info, (rows) => this.table.set(rows)).open();
    }

    /** Word-type files open in Documents, everything else in PDF Studio. */
    async openInStudio() {
      const row = this.table.selectedRows()[0];
      if (!row) return;
      const editor = await api.item_editor(row.id);
      if (editor === 'docs') this.app.docs.openQueueItem(row);
      else this.app.studio.openQueueItem(row);
    }

    openPreview() {
      if (!this.table.rows.length) return TK.ConfirmDialog.alert('Nothing to preview', 'Add some files first.', 'normal', 'eye');
      const sel = this.table.selectedIds();
      const start = sel.length ? this.table.rows.findIndex((r) => r.id === sel[0]) : 0;
      new TK.PreviewWindow(this, start).open();
    }

    // ---------------- printing ----------------
    setProgress(value, max, label) {
      $('#bar').style.width = `${max ? Math.round((value / max) * 100) : 0}%`;
      if (label) $('#bar-label').textContent = label;
    }

    onPrinting(e) {
      this.printing = e.active;
      $('#print-btn').disabled = e.active;
      $('#stop-btn').disabled = !e.active;
      if (e.active) return this.setProgress(0, e.total, `Preparing ${e.total} file(s)…`);
      const errs = e.errors || [];
      this.setProgress(1, 1, errs.length ? `Finished with ${errs.length} error(s)` : `Sent ${e.sent} file(s) to the print queue ✔`);
      if (errs.length) TK.ConfirmDialog.alert('Some files failed', `Details are in the Activity Log.\n\n${errs.join('\n')}`, 'danger', 'alert-octagon');
    }

    async print() {
      if (this.printing) return;
      if (!this.table.rows.length) return TK.ConfirmDialog.alert('Nothing to print', 'Add some files first.', 'normal', 'printer');
      const ids = this.table.selectedIds();
      $('#bar-label').textContent = 'Checking printer…';
      const pre = await api.print_precheck(ids);
      const idle = () => { $('#bar-label').textContent = 'Ready'; };
      if (!pre.ok) {
        if (pre.printers) this.panel.setPrinters(pre.printers.printers, pre.printers.printer, pre.printers.devmodeCustom);
        idle();
        return TK.ConfirmDialog.alert('Cannot print', pre.error);
      }
      this.app.setChip(await api.printer_status());
      if (!pre.printerOk) {
        const go = await TK.ConfirmDialog.ask({ title: 'Printer problems', tone: 'danger', icon: 'alert-triangle', ok: 'Send anyway',
          message: 'The printer check found problems (see the Activity Log).\nSend the files anyway? They will wait in the print queue.' });
        if (!go) { api.ui_log('WARN', 'Print cancelled after failed printer check'); return idle(); }
      }
      const ok = await TK.ConfirmDialog.ask({ title: 'Print', icon: 'printer', ok: 'Print',
        message: `Print ${pre.count} file(s) (${pre.selected ? 'selected' : 'all'}) on “${pre.printer}”?` });
      if (!ok) return idle();
      await api.print_start(ids);
    }

    onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { this.table.selectAll(); e.preventDefault(); }
      else if (e.key === 'Delete' && this.table.sel.size) this.run('remove');
      else if (e.key === 'Enter' && this.table.sel.size) this.editSelected();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { this.print(); e.preventDefault(); }
    }
  }

  Object.assign(TK, { FileTable, SettingsPanel, QueueView });
})();
