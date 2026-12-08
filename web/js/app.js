/* App — TEKTON's top-level controller.
 * Splash screen, sidebar navigation, top-bar printer badge, event routing from Python,
 * global keyboard shortcuts. Owns the views: QueueView, PdfStudioView, WordEditorView.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, $$, api } = TK;

  class App {
    constructor() {
      this.view = 'queue';
      this.choices = {};
      this.perFileKeys = [];
      this.signature = null;
      this.started = false;
    }

    // ---------------- startup ----------------
    async start() {
      if (this.started) return;
      this.started = true;
      const t0 = Date.now();
      TK.icons();
      this.queue = new TK.QueueView(this);
      this.studio = new TK.PdfStudioView(this);
      this.docs = new TK.WordEditorView(this);
      this.wire();
      this.chrome = new TK.WindowChrome();
      this.chrome.init();                                  // title bar buttons, drag, resize edges
      // a separate splash window (TEKTON started from Python) gets the progress instead of the page
      this.externalSplash = await api.splash_progress(10, 'Starting…').catch(() => false);
      if (this.externalSplash) $('#splash')?.remove();
      this.splash(25, 'Loading settings…');
      const init = await api.init();
      this.choices = init.choices;
      this.perFileKeys = init.perFileKeys;
      this.signature = init.signature || null;
      $$('.app-version').forEach((el) => { el.textContent = `v${init.version}`; });
      this.queue.load(init);
      this.splash(55, 'Checking printers…');
      this.setChip(await api.startup_check());
      this.splash(80, 'Preparing documents…');
      this.docs.fontPicker.load();                          // installed fonts, ready before Documents opens
      this.docs.dictation.load();
      if (this.externalSplash) {
        this.splash(92, 'Opening TEKTON…');
        await api.app_ready();                              // splash finishes → main window appears
      } else {
        this.splash(100, 'Ready');
        await TK.sleep(Math.max(250, 1100 - (Date.now() - t0)));
        $('#splash').classList.add('fade-out');
        setTimeout(() => $('#splash').remove(), 300);
      }
      if (init.askShortcut) {
        await TK.sleep(400);
        const yes = await TK.ConfirmDialog.ask({ title: 'Desktop shortcut', icon: 'monitor', ok: 'Create shortcut', cancel: 'Not now',
          message: 'Create a desktop & Start Menu shortcut for TEKTON?\nYou can pin it to the taskbar afterwards.' });
        api.shortcut_answered();
        if (yes) this.createShortcut();
      }
    }

    splash(pct, text) {
      if (this.externalSplash) { api.splash_progress(pct, text); return; }
      const bar = $('#splash-bar');
      if (!bar) return;
      bar.style.width = `${pct}%`;
      $('#splash-text').textContent = text;
    }

    // ---------------- wiring ----------------
    wire() {
      document.addEventListener('click', (e) => {
        const nav = e.target.closest('[data-nav]');
        if (nav) return this.navigate(nav.dataset.nav);
        const b = e.target.closest('[data-act]');
        if (!b || b.disabled) return null;
        const act = b.dataset.act;
        for (const v of [this.docs, this.studio, this.queue]) if (v.handles(act)) return v.run(act, b);
        return null;
      });
      $('#chip').addEventListener('click', () => this.queue.run('check'));
      document.addEventListener('keydown', (e) => this.onKey(e));
      // the browser's right-click menu only where it helps: the document editor (spelling) and text boxes
      document.addEventListener('contextmenu', (e) => {
        const ok = e.target.closest('#dc-editor, input, textarea, [contenteditable="true"]');
        if (!ok) e.preventDefault();
      });
    }

    navigate(view) {
      this.view = view;
      $$('[data-nav]').forEach((b) => b.classList.toggle('is-active', b.dataset.nav === view));
      $$('.view').forEach((v) => { v.hidden = v.id !== `view-${view}`; });
      if (view === 'studio' && this.studio.doc && this.studio.fitWidth) requestAnimationFrame(() => this.studio.setZoom('fit', true));
      if (view === 'queue') this.queue.updateSelectionUi();
      if (view === 'studio') this.setStatus(this.studio.doc ? `PDF Studio · ${this.studio.doc.name}` : 'PDF Studio');
      if (view === 'docs') this.docs.onShow();
    }

    onKey(e) {
      const top = TK.Dialog.top();
      if (top) {
        if (e.key === 'Escape') { top.close(); e.preventDefault(); }
        return;
      }
      if (TK.PreviewWindow.current) return TK.PreviewWindow.current.onKey(e);
      if (e.ctrlKey && e.key === '1') { e.preventDefault(); return this.navigate('queue'); }
      if (e.ctrlKey && e.key === '2') { e.preventDefault(); return this.navigate('studio'); }
      if (e.ctrlKey && e.key === '3') { e.preventDefault(); return this.navigate('docs'); }
      // Documents: Ctrl shortcuts work while typing in the editor
      if (this.view === 'docs' && (e.ctrlKey || e.metaKey)) return this.docs.onKey(e);
      const inField = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
      if (inField) return null;
      if (this.view === 'queue') return this.queue.onKey(e);
      if (this.view === 'studio') return this.studio.onKey(e);
      return null;
    }

    // ---------------- events from Python ----------------
    onEvents(batch) {
      for (const e of batch) {
        try {
          switch (e.type) {
            case 'log': this.queue.log.append(e); break;
            case 'files': this.queue.table.set(e.rows); break;
            case 'progress': this.queue.setProgress(e.value, e.max, e.label); break;
            case 'printing': this.queue.onPrinting(e); break;
            case 'ask': new TK.PauseDialog(e).open(); break;
            case 'chip': this.setChip(e.status); break;
            case 'dictation': this.docs.dictation.onEvent(e); break;
            default: break;
          }
        } catch (err) { console.error(err); }
      }
    }

    // ---------------- shared UI ----------------
    setChip(st) {
      if (!st) return;
      $('#chip-dot').className = `w-2.5 h-2.5 rounded-full inline-block ${st.level === 'ok' ? 'bg-verdigris' : st.level === 'warn' ? 'bg-ochre' : 'bg-terracotta'}`;
      $('#chip-text').textContent = `${st.name} · ${st.text}`;
    }

    setStatus(text) {
      $('#status').textContent = text;
    }

    async createShortcut() {
      if (await api.create_shortcut()) {
        TK.ConfirmDialog.alert('Shortcut created', 'Desktop and Start Menu shortcuts were created.\n\nTo pin TEKTON to the taskbar: right-click the desktop icon → Show more options → Pin to taskbar.', 'normal', 'monitor-check');
      } else {
        TK.ConfirmDialog.alert('Shortcut failed', 'Could not create the shortcut — see the Activity Log.');
      }
    }
  }

  TK.app = new App();
  if (window.pywebview && window.pywebview.api) TK.app.start();
  else window.addEventListener('pywebviewready', () => TK.app.start());
})();
