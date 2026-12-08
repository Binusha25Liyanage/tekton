/* EditorHistory — undo / redo for the Documents editor (Memento pattern).
 *
 * One history for everything: typing (grouped into bursts), ribbon commands, image resizing,
 * table edits, find & replace. Snapshots store the editor HTML + caret position.
 * Pictures are stored once and referenced by a short key, so 100 snapshots of a document
 * with images do not keep 100 copies of the image data in memory.
 */
(() => {
  'use strict';
  const TK = window.TK;

  class Caret {
    /** [start, end] as character offsets from the start of the editor. */
    static get(root) {
      const s = window.getSelection();
      if (!s.rangeCount || !root.contains(s.anchorNode)) return null;
      const r = s.getRangeAt(0);
      const pre = document.createRange();
      pre.selectNodeContents(root);
      pre.setEnd(r.startContainer, r.startOffset);
      const start = pre.toString().length;
      return [start, start + r.toString().length];
    }

    static set(root, pos) {
      if (!pos) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n, acc = 0, startNode = null, startOff = 0, endNode = null, endOff = 0;
      while ((n = walker.nextNode())) {
        const len = n.data.length;
        if (!startNode && acc + len >= pos[0]) { startNode = n; startOff = pos[0] - acc; }
        if (!endNode && acc + len >= pos[1]) { endNode = n; endOff = pos[1] - acc; break; }
        acc += len;
      }
      const r = document.createRange();
      if (startNode) r.setStart(startNode, startOff); else r.setStart(root, root.childNodes.length);
      if (endNode) r.setEnd(endNode, endOff); else r.collapse(true);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
  }

  class EditorHistory {
    static LIMIT = 120;
    static BURST_MS = 600;

    constructor(editor, onRestore) {
      this.editor = editor;
      this.onRestore = onRestore;
      this.undoStack = [];
      this.redoStack = [];
      this.byUrl = new Map();
      this.byKey = new Map();
      this.last = null;
      this.timer = null;
    }

    pack(html) {
      return html.replace(/src="(data:image\/[^"]+)"/g, (m, url) => {
        let k = this.byUrl.get(url);
        if (!k) { k = `tkimg:${this.byUrl.size + 1}`; this.byUrl.set(url, k); this.byKey.set(k, url); }
        return `src="${k}"`;
      });
    }

    unpack(html) {
      return html.replace(/src="(tkimg:\d+)"/g, (m, k) => `src="${this.byKey.get(k) || ''}"`);
    }

    snapshot() {
      return { html: this.pack(this.editor.innerHTML), caret: Caret.get(this.editor) };
    }

    /** Start fresh (document loaded). */
    reset() {
      this.undoStack = [];
      this.redoStack = [];
      this.last = this.snapshot();
    }

    /** Something changed (typing) — group changes into one step per burst. */
    record() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(), EditorHistory.BURST_MS);
    }

    /** Close the current step now (before / after a ribbon command). */
    commit() {
      clearTimeout(this.timer);
      this.timer = null;
      const now = this.snapshot();
      if (this.last && now.html === this.last.html) { this.last.caret = now.caret; return false; }
      if (this.last) {
        this.undoStack.push(this.last);
        if (this.undoStack.length > EditorHistory.LIMIT) this.undoStack.shift();
      }
      this.redoStack = [];
      this.last = now;
      return true;
    }

    get canUndo() { return this.undoStack.length > 0 || this.timer !== null; }
    get canRedo() { return this.redoStack.length > 0; }

    restore(snap) {
      this.editor.innerHTML = this.unpack(snap.html);
      Caret.set(this.editor, snap.caret);
      if (this.onRestore) this.onRestore();
    }

    undo() {
      this.commit();
      if (!this.undoStack.length) return false;
      this.redoStack.push(this.last);
      this.last = this.undoStack.pop();
      this.restore(this.last);
      return true;
    }

    redo() {
      if (!this.redoStack.length) return false;
      this.undoStack.push(this.last);
      this.last = this.redoStack.pop();
      this.restore(this.last);
      return true;
    }
  }

  Object.assign(TK, { Caret, EditorHistory });
})();
