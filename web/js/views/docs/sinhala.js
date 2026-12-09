/* Sinhala tools for the Documents editor.
 *
 *   Singlish        phonetic Sinhala: "sinhala" -> සිංහල (Helakuru-style rules, no keyboard needed)
 *   LegacyFonts     old non-Unicode fonts (FM Abhaya family, DL-Manel family) -> Unicode
 *   SinglishTyping  the editor mode: each word is re-written in Sinhala as you type it
 *   OldFontConverter finds old-font text in the document and converts it (one undo step)
 */
(() => {
  'use strict';
  const TK = window.TK;
  const HAL = '්', ZWJ = '‍';

  // =====================================================================
  class Singlish {
    // [typed, independent vowel, vowel sign]  — longest first
    static VOWELS = [
      ['aae', 'ඈ', 'ෑ'], ['aee', 'ඈ', 'ෑ'], ['AA', 'ඈ', 'ෑ'], ['Aa', 'ඈ', 'ෑ'], ['aa', 'ආ', 'ා'], ['ae', 'ඇ', 'ැ'], ['A', 'ඇ', 'ැ'],
      ['ai', 'ඓ', 'ෛ'], ['au', 'ඖ', 'ෞ'], ['a', 'අ', ''],
      ['ii', 'ඊ', 'ී'], ['ee', 'ඒ', 'ේ'], ['uu', 'ඌ', 'ූ'], ['oo', 'ඕ', 'ෝ'],
      ['i', 'ඉ', 'ි'], ['I', 'ඉ', 'ි'], ['u', 'උ', 'ු'], ['U', 'උ', 'ු'], ['e', 'එ', 'ෙ'], ['E', 'එ', 'ෙ'], ['o', 'ඔ', 'ො'], ['O', 'ඔ', 'ො'],
    ];

    static CONSONANTS = [
      ['^dh', 'ඳ'], ['^d', 'ඬ'], ['^g', 'ඟ'], ['^b', 'ඹ'],
      ['kh', 'ඛ'], ['gh', 'ඝ'], ['Gn', 'ඥ'], ['Ny', 'ඤ'], ['Ch', 'ඡ'], ['ch', 'ච'], ['jh', 'ඣ'],
      ['Th', 'ථ'], ['th', 'ත'], ['Dh', 'ධ'], ['dh', 'ද'], ['ph', 'ඵ'], ['bh', 'භ'], ['Sh', 'ෂ'], ['sh', 'ශ'],
      ['k', 'ක'], ['K', 'ඛ'], ['g', 'ග'], ['G', 'ඝ'], ['c', 'ච'], ['C', 'ඡ'], ['j', 'ජ'], ['J', 'ඣ'],
      ['t', 'ට'], ['T', 'ඨ'], ['d', 'ඩ'], ['D', 'ඪ'], ['n', 'න'], ['N', 'ණ'], ['p', 'ප'], ['P', 'ඵ'],
      ['b', 'බ'], ['B', 'භ'], ['m', 'ම'], ['y', 'ය'], ['Y', 'ය'], ['r', 'ර'], ['l', 'ල'], ['L', 'ළ'],
      ['w', 'ව'], ['v', 'ව'], ['W', 'ව'], ['V', 'ව'], ['s', 'ස'], ['S', 'ෂ'], ['h', 'හ'], ['f', 'ෆ'], ['F', 'ෆ'],
    ];

    static SIGNS = { x: 'ං', X: 'ං', H: 'ඃ', R: 'ෘ' };   // anusvara, visarga, ru vowel sign
    static NASAL_BEFORE = new Set(['ක', 'ඛ', 'ග', 'ඝ', 'හ']); // n + these -> ං (ලංකා, සිංහල, සංඝ)
    static KEYS = /^[a-zA-Z^]$/;

    static tokens(buf) {
      if (!Singlish._list) {
        Singlish._list = [
          ...Singlish.VOWELS.map(([k, ind, sign]) => ({ k, type: 'v', ind, sign })),
          ...Singlish.CONSONANTS.map(([k, ch]) => ({ k, type: 'c', ch })),
          ...Object.entries(Singlish.SIGNS).map(([k, ch]) => ({ k, type: 's', ch })),
        ].sort((a, b) => b.k.length - a.k.length);
      }
      const out = [];
      let i = 0;
      while (i < buf.length) {
        const t = Singlish._list.find((x) => buf.startsWith(x.k, i));
        if (t) { out.push(t); i += t.k.length; } else { out.push({ type: 'raw', ch: buf[i] }); i += 1; }
      }
      return out;
    }

    /** Latin letters of one word -> Sinhala Unicode. */
    static render(buf) {
      let out = '', pend = null;          // pend = consonant still waiting for its vowel
      const flush = () => { if (pend) { out += pend + HAL; pend = null; } };
      for (const t of Singlish.tokens(buf)) {
        if (t.type === 'c') {
          if (pend) {
            if (pend === 'න' && Singlish.NASAL_BEFORE.has(t.ch)) out += 'ං';            // සිංහල, ලංකා
            else if (pend === 'ර' && t.ch !== 'ර' && t.ch !== 'ය') out += 'ර' + HAL + ZWJ;   // repaya: ධර්‍ම
            else if ((t.ch === 'ර' || t.ch === 'ය') && pend !== 'ර') out += pend + HAL + ZWJ; // ශ්‍රී, ද්‍ය
            else out += pend + HAL;
          }
          pend = t.ch;
        } else if (t.type === 'v') {
          if (pend) { out += pend + t.sign; pend = null; } else out += t.ind;
        } else if (t.type === 's') {
          if (t.ch === 'ෘ') { out += pend ? pend + 'ෘ' : 'ඍ'; pend = null; } else { if (pend) { out += pend; pend = null; } out += t.ch; }
        } else {
          flush();
          if (t.ch !== '^') out += t.ch;
        }
      }
      flush();
      return out;
    }
  }

  // =====================================================================
  class LegacyFonts {
    static KINDS = {
      fm: { name: 'FM Abhaya family', test: /^\s*['"]?FM[\s_-]?[A-Za-z]/i },
      dl: { name: 'DL-Manel family', test: /^\s*['"]?DL[\s_-]?[A-Za-z]/i },
    };

    /** 'fm' / 'dl' for an old Sinhala font family name, else null. */
    static kindOf(fontFamily) {
      const first = (fontFamily || '').split(',')[0];
      for (const [k, v] of Object.entries(LegacyFonts.KINDS)) if (v.test.test(first)) return k;
      return null;
    }

    static compiled(kind) {
      LegacyFonts._cache = LegacyFonts._cache || {};
      if (!LegacyFonts._cache[kind]) {
        LegacyFonts._cache[kind] = TK.LEGACY_TABLES[kind].map(([src, flags, rep]) => [new RegExp(src, flags), rep]);
      }
      return LegacyFonts._cache[kind];
    }

    static convert(text, kind) {
      let t = text;
      for (const [re, rep] of LegacyFonts.compiled(kind)) t = t.replace(re, rep);
      return t.replace(/‍(?=්)/g, '').replace(/්{2,}/g, HAL);   // table glitches: joiner before hal, double hal
    }
  }

  // =====================================================================
  class SinglishTyping {
    constructor(view) {
      this.view = view;
      this.editor = view.el.editor;
      this.on = false;
      this.buf = '';
      this.out = '';              // Sinhala currently shown for the word being typed
      this.start = null;          // where that word starts: { node, offset }
      this.editor.addEventListener('keydown', (e) => this.onKey(e), true);
      this.editor.addEventListener('mousedown', () => this.reset());
      this.editor.addEventListener('blur', () => this.reset());
    }

    setOn(on) {
      this.on = on;
      this.reset();
      document.body.classList.toggle('singlish-on', on);
      document.querySelectorAll('[data-act="dc-singlish"]').forEach((b) => b.classList.toggle('is-on', on));
      const chip = document.querySelector('#dc-singlish-chip');
      if (chip) chip.hidden = !on;
      try { localStorage.setItem('tk-singlish', on ? '1' : '0'); } catch (_) { /* not kept */ }
    }

    toggle() {
      this.setOn(!this.on);
      TK.Toast.show(this.on ? 'Singlish typing ON — type "sinhala" for සිංහල (Ctrl+Shift+L to switch off)' : 'Singlish typing OFF — English typing', 'ok', 2600);
      this.editor.focus({ preventScroll: true });
    }

    reset() {
      this.buf = '';
      this.out = '';
      this.start = null;
    }

    /** Is the caret still right after the word we are building? */
    caretAfterWord() {
      const s = window.getSelection();
      if (!s.rangeCount || !s.isCollapsed || !this.start) return false;
      try {
        const r = document.createRange();
        r.setStart(this.start.node, this.start.offset);
        r.setEnd(s.focusNode, s.focusOffset);
        return r.toString() === this.out;
      } catch (_) {
        return false;
      }
    }

    onKey(e) {
      if (!this.on || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key === 'Process') return;
      if (e.key === 'Backspace' && this.buf) {
        if (!this.caretAfterWord()) { this.reset(); return; }
        e.preventDefault();
        this.write(this.buf.slice(0, -1));
        return;
      }
      if (!Singlish.KEYS.test(e.key)) {
        if (e.key.length === 1 || ['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Delete', 'Backspace', 'PageUp', 'PageDown'].includes(e.key)) this.reset();
        return;                                   // space, numbers, punctuation… are typed as they are
      }
      e.preventDefault();
      if (this.buf && !this.caretAfterWord()) this.reset();
      this.write(this.buf + e.key);
    }

    /** Re-write the current word for the new Latin letters (one native edit = undo-able). */
    write(buf) {
      const text = buf ? Singlish.render(buf) : '';
      const s = window.getSelection();
      if (this.start && this.out) {
        const r = document.createRange();
        r.setStart(this.start.node, this.start.offset);
        r.setEnd(s.focusNode, s.focusOffset);
        s.removeAllRanges();
        s.addRange(r);
      }
      if (text) document.execCommand('insertText', false, text);
      else if (this.out) document.execCommand('delete');
      this.buf = buf;
      this.out = text;
      if (!buf) { this.reset(); return; }
      // remember where the word starts: the caret now sits right after it, in a text node
      const n = s.focusNode, off = s.focusOffset;
      if (n && n.nodeType === 3 && off >= text.length) this.start = { node: n, offset: off - text.length };
      else this.reset();
    }
  }

  // =====================================================================
  class OldFontConverter {
    constructor(view) {
      this.view = view;
    }

    /** Text nodes written in an old Sinhala font: [{ node, el, kind, font }]. */
    scan() {
      const out = [];
      const walker = document.createTreeWalker(this.view.el.editor, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if (!n.data.trim()) continue;
        let el = n.parentElement, kind = null, font = '';
        while (el && el !== this.view.el.editor) {
          const fam = el.style.fontFamily || el.getAttribute('face') || '';
          if (fam) { kind = LegacyFonts.kindOf(fam); font = fam.split(',')[0].replace(/["']/g, '').trim(); break; }
          el = el.parentElement;
        }
        if (kind) out.push({ node: n, el, kind, font });
      }
      return out;
    }

    async run() {
      const view = this.view;
      if (!view.doc) return;
      const found = this.scan();
      const sel = window.getSelection();
      const hasSel = sel.rangeCount && !sel.isCollapsed && view.el.editor.contains(sel.anchorNode);
      if (!found.length) {
        if (!hasSel) {
          return TK.ConfirmDialog.alert('No old Sinhala fonts found',
            'This document has no text in FM Abhaya-type or DL-Manel-type fonts.\n\nIf the old-font text lost its font name (for example after copy and paste), select it and click Convert Old Fonts again.', 'warn', 'languages');
        }
        return this.convertSelection();
      }
      const fonts = {};
      found.forEach((f) => { fonts[f.font] = (fonts[f.font] || 0) + f.node.data.length; });
      const list = Object.entries(fonts).map(([f, n]) => `• ${f} — ${n.toLocaleString()} characters`).join('\n');
      const target = view.fontPicker.sinhalaDefault || 'Iskoola Pota';
      const ok = await TK.ConfirmDialog.ask({
        title: 'Convert old Sinhala fonts', icon: 'languages', ok: 'Convert to Unicode',
        message: `Found text in old (non-Unicode) Sinhala fonts:\n${list}\n\nIt will be converted to Unicode Sinhala in ${target}, so it can be edited with Singlish or Helakuru and opens correctly in Word on any PC. Formatting (bold, size, colour) is kept. Ctrl+Z undoes it.`,
      });
      if (!ok) return null;
      let count = 0;
      view.edit(() => {
        const els = new Set();
        found.forEach((f) => {
          f.node.data = LegacyFonts.convert(f.node.data, f.kind);
          count += 1;
          els.add(f.el);
        });
        els.forEach((el) => this.retarget(el, target));
      });
      TK.Toast.show(`Converted ${count} passage${count === 1 ? '' : 's'} to Unicode Sinhala (${target})`, 'ok', 4000);
      return count;
    }

    retarget(el, target) {
      if (el.tagName === 'FONT' && el.getAttribute('face')) el.setAttribute('face', target);
      else el.style.fontFamily = `'${target}'`;
    }

    /** Selected text that lost its font name: ask which old font it was typed in. */
    async convertSelection() {
      const view = this.view;
      const kind = await TK.ChoiceDialog.ask({
        title: 'Convert selected text', icon: 'languages',
        message: 'Which old font was the selected text typed in?',
        choices: [{ value: 'fm', label: 'FM Abhaya family', hint: 'FM Abhaya, FM Malithi, FM Ganganee, FM Bindumathi…' },
          { value: 'dl', label: 'DL-Manel family', hint: 'DL-Manel, DL-Paras, DL-Araliya…' }],
      });
      if (!kind) return null;
      const target = view.fontPicker.sinhalaDefault || 'Iskoola Pota';
      view.edit(() => {
        const s = window.getSelection();
        const text = s.toString();
        document.execCommand('insertText', false, LegacyFonts.convert(text, kind));
      });
      view.applyFont(target);
      TK.Toast.show('Selected text converted to Unicode Sinhala', 'ok', 3000);
      return true;
    }
  }

  // =====================================================================
  class ChoiceDialog extends TK.Dialog {
    constructor({ title, message, choices, icon = 'help-circle' }, resolve) {
      super();
      Object.assign(this, { title, message, choices, icon, resolve });
    }

    static ask(opts) {
      return new Promise((resolve) => new ChoiceDialog(opts, resolve).open());
    }

    render() {
      const esc = TK.esc;
      return `<div role="dialog" class="dialog w-[480px]">
        <div class="p-gutter-xl flex items-start gap-gutter-lg">
          <div class="w-12 h-12 rounded border bg-limestone border-granite text-bronze flex items-center justify-center shrink-0"><i data-lucide="${this.icon}" class="w-6 h-6"></i></div>
          <div class="min-w-0 flex-1"><h1 class="dialog-title mb-gutter-xs">${esc(this.title)}</h1>
            <p class="text-body-md text-ink leading-relaxed mb-gutter-md">${esc(this.message)}</p>
            <div class="space-y-2">${this.choices.map((c) => `<button type="button" class="choice-btn" data-choice="${esc(c.value)}"><b>${esc(c.label)}</b>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</button>`).join('')}</div>
          </div>
        </div>
        <footer class="dialog-foot justify-end"><button type="button" class="btn-secondary" data-no>Cancel</button></footer></div>`;
    }

    bind() {
      this.el.querySelectorAll('[data-choice]').forEach((b) => { b.onclick = () => this.finish(b.dataset.choice); });
      this.$('[data-no]').onclick = () => this.finish(null);
    }

    finish(v) {
      this.answered = true;
      this.close();
      this.resolve(v);
    }

    onClose() {
      if (!this.answered) this.resolve(null);
    }
  }

  Object.assign(TK, { Singlish, LegacyFonts, SinglishTyping, OldFontConverter, ChoiceDialog });
})();
