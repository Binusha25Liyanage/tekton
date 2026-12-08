/* Ribbon building blocks for the Documents screen (Word-style).
 *   RibbonMenu     drop-down popover under a ribbon button (one open at a time)
 *   Palettes       Word's theme / standard / highlight colour grids
 *   Ribbon         tab switching + contextual "Table" tab
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { esc } = TK;

  // =====================================================================
  class RibbonMenu {
    static current = null;

    /** items: html string; onPick(el) gets the clicked [data-pick] element. */
    static open(anchor, html, onPick, { width = null } = {}) {
      RibbonMenu.close();
      const m = document.createElement('div');
      m.className = 'rb-menu';
      if (width) m.style.width = `${width}px`;
      m.innerHTML = html;
      document.body.appendChild(m);
      TK.icons();
      const r = anchor.getBoundingClientRect();
      const left = Math.min(r.left, window.innerWidth - m.offsetWidth - 8);
      m.style.left = `${Math.max(8, left)}px`;
      m.style.top = `${r.bottom + 2}px`;
      m.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });  // keep editor selection
      m.addEventListener('click', (e) => {
        const it = e.target.closest('[data-pick]');
        if (it) { RibbonMenu.close(); onPick(it); }
      });
      m.addEventListener('mouseover', (e) => {                       // table grid picker preview
        const c = e.target.closest('[data-grid]');
        if (!c) return;
        const [rr, cc] = c.dataset.grid.split('x').map(Number);
        m.querySelectorAll('[data-grid]').forEach((x) => {
          const [r2, c2] = x.dataset.grid.split('x').map(Number);
          x.classList.toggle('on', r2 <= rr && c2 <= cc);
        });
        const lbl = m.querySelector('[data-grid-label]');
        if (lbl) lbl.textContent = `${cc} × ${rr} Table`;
      });
      RibbonMenu.current = { el: m, anchor };
      anchor.classList.add('is-open');
      setTimeout(() => document.addEventListener('mousedown', RibbonMenu.outside, true), 0);
      return m;
    }

    static outside(e) {
      const cur = RibbonMenu.current;
      if (cur && !cur.el.contains(e.target) && !cur.anchor.contains(e.target)) RibbonMenu.close();
    }

    static close() {
      const cur = RibbonMenu.current;
      if (!cur) return;
      cur.el.remove();
      cur.anchor.classList.remove('is-open');
      RibbonMenu.current = null;
      document.removeEventListener('mousedown', RibbonMenu.outside, true);
    }

    static list(items) {
      return items.map((it) => (it === '-' ? '<div class="rb-sep"></div>'
        : `<button type="button" class="rb-item" data-pick="${esc(it.value)}">${it.icon ? `<i data-lucide="${it.icon}" class="w-4 h-4"></i>` : '<span class="w-4"></span>'}<span style="${it.style || ''}">${esc(it.label)}</span>${it.hint ? `<em>${esc(it.hint)}</em>` : ''}</button>`)).join('');
    }

    static grid(rows = 8, cols = 10) {
      let cells = '';
      for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) cells += `<span data-grid="${r}x${c}" data-pick="grid:${r}x${c}"></span>`;
      return `<div class="rb-menu-title" data-grid-label>Insert Table</div><div class="rb-grid" style="grid-template-columns:repeat(${cols},16px)">${cells}</div><div class="rb-sep"></div>`;
    }
  }

  // =====================================================================
  class Palettes {
    static THEME = ['#FFFFFF', '#000000', '#E7E6E6', '#44546A', '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];
    static STANDARD = ['#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0'];
    static HIGHLIGHT = [['Yellow', '#FFFF00'], ['Bright Green', '#00FF00'], ['Turquoise', '#00FFFF'], ['Pink', '#FF00FF'], ['Blue', '#0000FF'],
      ['Red', '#FF0000'], ['Dark Blue', '#000080'], ['Teal', '#008080'], ['Green', '#008000'], ['Violet', '#800080'],
      ['Dark Red', '#800000'], ['Dark Yellow', '#808000'], ['Gray 50%', '#808080'], ['Gray 25%', '#C0C0C0'], ['Black', '#000000']];

    static mix(hex, toward, f) {
      const n = parseInt(hex.slice(1), 16), t = toward === 'white' ? 255 : 0;
      const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (t - v) * f));
      return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    }

    /** Word's 10×6 theme grid: base colour, 3 tints, 2 shades. */
    static themeGrid() {
      const rows = [Palettes.THEME];
      const steps = [['white', 0.8], ['white', 0.6], ['white', 0.4], ['black', 0.25], ['black', 0.5]];
      steps.forEach(([to, f], i) => rows.push(Palettes.THEME.map((c, k) => {
        if (k === 0) return Palettes.mix('#FFFFFF', 'black', [0.05, 0.15, 0.25, 0.35, 0.5][i]);
        if (k === 1) return Palettes.mix('#000000', 'white', [0.5, 0.35, 0.25, 0.15, 0.05][i]);
        return Palettes.mix(c, to, f);
      })));
      return rows;
    }

    static swatch(c, title = c) {
      return `<button type="button" class="rb-swatch" data-pick="${c}" title="${esc(title)}" style="background:${c}"></button>`;
    }

    static colorMenu(autoLabel = 'Automatic') {
      const grid = Palettes.themeGrid();
      return `<button type="button" class="rb-item" data-pick="auto"><span class="rb-swatch !w-4 !h-4" style="background:#000"></span><span>${autoLabel}</span></button>
        <div class="rb-menu-title">Theme Colors</div>
        <div class="rb-colors">${grid[0].map((c) => Palettes.swatch(c)).join('')}</div>
        <div class="rb-colors mt-1">${grid.slice(1).flat().map((c) => Palettes.swatch(c)).join('')}</div>
        <div class="rb-menu-title">Standard Colors</div>
        <div class="rb-colors">${Palettes.STANDARD.map((c) => Palettes.swatch(c)).join('')}</div>
        <div class="rb-sep"></div>
        <label class="rb-item cursor-pointer"><i data-lucide="palette" class="w-4 h-4"></i><span>More Colors…</span><input type="color" data-more class="ml-auto w-8 h-5 p-0 border-0 bg-transparent"></label>`;
    }

    static highlightMenu() {
      return `<div class="rb-colors !grid-cols-5">${Palettes.HIGHLIGHT.map(([n, c]) => Palettes.swatch(c, n)).join('')}</div>
        <div class="rb-sep"></div>${RibbonMenu.list([{ value: 'none', label: 'No Color', icon: 'ban' }])}`;
    }
  }

  // =====================================================================
  class Ribbon {
    constructor(root, onTab) {
      this.root = root;
      this.onTab = onTab;
      this.tab = 'home';
      root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => this.show(b.dataset.tab)));
    }

    show(tab) {
      this.tab = tab;
      this.root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
      this.root.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
      RibbonMenu.close();
      if (this.onTab) this.onTab(tab);
    }

    /** Show / hide the contextual Table tab. */
    setTableContext(on) {
      const t = this.root.querySelector('[data-tab="table"]');
      if (!t) return;
      t.hidden = !on;
      if (!on && this.tab === 'table') this.show('home');
    }
  }

  Object.assign(TK, { RibbonMenu, Palettes, Ribbon });
})();
