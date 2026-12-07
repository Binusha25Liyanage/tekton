/* TEKTON — shared helpers + namespace.  Every other script attaches its classes to window.TK. */
(() => {
  'use strict';
  const TK = (window.TK = window.TK || {});

  TK.$ = (s, el = document) => el.querySelector(s);
  TK.$$ = (s, el = document) => [...el.querySelectorAll(s)];
  TK.esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  TK.icons = () => window.lucide && window.lucide.createIcons();
  TK.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  TK.clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** Small notification in the bottom-right corner. */
  class Toast {
    static show(message, tone = 'ok', ms = 2800) {
      let host = TK.$('#toasts');
      if (!host) {
        host = document.createElement('div');
        host.id = 'toasts';
        host.className = 'fixed bottom-20 right-6 z-[60] flex flex-col gap-2 items-end pointer-events-none';
        document.body.appendChild(host);
      }
      const colors = {
        ok: 'border-verdigris text-ink', warn: 'border-ochre text-ink', error: 'border-terracotta text-terracotta',
      };
      const icon = { ok: 'check-circle-2', warn: 'alert-triangle', error: 'x-octagon' }[tone] || 'info';
      const el = document.createElement('div');
      el.className = `pointer-events-auto flex items-center gap-2 px-3 py-2 rounded bg-parchment border-l-4 ${colors[tone] || colors.ok} shadow-lg text-body-md`;
      el.style.animation = 'dlg-in 150ms cubic-bezier(0.2,0,0,1)';
      el.innerHTML = `<i data-lucide="${icon}" class="w-4 h-4"></i><span>${TK.esc(message)}</span>`;
      host.appendChild(el);
      TK.icons();
      setTimeout(() => { el.classList.add('fade-out'); setTimeout(() => el.remove(), 300); }, ms);
    }
  }
  TK.Toast = Toast;
})();
