/* ActivityLog — the dark console under the print queue. */
(() => {
  'use strict';
  const TK = window.TK;

  class ActivityLog {
    static MAX_LINES = 3000;

    constructor(el) {
      this.el = el;
      this.lines = [];
      this.big = false;
    }

    append({ ts, level, msg }) {
      const box = this.el;
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      const div = document.createElement('div');
      div.className = 'log-line';
      div.innerHTML = `<span class="text-light-outline-variant">${TK.esc(ts)}</span> <span class="tag-${TK.esc(level)}">[${TK.esc(level)}]</span> <span class="msg-${TK.esc(level)}">${TK.esc(msg)}</span>`;
      box.appendChild(div);
      this.lines.push(`${ts}  ${level.padEnd(5)}  ${msg}`);
      while (box.childElementCount > ActivityLog.MAX_LINES) {
        box.firstElementChild.remove();
        this.lines.shift();
      }
      if (nearBottom) box.scrollTop = box.scrollHeight;
    }

    text() {
      return this.lines.join('\n');
    }

    clear() {
      this.el.innerHTML = '';
      this.lines = [];
    }

    toggleSize() {
      this.big = !this.big;
      this.el.classList.toggle('h-44', !this.big);
      this.el.classList.toggle('h-96', this.big);
    }
  }

  TK.ActivityLog = ActivityLog;
})();
