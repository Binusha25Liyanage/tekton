/* PreviewWindow — full-screen print preview of the queue (sheets rendered by Python). */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, esc, api } = TK;

  class PreviewWindow {
    static current = null;

    constructor(queueView, startIndex = 0) {
      this.q = queueView;
      this.rows = queueView.table.rows;
      this.idx = Math.max(0, startIndex);
      this.count = 0;
      this.sheet = 0;
      this.token = 0;
      this.cache = {};
      this.root = $('#preview-root');
    }

    open() {
      PreviewWindow.current = this;
      this.root.innerHTML = `<div class="fixed inset-0 z-30 bg-limestone flex flex-col" style="animation: dlg-in 150ms cubic-bezier(0.2,0,0,1)">
        <header class="bg-slate text-on-slate px-gutter-lg py-gutter-sm border-b border-granite flex items-center justify-between shrink-0 gap-gutter-md">
          <div class="flex items-center gap-gutter-sm">
            <img src="img/emblem_small.png" alt="" class="w-7 h-7 rounded-full object-cover">
            <h1 class="font-headline text-title-md text-on-slate tracking-wider">PRINT PREVIEW</h1>
          </div>
          <div class="flex items-center gap-gutter-xs min-w-0">
            <button type="button" class="btn-dark" data-pv="prev-file">◀ File</button>
            <select data-pv-file class="w-[460px] min-w-0 rounded border-granite bg-parchment text-ink text-body-sm py-1 px-gutter-sm font-medium focus:ring-bronze focus:border-bronze"></select>
            <button type="button" class="btn-dark" data-pv="next-file">File ▶</button>
            <button type="button" class="inline-flex items-center justify-center w-8 h-8 rounded bg-ink hover:bg-granite text-on-slate border border-granite ml-gutter-xs" data-pv="refresh" title="Refresh"><i data-lucide="refresh-cw" class="w-4 h-4"></i></button>
            <button type="button" class="inline-flex items-center justify-center w-8 h-8 rounded bg-ink hover:bg-terracotta text-on-slate border border-granite ml-gutter-xs" data-pv="close" title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
          </div>
        </header>
        <div class="bg-parchment border-b border-granite px-gutter-lg py-1.5 flex items-center justify-between gap-gutter-md shrink-0">
          <p data-pv-info class="font-mono text-mono-sm text-ink truncate">Preparing…</p>
          <span data-pv-dev class="font-mono text-mono-xs text-light-on-surface-variant whitespace-nowrap"></span>
        </div>
        <main class="flex-1 grid grid-cols-[128px_1fr] min-h-0">
          <aside data-pv-thumbs class="bg-parchment border-r border-granite p-gutter-md flex flex-col items-center gap-gutter-md overflow-y-auto"></aside>
          <section class="bg-stone-canvas flex items-center justify-center p-gutter-xl overflow-hidden relative">
            <img data-pv-img alt="" class="max-w-full max-h-full shadow-2xl bg-white" hidden>
            <div data-pv-msg class="text-on-slate font-mono text-mono-sm flex items-center gap-gutter-sm"><i data-lucide="loader" class="w-4 h-4 animate-spin"></i>Rendering…</div>
          </section>
        </main>
        <footer class="bg-parchment border-t border-granite px-gutter-lg py-gutter-sm flex items-center justify-between shrink-0">
          <div class="flex items-center gap-gutter-sm">
            <button type="button" class="px-gutter-md py-1 rounded border border-granite bg-limestone hover:bg-parchment text-ink text-label-md" data-pv="prev">◀ Sheet</button>
            <span data-pv-count class="font-mono text-mono-sm text-ink px-gutter-sm tabular-nums min-w-[110px] text-center">–</span>
            <button type="button" class="px-gutter-md py-1 rounded border border-granite bg-limestone hover:bg-parchment text-ink text-label-md" data-pv="next">Sheet ▶</button>
          </div>
          <p class="text-body-sm text-light-on-surface-variant">Shown with a 4 mm printer edge. Copies are not repeated in preview. ← → sheets · PgUp/PgDn files · Esc close</p>
        </footer></div>`;
      TK.icons();
      const fileSel = this.root.querySelector('[data-pv-file]');
      fileSel.innerHTML = this.rows.map((r, i) => `<option value="${i}">${r.n}. ${esc(r.name)}</option>`).join('');
      fileSel.onchange = () => this.load(+fileSel.value);
      this.root.querySelectorAll('[data-pv]').forEach((b) => { b.onclick = () => this.action(b.dataset.pv); });
      this.root.querySelector('[data-pv-thumbs]').addEventListener('click', (e) => {
        const t = e.target.closest('[data-sheet]');
        if (t) this.show(+t.dataset.sheet);
      });
      this.load(this.idx);
      return this;
    }

    close() {
      PreviewWindow.current = null;
      this.token++;
      this.root.innerHTML = '';
    }

    action(a) {
      if (a === 'close') return this.close();
      if (a === 'prev') return this.show(this.sheet - 1);
      if (a === 'next') return this.show(this.sheet + 1);
      if (a === 'prev-file' && this.idx > 0) return this.load(this.idx - 1);
      if (a === 'next-file' && this.idx < this.rows.length - 1) return this.load(this.idx + 1);
      if (a === 'refresh') return this.load(this.idx);
      return null;
    }

    onKey(e) {
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowLeft') this.show(this.sheet - 1);
      else if (e.key === 'ArrowRight') this.show(this.sheet + 1);
      else if (e.key === 'PageUp') this.action('prev-file');
      else if (e.key === 'PageDown') this.action('next-file');
    }

    q$(sel) {
      return this.root.querySelector(sel);
    }

    async load(i) {
      const row = this.rows[i];
      if (!row) return;
      this.idx = i; this.sheet = 0; this.count = 0; this.cache = {};
      const token = ++this.token;
      this.q$('[data-pv-file]').value = String(i);
      this.q$('[data-pv-info]').textContent = `Preparing ${row.name}…`;
      this.q$('[data-pv-thumbs]').innerHTML = '';
      this.q$('[data-pv-img]').hidden = true;
      const msg = this.q$('[data-pv-msg]');
      msg.hidden = false;
      msg.innerHTML = '<i data-lucide="loader" class="w-4 h-4 animate-spin"></i>Rendering…';
      TK.icons();
      const res = await api.preview_prepare(row.id);
      if (token !== this.token) return;
      if (!res || res.error) {
        this.q$('[data-pv-info]').textContent = `Cannot preview: ${res ? res.error : 'unknown error'}`;
        msg.innerHTML = '<i data-lucide="alert-triangle" class="w-4 h-4"></i>Nothing to show';
        TK.icons();
        return;
      }
      this.count = res.count;
      const pill = res.kind === 'manual' ? 'pill-manual' : res.kind === 'rule' ? 'pill-rule'
        : 'inline-block px-1.5 py-0.5 rounded-sm bg-limestone text-light-on-surface-variant text-label-sm';
      this.q$('[data-pv-info]').innerHTML = `${esc(res.info)}${res.assumed ? ` <span class="text-light-on-surface-variant">(printer paper shown as ${esc(res.paper)})</span>` : ''} <span class="${pill} ml-1">set by: ${esc(res.by)}</span>`;
      this.q$('[data-pv-dev]').textContent = `${res.printer} · ${res.dpi} DPI`;
      this.q.table.set(await api.rows());
      if (!res.count) { msg.innerHTML = 'No pages selected (check the Pages setting)'; return; }
      const thumbs = this.q$('[data-pv-thumbs]');
      const tw = res.landscape ? 'w-28 h-20' : 'w-20 h-28';
      thumbs.innerHTML = Array.from({ length: res.count }, (_, k) => `<button type="button" data-sheet="${k}" class="flex flex-col items-center gap-1 shrink-0">
          <div class="${tw} bg-white border border-granite rounded-sm shadow-sm overflow-hidden flex items-center justify-center"><img data-thumb="${k}" alt="" class="w-full h-full object-contain"></div>
          <span class="font-mono text-mono-xs text-light-on-surface-variant">Sheet ${k + 1}</span></button>`).join('');
      await this.show(0);
      for (let k = 0; k < Math.min(res.count, 60); k++) {
        if (token !== this.token) return;
        const url = await api.preview_sheet(row.id, k, true);
        const img = thumbs.querySelector(`[data-thumb="${k}"]`);
        if (img && url) img.src = url;
      }
    }

    async show(k) {
      if (PreviewWindow.current !== this || k < 0 || k >= this.count) return;
      this.sheet = k;
      const row = this.rows[this.idx];
      const url = this.cache[k] || (this.cache[k] = await api.preview_sheet(row.id, k, false));
      if (PreviewWindow.current !== this || this.sheet !== k) return;
      const img = this.q$('[data-pv-img]');
      img.src = url;
      img.hidden = false;
      this.q$('[data-pv-msg]').hidden = true;
      this.q$('[data-pv-count]').textContent = `Sheet ${k + 1} of ${this.count}`;
      this.root.querySelectorAll('[data-sheet]').forEach((b) => {
        const on = +b.dataset.sheet === k;
        b.firstElementChild.classList.toggle('ring-2', on);
        b.firstElementChild.classList.toggle('ring-bronze', on);
        b.lastElementChild.className = `font-mono text-mono-xs ${on ? 'text-ink font-medium' : 'text-light-on-surface-variant'}`;
        if (on) b.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  TK.PreviewWindow = PreviewWindow;
})();
