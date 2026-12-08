/* WindowChrome — title-bar behaviour for the frameless TEKTON window.
 *   - the dark top bar drags the window (pywebview drag region), double-click = maximise / restore
 *   - minimise / maximise / close buttons
 *   - invisible resize handles on every edge and corner
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, api } = TK;

  class WindowChrome {
    static EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

    constructor() {
      this.bar = $('#titlebar');
      this.maximized = false;
      this.frameless = false;
    }

    async init() {
      const st = await api.win_state().catch(() => null);
      this.frameless = !!(st && st.frameless);
      document.body.classList.toggle('is-frameless', this.frameless);
      if (!this.frameless) return;
      [this.minW, this.minH] = st.min || [1180, 720];
      this.setMax(!!st.maximized);
      this.bar.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) this.toggleMax(); });
      // buttons inside the bar must not start a window drag
      this.bar.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (e) => e.stopPropagation()));
      $('#win-min').addEventListener('click', () => api.win_minimize());
      $('#win-max').addEventListener('click', () => this.toggleMax());
      $('#win-close').addEventListener('click', () => api.win_close());
      this.handles();
    }

    async toggleMax() {
      this.setMax(await api.win_toggle_max());
    }

    setMax(on) {
      this.maximized = on;
      document.body.classList.toggle('is-max', on);
      this.bar.classList.toggle('pywebview-drag-region', !on);       // a maximised window does not move
      const b = $('#win-max');
      b.title = on ? 'Restore Down' : 'Maximize';
      b.innerHTML = `<i data-lucide="${on ? 'copy' : 'square'}" class="w-3.5 h-3.5"></i>`;
      TK.icons();
    }

    handles() {
      WindowChrome.EDGES.forEach((edge) => {
        const h = document.createElement('div');
        h.className = `rz rz-${edge}`;
        h.addEventListener('mousedown', (e) => this.startResize(e, edge));
        document.body.appendChild(h);
      });
    }

    startResize(e, edge) {
      if (this.maximized || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const start = { mx: e.screenX, my: e.screenY, x: window.screenX, y: window.screenY, w: window.innerWidth, h: window.innerHeight };
      const shield = document.createElement('div');                   // keeps the cursor + stops text selection
      shield.className = `rz-shield rz-${edge}-cursor`;
      document.body.appendChild(shield);
      let pending = null, busy = false;
      const send = async () => {
        if (busy || !pending) return;
        busy = true;
        const b = pending;
        pending = null;
        try { await api.win_set_bounds(b.x, b.y, b.w, b.h); } catch (_) { /* ignore */ }
        busy = false;
        if (pending) send();
      };
      const move = (ev) => {
        const dx = ev.screenX - start.mx, dy = ev.screenY - start.my;
        let { x, y, w, h } = start;
        const minW = this.minW || 1180, minH = this.minH || 720;
        if (edge.includes('e')) w = Math.max(start.w + dx, minW);
        if (edge.includes('s')) h = Math.max(start.h + dy, minH);
        if (edge.includes('w')) { w = Math.max(start.w - dx, minW); x = start.x + (start.w - w); }   // right edge stays put
        if (edge.includes('n')) { h = Math.max(start.h - dy, minH); y = start.y + (start.h - h); }
        pending = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
        send();
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        shield.remove();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }
  }

  TK.WindowChrome = WindowChrome;
})();
