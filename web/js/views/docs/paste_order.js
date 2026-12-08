/* PasteOrderDialog — "Arrange pasted items".
 * Shown when several files are pasted from File Explorer (or picked with Insert › Combine Files).
 * The user puts them in order — by typing a number or by drag and drop — removes any, chooses how
 * they are joined, and TEKTON combines them into the document in that order.
 *
 * CombineProgress — small progress window while the files are converted one by one.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { esc } = TK;

  const ICONS = { image: 'image', pdf: 'file-text', word: 'file-type', excel: 'sheet', csv: 'table', powerpoint: 'presentation', text: 'file', other: 'file-x' };

  function size(b) {
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${b} B`;
  }

  // =====================================================================
  class PasteOrderDialog extends TK.Dialog {
    constructor(items, resolve) {
      super();
      this.items = items.filter((i) => i.ok);
      this.skipped = items.filter((i) => !i.ok);
      this.resolve = resolve;
      this.result = null;
      this.dragId = null;
    }

    static ask(items) {
      return new Promise((resolve) => new PasteOrderDialog(items, resolve).open());
    }

    render() {
      const allPictures = this.items.every((i) => i.kind === 'image');
      const skipped = this.skipped.length
        ? `<div class="po-skipped"><i data-lucide="alert-triangle" class="w-4 h-4 shrink-0"></i><span>${this.skipped.length} file${this.skipped.length === 1 ? '' : 's'} cannot be combined and will be left out: ${this.skipped.map((s) => esc(s.name)).join(', ')}</span></div>`
        : '';
      const body = `
        <div class="po-tools">
          <span class="text-body-sm text-light-on-surface-variant">Type a number or drag a row (<i data-lucide="grip-vertical" class="inline w-3.5 h-3.5"></i>) to set the order.</span>
          <span class="flex-1"></span>
          <button type="button" class="btn-sm inline-flex items-center gap-1" data-po="name"><i data-lucide="arrow-down-a-z" class="w-4 h-4 text-granite"></i><span>Sort by name</span></button>
          <button type="button" class="btn-sm inline-flex items-center gap-1" data-po="reverse"><i data-lucide="arrow-up-down" class="w-4 h-4 text-granite"></i><span>Reverse</span></button>
        </div>
        ${skipped}
        <ol class="po-list" data-list></ol>
        <div class="po-options">
          <label class="po-opt"><span>Between items</span>
            <select class="field" data-sep>
              <option value="page" ${allPictures ? '' : 'selected'}>Start each item on a new page</option>
              <option value="line" ${allPictures ? 'selected' : ''}>Blank line</option>
              <option value="none">Nothing</option>
            </select></label>
          <label class="po-opt"><span>Picture size</span>
            <select class="field" data-pic>
              <option value="fit" selected>Fit to page width</option>
              <option value="original">Original size (up to page width)</option>
              <option value="half">Half page width (two side by side)</option>
            </select></label>
          <label class="po-check"><input type="checkbox" data-heading> Add each file name as a heading</label>
        </div>`;
      const foot = `<span class="text-body-sm text-light-on-surface-variant mr-auto" data-count></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="button" class="btn btn-primary" data-ok><i data-lucide="clipboard-paste" class="w-4 h-4"></i><span>Paste</span></button>`;
      return TK.Dialog.shell({ title: 'ARRANGE PASTED ITEMS', sub: 'TEKTON adds them to the document in this order, starting at the cursor.', body, foot, width: 'w-[720px]' });
    }

    bind() {
      this.list = this.$('[data-list]');
      this.draw();
      this.$('[data-ok]').addEventListener('click', () => this.finish());
      this.el.querySelectorAll('[data-po]').forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.po === 'name') this.items.sort((a, c) => a.name.localeCompare(c.name, undefined, { numeric: true, sensitivity: 'base' }));
        else this.items.reverse();
        this.draw();
      }));
      // drag & drop
      this.list.addEventListener('dragstart', (e) => {
        const li = e.target.closest('li');
        if (!li) return;
        this.dragId = Number(li.dataset.id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(this.dragId));
        requestAnimationFrame(() => li.classList.add('is-dragging'));
      });
      this.list.addEventListener('dragend', () => { this.dragId = null; this.clearMarks(); this.draw(); });
      this.list.addEventListener('dragover', (e) => {
        if (this.dragId === null) return;
        e.preventDefault();
        const li = e.target.closest('li');
        this.clearMarks();
        if (!li || Number(li.dataset.id) === this.dragId) return;
        const r = li.getBoundingClientRect();
        li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
      });
      this.list.addEventListener('drop', (e) => {
        e.preventDefault();
        const li = e.target.closest('li');
        if (!li || this.dragId === null) return;
        const target = Number(li.dataset.id);
        if (target === this.dragId) return;
        const before = li.classList.contains('drop-before');
        const moving = this.items.find((i) => i.id === this.dragId);
        this.items = this.items.filter((i) => i.id !== this.dragId);
        let at = this.items.findIndex((i) => i.id === target);
        if (!before) at += 1;
        this.items.splice(at, 0, moving);
        this.dragId = null;
        this.draw();
      });
      // numbers, remove, keyboard
      this.list.addEventListener('change', (e) => {
        const inp = e.target.closest('[data-num]');
        if (inp) this.moveTo(Number(inp.closest('li').dataset.id), parseInt(inp.value, 10));
      });
      this.list.addEventListener('keydown', (e) => {
        const inp = e.target.closest('[data-num]');
        if (inp && e.key === 'Enter') { e.preventDefault(); inp.blur(); }
        const li = e.target.closest('li');
        if (li && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const id = Number(li.dataset.id);
          this.moveTo(id, this.items.findIndex((i) => i.id === id) + 1 + (e.key === 'ArrowUp' ? -1 : 1));
          this.list.querySelector(`li[data-id="${id}"] [data-num]`)?.focus();
        }
      });
      this.list.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove]');
        if (!rm) return;
        const id = Number(rm.closest('li').dataset.id);
        this.items = this.items.filter((i) => i.id !== id);
        this.draw();
      });
    }

    clearMarks() {
      this.list.querySelectorAll('.drop-before,.drop-after,.is-dragging').forEach((l) => l.classList.remove('drop-before', 'drop-after', 'is-dragging'));
    }

    moveTo(id, pos) {
      const from = this.items.findIndex((i) => i.id === id);
      if (from < 0 || Number.isNaN(pos)) { this.draw(); return; }
      const to = Math.min(Math.max(pos, 1), this.items.length) - 1;
      const [it] = this.items.splice(from, 1);
      this.items.splice(to, 0, it);
      this.draw();
      const row = this.list.querySelector(`li[data-id="${id}"]`);
      if (row) { row.classList.add('just-moved'); row.scrollIntoView({ block: 'nearest' }); setTimeout(() => row.classList.remove('just-moved'), 700); }
    }

    draw() {
      const n = this.items.length;
      this.list.innerHTML = this.items.map((it, i) => `
        <li data-id="${it.id}" draggable="true" title="Drag to move">
          <span class="po-grip"><i data-lucide="grip-vertical" class="w-4 h-4"></i></span>
          <input type="number" min="1" max="${n}" value="${i + 1}" class="field po-num" data-num title="Position — type a number to move this item">
          <span class="po-thumb">${it.thumb ? `<img src="${it.thumb}" alt="">` : `<i data-lucide="${ICONS[it.kind] || 'file'}" class="w-6 h-6"></i>`}</span>
          <span class="po-name"><b title="${esc(it.path)}">${esc(it.name)}</b><small>${esc(it.label)}${it.detail ? ` · ${esc(it.detail)}` : ''} · ${size(it.size)}</small></span>
          <button type="button" class="po-remove" data-remove title="Leave this item out"><i data-lucide="x" class="w-4 h-4"></i></button>
        </li>`).join('') || '<li class="po-empty">Nothing left to paste.</li>';
      TK.icons();
      this.$('[data-count]').textContent = `${n} item${n === 1 ? '' : 's'}`;
      const ok = this.$('[data-ok]');
      ok.disabled = !n;
      ok.querySelector('span').textContent = n ? `Paste ${n} item${n === 1 ? '' : 's'}` : 'Paste';
    }

    finish() {
      if (!this.items.length) return;
      this.result = {
        items: this.items,
        separator: this.$('[data-sep]').value,
        picture: this.$('[data-pic]').value,
        heading: this.$('[data-heading]').checked,
      };
      this.close();
    }

    onClose() {
      this.resolve(this.result);
    }
  }

  // =====================================================================
  class CombineProgress extends TK.Dialog {
    constructor(total) {
      super();
      this.total = total;
      this.cancelled = false;
    }

    render() {
      return TK.Dialog.shell({
        title: 'COMBINING FILES',
        body: `<div class="p-gutter-lg space-y-2">
            <div class="text-body-md text-ink truncate" data-now>Starting…</div>
            <div class="w-full h-2 bg-limestone border border-light-outline-variant rounded-full overflow-hidden"><div data-bar class="h-full bg-bronze transition-all duration-200" style="width:0%"></div></div>
            <div class="font-mono text-mono-xs text-light-on-surface-variant" data-count>0 of ${this.total}</div>
          </div>`,
        foot: '<button type="button" class="btn" data-stop>Stop</button>',
        width: 'w-[440px]',
      });
    }

    bind() {
      this.$('[data-stop]').addEventListener('click', () => { this.cancelled = true; this.$('[data-now]').textContent = 'Stopping after this file…'; });
      this.el.querySelector('[data-close]').addEventListener('click', () => { this.cancelled = true; });
    }

    step(i, name) {
      if (this._closed) return;
      this.$('[data-now]').textContent = `Adding ${name}…`;
      this.$('[data-bar]').style.width = `${Math.round((i / this.total) * 100)}%`;
      this.$('[data-count]').textContent = `${i} of ${this.total}`;
    }
  }

  Object.assign(TK, { PasteOrderDialog, CombineProgress });
})();
