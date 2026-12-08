/* FontPicker — Word-style font box for the Documents ribbon.
 *
 * Lists the fonts really installed on this PC (FontCatalog in Python), each name drawn in its
 * own typeface, in groups: fonts used in this document, recently used, Sinhala fonts (with a
 * සිංහල sample), all fonts. Type to search ("sinhala" or "සිංහල" lists the Sinhala fonts);
 * ↑ ↓ Enter Esc work like Word.
 *
 * When a font without Sinhala letters is chosen, the Sinhala default (e.g. Iskoola Pota) is kept
 * behind it ("Arial, 'Iskoola Pota'") so Sinhala text looks the same here and in Word.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { esc, api } = TK;

  const SAMPLE = 'සිංහල අකුරු';
  const NO_SINHALA_SCRIPT = /^[\u0000-ɏ\s]*$/;

  class FontPicker {
    constructor(root, onPick, getDocumentFonts) {
      this.root = root;
      this.input = root.querySelector('input');
      this.caret = root.querySelector('button');
      this.onPick = onPick;
      this.getDocumentFonts = getDocumentFonts;
      this.fonts = [];                    // [{name, sinhala}]
      this.byName = new Map();
      this.recent = [];
      this.sinhalaDefault = 'Iskoola Pota';
      this.current = 'Calibri';
      this.menu = null;
      this.active = -1;
      this.bind();
    }

    async load(refresh = false) {
      const res = await api.docs_fonts(refresh);
      if (!res) return;
      this.fonts = res.fonts || [];
      this.byName = new Map(this.fonts.map((f) => [f.name.toLowerCase(), f]));
      this.recent = res.recent || [];
      this.sinhalaDefault = res.sinhalaDefault || 'Iskoola Pota';
      document.documentElement.style.setProperty('--tk-sinhala', `'${this.sinhalaDefault}'`);
    }

    hasSinhala(name) {
      const f = this.byName.get((name || '').toLowerCase());
      return f ? f.sinhala : false;
    }

    isInstalled(name) {
      return this.byName.has((name || '').toLowerCase());
    }

    /** CSS font-family value for a chosen font (keeps a Sinhala font behind a Latin-only one). */
    family(name) {
      const q = (n) => `'${n.replace(/'/g, '')}'`;
      if (this.hasSinhala(name) || !this.sinhalaDefault || name === this.sinhalaDefault) return q(name);
      return `${q(name)}, ${q(this.sinhalaDefault)}`;
    }

    set(name) {
      this.current = name || this.current;
      if (document.activeElement !== this.input) this.input.value = this.current;
      this.input.classList.toggle('fp-missing', !!this.fonts.length && !this.isInstalled(this.current));
      this.input.title = this.isInstalled(this.current) || !this.fonts.length ? `Font: ${this.current}` : `${this.current} is not installed on this PC — Windows shows a similar font`;
    }

    // ------------------------------------------------------------------
    bind() {
      this.input.addEventListener('focus', () => { this.input.select(); this.open(''); });
      this.input.addEventListener('mousedown', (e) => { if (document.activeElement === this.input) e.stopPropagation(); });
      this.input.addEventListener('input', () => this.open(this.input.value));
      this.input.addEventListener('keydown', (e) => this.onKey(e));
      this.input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== this.input) this.close(true); }, 120));
      this.caret.addEventListener('mousedown', (e) => e.preventDefault());
      this.caret.addEventListener('click', () => {
        if (this.menu) { this.close(true); return; }
        this.input.focus();
      });
    }

    onKey(e) {
      const rows = this.rows();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!this.menu) this.open('');
        this.highlight(Math.max(0, Math.min(rows.length - 1, this.active + (e.key === 'ArrowDown' ? 1 : -1))));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const row = rows[this.active];
        const typed = this.input.value.trim();
        if (row) this.pick(row.dataset.font);
        else if (typed) this.pick(typed);                    // a font name typed in full (Word allows it)
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close(true);
        this.onPick(null);                                   // back to the document, nothing changed
      } else if (e.key === 'Tab') {
        this.close(true);
      }
    }

    rows() {
      return this.menu ? [...this.menu.querySelectorAll('[data-font]')] : [];
    }

    highlight(i) {
      const rows = this.rows();
      rows.forEach((r, k) => r.classList.toggle('is-active', k === i));
      this.active = i;
      if (rows[i]) rows[i].scrollIntoView({ block: 'nearest' });
    }

    row(f) {
      const name = esc(f.name);
      return `<button type="button" class="fp-row" data-font="${name}" title="${name}${f.sinhala ? ' — has Sinhala letters' : ''}">
        <span class="fp-name" style="font-family:'${name}', 'Segoe UI'">${name}</span>
        ${f.sinhala ? `<span class="fp-sample" style="font-family:'${name}'">${SAMPLE}</span>` : ''}
      </button>`;
    }

    section(title, list) {
      if (!list.length) return '';
      return `<div class="rb-menu-title">${esc(title)}</div>${list.map((f) => this.row(f)).join('')}`;
    }

    known(name) {
      return this.byName.get(name.toLowerCase()) || { name, sinhala: false };
    }

    open(query) {
      const q = (query || '').trim().toLowerCase();
      let html;
      if (q && q !== this.current.toLowerCase()) {
        const wantSinhala = /^(sinhala|sin|si|සිං|සිංහල)/.test(q) || !NO_SINHALA_SCRIPT.test(q);
        const hits = wantSinhala ? this.fonts.filter((f) => f.sinhala)
          : this.fonts.filter((f) => f.name.toLowerCase().includes(q))
            .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name));
        html = hits.length ? this.section(wantSinhala ? 'Sinhala fonts — සිංහල' : `Fonts matching “${query.trim()}”`, hits)
          : `<div class="fp-none">No installed font matches “${esc(query.trim())}”.<br>Press Enter to use the name anyway.</div>`;
      } else {
        const docFonts = [...new Set(this.getDocumentFonts())].map((n) => this.known(n));
        const recent = this.recent.map((n) => this.known(n));
        html = this.section('Fonts in this document', docFonts)
          + this.section('Recently used', recent)
          + this.section('Sinhala fonts — සිංහල', this.fonts.filter((f) => f.sinhala))
          + this.section(`All fonts (${this.fonts.length})`, this.fonts)
          + '<div class="rb-sep"></div><button type="button" class="rb-item" data-refresh><i data-lucide="refresh-cw" class="w-4 h-4"></i><span>Refresh list (after installing a font)</span></button>';
      }
      if (!this.menu) {
        this.menu = document.createElement('div');
        this.menu.className = 'rb-menu fp-menu';
        this.menu.addEventListener('mousedown', (e) => e.preventDefault());   // keep typing focus
        this.menu.addEventListener('click', async (e) => {
          if (e.target.closest('[data-refresh]')) {
            await this.load(true);
            this.open('');
            TK.Toast.show(`${this.fonts.length} fonts installed on this PC`);
            return;
          }
          const r = e.target.closest('[data-font]');
          if (r) this.pick(r.dataset.font);
        });
        document.body.appendChild(this.menu);
        const box = this.root.getBoundingClientRect();
        this.menu.style.left = `${box.left}px`;
        this.menu.style.top = `${box.bottom + 2}px`;
        this.root.classList.add('is-open');
      }
      this.menu.innerHTML = html;
      TK.icons();
      const rows = this.rows();
      const cur = rows.findIndex((r) => r.dataset.font.toLowerCase() === this.current.toLowerCase());
      this.highlight(q && q !== this.current.toLowerCase() ? (rows.length ? 0 : -1) : cur);
    }

    close(restoreText = false) {
      if (this.menu) { this.menu.remove(); this.menu = null; }
      this.root.classList.remove('is-open');
      this.active = -1;
      if (restoreText) this.input.value = this.current;
    }

    pick(name) {
      const f = this.isInstalled(name) ? this.known(name).name : name;
      this.close();
      this.current = f;
      this.input.value = f;
      this.recent = [f, ...this.recent.filter((n) => n !== f)].slice(0, 8);
      api.docs_font_used(f);
      this.onPick(f);
    }
  }

  TK.FontPicker = FontPicker;
})();
