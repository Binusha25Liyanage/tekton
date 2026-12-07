/* PDF Studio objects placed on pages.
 *
 *   Annotation (base: position, move, select, serialise, rotate-with-page)
 *    ├─ TextAnnotation    typed text (font, size, colour, bold, italic, align)
 *    ├─ ImageAnnotation   pictures, logos, signatures (keeps aspect ratio)
 *    ├─ BoxAnnotation     highlight | rect | whiteout
 *    └─ InkAnnotation     free-hand pen strokes
 *
 * Coordinates are PDF points on the page as displayed, origin top-left.
 * Python (app/studio.py → PdfWriterJob) stamps exactly these values into the PDF.
 */
(() => {
  'use strict';
  const TK = window.TK;
  const { esc } = TK;

  let NEXT_ID = 1;

  class Annotation {
    static TYPES = {};
    static FIELDS = ['type', 'x', 'y', 'w', 'h'];

    static register(cls, ...types) {
      types.forEach((t) => { Annotation.TYPES[t] = cls; });
    }

    static from(data) {
      const Cls = Annotation.TYPES[data.type];
      if (!Cls) throw new Error(`Unknown object type ${data.type}`);
      return new Cls(data);
    }

    constructor(data) {
      for (const f of this.constructor.FIELDS) if (data[f] !== undefined) this[f] = data[f];
      this.id = NEXT_ID++;
    }

    get resizable() { return true; }
    get keepAspect() { return false; }
    get label() { return 'Object'; }

    toJSON() {
      const o = {};
      for (const f of this.constructor.FIELDS) o[f] = this[f];
      return o;
    }

    clone() {
      return Annotation.from(JSON.parse(JSON.stringify(this.toJSON())));
    }

    bounds() {
      return { x: this.x, y: this.y, w: this.w, h: this.h };
    }

    moveBy(dx, dy) {
      this.x += dx;
      this.y += dy;
    }

    resizeTo(w, h) {
      if (this.keepAspect) {
        const r = this.h / this.w;
        h = w * r;
      }
      this.w = Math.max(4, w);
      this.h = Math.max(4, h);
    }

    /** Page turned 90°: dir = +1 clockwise / -1 counter-clockwise; W,H = page size BEFORE turning. */
    rotateWithPage(dir, W, H) {
      // default: keep the object upright, move its centre
      const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
      const [nx, ny] = dir > 0 ? [H - cy, cx] : [cy, W - cx];
      this.x = nx - this.w / 2;
      this.y = ny - this.h / 2;
    }

    // ---------- DOM ----------
    createElement(scale) {
      const el = document.createElement('div');
      el.className = `annot annot-${this.type}`;
      el.dataset.oid = this.id;
      this.paint(el, scale);
      return el;
    }

    place(el, scale) {
      const b = this.bounds();
      Object.assign(el.style, {
        left: `${b.x * scale}px`, top: `${b.y * scale}px`, width: `${b.w * scale}px`, height: `${b.h * scale}px`,
      });
    }

    /** Subclasses draw their content; base just positions. */
    paint(el, scale) {
      this.place(el, scale);
    }
  }

  // =====================================================================
  class TextAnnotation extends Annotation {
    static FIELDS = [...Annotation.FIELDS, 'text', 'font', 'size', 'color', 'bold', 'italic', 'align'];
    static CSS_FONTS = {
      Helvetica: 'Arial, Helvetica, sans-serif',
      Times: '"Times New Roman", Times, serif',
      Courier: '"Courier New", Courier, monospace',
    };

    constructor(d) {
      super({ text: '', font: 'Helvetica', size: 14, color: '#1F1C1A', bold: false, italic: false, align: 'left', w: 10, h: 10, ...d });
    }

    get resizable() { return false; }
    get label() { return 'Text'; }

    paint(el, scale) {
      Object.assign(el.style, {
        fontFamily: TextAnnotation.CSS_FONTS[this.font] || TextAnnotation.CSS_FONTS.Helvetica,
        fontSize: `${this.size * scale}px`, lineHeight: '1.2', color: this.color,
        fontWeight: this.bold ? '700' : '400', fontStyle: this.italic ? 'italic' : 'normal',
        textAlign: this.align, whiteSpace: 'pre', left: `${this.x * scale}px`, top: `${this.y * scale}px`,
        width: 'auto', height: 'auto', minWidth: `${6 * scale}px`, minHeight: `${this.size * 1.2 * scale}px`,
      });
      if (!el.isContentEditable) el.textContent = this.text;
    }

    /** Text boxes size themselves to their content. */
    measure(el, scale) {
      this.w = Math.max(6, el.offsetWidth / scale);
      this.h = Math.max(this.size * 1.2, el.offsetHeight / scale);
    }
  }

  // =====================================================================
  class ImageAnnotation extends Annotation {
    static FIELDS = [...Annotation.FIELDS, 'url', 'name'];

    get keepAspect() { return true; }
    get label() { return this.name === 'signature' ? 'Signature' : 'Image'; }

    paint(el, scale) {
      this.place(el, scale);
      if (!el.firstElementChild) el.innerHTML = `<img src="${this.url}" alt="" draggable="false" class="w-full h-full pointer-events-none select-none">`;
    }
  }

  // =====================================================================
  class BoxAnnotation extends Annotation {
    static FIELDS = [...Annotation.FIELDS, 'color', 'stroke', 'opacity'];
    static DEFAULTS = {
      highlight: { color: '#FFE14D', opacity: 0.35 },
      rect: { color: '#A4442F', stroke: 2 },
      whiteout: {},
    };

    constructor(d) {
      super({ ...BoxAnnotation.DEFAULTS[d.type], ...d });
    }

    get label() { return { highlight: 'Highlight', rect: 'Rectangle', whiteout: 'White-out' }[this.type]; }

    rotateWithPage(dir, W, H) {
      const { x, y, w, h } = this;
      if (dir > 0) { this.x = H - (y + h); this.y = x; } else { this.x = y; this.y = W - (x + w); }
      this.w = h;
      this.h = w;
    }

    paint(el, scale) {
      this.place(el, scale);
      if (this.type === 'highlight') {
        el.style.background = this.color;
        el.style.opacity = this.opacity;
      } else if (this.type === 'rect') {
        el.style.border = `${Math.max(1, this.stroke * scale)}px solid ${this.color}`;
      } else {
        el.style.background = '#FFFFFF';
      }
    }
  }

  // =====================================================================
  class InkAnnotation extends Annotation {
    static FIELDS = ['type', 'points', 'color', 'stroke'];

    constructor(d) {
      super({ color: '#1F1C1A', stroke: 2, points: [], ...d });
    }

    get resizable() { return false; }
    get label() { return 'Pen'; }

    bounds() {
      const xs = this.points.map((p) => p[0]), ys = this.points.map((p) => p[1]);
      const pad = this.stroke;
      const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
      return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad };
    }

    moveBy(dx, dy) {
      this.points = this.points.map(([x, y]) => [x + dx, y + dy]);
    }

    rotateWithPage(dir, W, H) {
      this.points = this.points.map(([x, y]) => (dir > 0 ? [H - y, x] : [y, W - x]));
    }

    paint(el, scale) {
      this.place(el, scale);
      const b = this.bounds();
      const d = this.points.map(([x, y], i) => `${i ? 'L' : 'M'}${((x - b.x) * scale).toFixed(1)} ${((y - b.y) * scale).toFixed(1)}`).join(' ');
      el.innerHTML = `<svg width="100%" height="100%" class="overflow-visible pointer-events-none"><path d="${d}" fill="none" stroke="${esc(this.color)}" stroke-width="${this.stroke * scale}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
  }

  Annotation.register(TextAnnotation, 'text');
  Annotation.register(ImageAnnotation, 'image');
  Annotation.register(BoxAnnotation, 'highlight', 'rect', 'whiteout');
  Annotation.register(InkAnnotation, 'ink');

  Object.assign(TK, { Annotation, TextAnnotation, ImageAnnotation, BoxAnnotation, InkAnnotation });
})();
