/* DictationBar — TEKTON's own dictation for the Documents editor.
 * Speak in Sinhala, Tamil, English or any listed language; each phrase is recognised
 * (Google speech, in Python) and typed at the cursor as its own undo step.
 * Windows voice typing (Win+H) stays available for languages Windows supports.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { $, esc, api } = TK;

  class DictationBar {
    constructor(view) {
      this.view = view;
      this.bar = $('#dc-dictation');
      this.lang = $('#dc-dict-lang');
      this.status = $('#dc-dict-status');
      this.level = $('#dc-dict-level');
      this.languages = [];
      this.last = 'si-LK';
      this.on = false;
      this.session = 0;
      $('#dc-dict-stop').addEventListener('click', () => this.stop());
      this.lang.addEventListener('change', () => this.start(this.lang.value));
      document.addEventListener('keydown', (e) => { if (this.on && e.key === 'Escape' && !TK.Dialog.top()) this.stop(); });
    }

    async load() {
      if (this.languages.length) return;
      const res = await api.dictation_languages();
      this.languages = res.languages;
      this.last = res.last || 'si-LK';
      this.lang.innerHTML = this.languages.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('');
    }

    name(code) {
      const l = this.languages.find((x) => x.code === code);
      return l ? l.name : code;
    }

    /** Ribbon drop-down: languages (✓ on the current one) + Windows voice typing. */
    async menuHtml() {
      await this.load();
      return TK.RibbonMenu.list([
        ...this.languages.map((l) => ({ value: l.code, label: l.name, icon: l.code === this.last ? 'check' : null })),
        '-',
        { value: 'windows', label: 'Windows voice typing (Win+H)', icon: 'monitor' },
      ]);
    }

    toggle() {
      return this.on ? this.stop() : this.start(this.last);
    }

    async start(code) {
      await this.load();
      this.last = code;
      this.lang.value = code;
      this.view.keeper.capture();
      const res = await api.dictation_start(code);
      if (!res || res.error) {
        this.hide();
        return TK.ConfirmDialog.alert('Dictation', res ? res.error : 'Could not start', 'warn', 'mic-off');
      }
      this.session = Math.max(this.session, res.session || 0);
      this.on = true;
      this.bar.hidden = false;
      this.bar.classList.remove('is-hearing', 'is-working');
      this.say(`Starting the microphone — ${this.name(code)}`);
      $('[data-act="dc-dictate"]').classList.add('is-on');
      this.view.el.editor.focus({ preventScroll: true });
      this.view.keeper.restore();
      return true;
    }

    async stop() {
      this.on = false;
      this.say('Stopping…');
      await api.dictation_stop();
      this.hide();
    }

    hide() {
      this.on = false;
      this.bar.hidden = true;
      $('[data-act="dc-dictate"]')?.classList.remove('is-on');
    }

    say(t) {
      this.status.textContent = t;
    }

    /** Events from Python (EventBus kind "dictation"). */
    onEvent(e) {
      if ((e.session || 0) < this.session) return;            // from a session that was restarted
      this.session = Math.max(this.session, e.session || 0);
      switch (e.state) {
        case 'listening':
          this.say(`Listening in ${this.name(e.lang || this.last)} — speak, then pause`);
          break;
        case 'level':
          this.level.style.width = `${Math.round(Math.min(1, e.level * 2.2) * 100)}%`;
          break;
        case 'hearing':
          this.bar.classList.add('is-hearing');
          this.say('Hearing you…');
          break;
        case 'recognizing':
          this.bar.classList.remove('is-hearing');
          this.bar.classList.add('is-working');
          this.say('Writing it down…');
          break;
        case 'text':
          this.bar.classList.remove('is-working');
          this.view.insertDictated(e.text);
          this.say(`Typed: ${e.text.length > 60 ? `${e.text.slice(0, 60)}…` : e.text}`);
          break;
        case 'nomatch':
          this.bar.classList.remove('is-working');
          this.say("Didn't catch that — please say it again");
          break;
        case 'error':
          this.hide();
          TK.ConfirmDialog.alert('Dictation stopped', e.message || 'Unknown error', 'warn', 'mic-off');
          break;
        case 'stopped':
          if (this.on) this.hide();
          break;
        default: break;
      }
    }
  }

  TK.DictationBar = DictationBar;
})();
