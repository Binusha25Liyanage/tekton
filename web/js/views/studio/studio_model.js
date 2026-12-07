/* PDF Studio document model.
 *   StudioPage      one page: source page (or blank), extra rotation, objects
 *   StudioDocument  ordered pages + file name / save path / dirty flag
 *   History         undo / redo (snapshots of the page list — Memento pattern)
 */
(() => {
  'use strict';
  const TK = window.TK;

  let NEXT_UID = 1;

  class StudioPage {
    static A4 = { w: 595.28, h: 841.89 };

    constructor({ src = null, index = 0, rotate = 0, w = StudioPage.A4.w, h = StudioPage.A4.h, objects = [] } = {}) {
      Object.assign(this, { src, index, rotate, w, h });
      this.objects = objects.map((o) => (o instanceof TK.Annotation ? o : TK.Annotation.from(o)));
      this.uid = NEXT_UID++;
    }

    static blank(w = StudioPage.A4.w, h = StudioPage.A4.h) {
      return new StudioPage({ src: null, w, h });
    }

    get isBlank() { return !this.src; }
    get turned() { return this.rotate % 180 !== 0; }
    /** size as displayed (after the extra rotation) */
    get dispW() { return this.turned ? this.h : this.w; }
    get dispH() { return this.turned ? this.w : this.h; }

    rotateBy(dir) {
      const W = this.dispW, H = this.dispH;
      this.objects.forEach((o) => o.rotateWithPage(dir, W, H));
      this.rotate = (this.rotate + dir * 90 + 360) % 360;
    }

    find(oid) {
      return this.objects.find((o) => o.id === +oid);
    }

    remove(obj) {
      this.objects = this.objects.filter((o) => o !== obj);
    }

    toJSON() {
      return { src: this.src, index: this.index, rotate: this.rotate, w: this.w, h: this.h,
        objects: this.objects.map((o) => o.toJSON()) };
    }

    clone(keepUid = true) {
      const p = new StudioPage({ ...this, objects: this.objects.map((o) => o.clone()) });
      if (keepUid) p.uid = this.uid;
      return p;
    }
  }

  class StudioDocument {
    constructor({ name = 'Untitled.pdf', path = null, pages = [] } = {}) {
      this.name = name;
      this.sourcePath = path;     // file it was opened from
      this.savePath = null;       // where Save writes (set after the first Save As)
      this.pages = pages.map((p) => (p instanceof StudioPage ? p : new StudioPage(p)));
      this.dirty = false;
    }

    static blank() {
      return new StudioDocument({ name: 'Untitled.pdf', pages: [StudioPage.blank()] });
    }

    pageIndex(uid) {
      return this.pages.findIndex((p) => p.uid === +uid);
    }

    page(uid) {
      return this.pages.find((p) => p.uid === +uid);
    }

    get objectCount() {
      return this.pages.reduce((n, p) => n + p.objects.length, 0);
    }

    toJSON() {
      return this.pages.map((p) => p.toJSON());
    }

    snapshot() {
      return this.pages.map((p) => p.clone(true));
    }

    restore(snap) {
      this.pages = snap.map((p) => p.clone(true));
    }
  }

  class History {
    constructor(doc, limit = 80) {
      this.doc = doc;
      this.limit = limit;
      this.undoStack = [];
      this.redoStack = [];
    }

    /** Call BEFORE every change. */
    checkpoint() {
      this.undoStack.push(this.doc.snapshot());
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.redoStack = [];
      this.doc.dirty = true;
    }

    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }

    undo() {
      if (!this.canUndo) return false;
      this.redoStack.push(this.doc.snapshot());
      this.doc.restore(this.undoStack.pop());
      this.doc.dirty = true;
      return true;
    }

    redo() {
      if (!this.canRedo) return false;
      this.undoStack.push(this.doc.snapshot());
      this.doc.restore(this.redoStack.pop());
      this.doc.dirty = true;
      return true;
    }
  }

  Object.assign(TK, { StudioPage, StudioDocument, History });
})();
