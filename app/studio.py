"""
PDF Studio engine.

The UI keeps the edited document as a list of pages:
    {src: source id or null (blank page), index, rotate (extra 0/90/180/270), w, h, objects: [...]}
Object coordinates are PDF points on the page AS DISPLAYED (after rotation), origin top-left.

    StudioSession   open / merge sources, render pages, search text
    PdfWriterJob    builds the final PDF: copies pages, applies rotation, stamps the objects
"""
import base64
import ctypes
import io
import os
import threading
from collections import OrderedDict

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image

from core.documents import PDFIUM_LOCK
from core.config import IMAGE_EXT


def _data_url_to_image(url):
    head, b64 = url.split(",", 1)
    return Image.open(io.BytesIO(base64.b64decode(b64)))


class StudioSession:
    """Everything the PDF Studio screen needs from Python."""

    CACHE_SIZE = 80

    def __init__(self):
        self.sources = {}           # sid -> path
        self._docs = {}             # sid -> pdfium.PdfDocument (open while in use)
        self._next = 1
        self._cache = OrderedDict() # (sid, idx, rot, scale) -> data url
        self._lock = threading.Lock()
        self.path = None            # the file that was opened (for Save / title)

    # ---------------- sources ----------------
    def _add_source(self, path):
        sid = f"s{self._next}"
        self._next += 1
        with PDFIUM_LOCK:
            self._docs[sid] = pdfium.PdfDocument(path)
        self.sources[sid] = path
        return sid

    def _pages_of(self, sid):
        out = []
        with PDFIUM_LOCK:
            pdf = self._docs[sid]
            for i in range(len(pdf)):
                pg = pdf[i]
                w, h = pg.get_size()            # includes the page's own /Rotate
                pg.close()
                out.append({"src": sid, "index": i, "rotate": 0, "w": round(w, 2), "h": round(h, 2),
                            "objects": []})
        return out

    def close(self):
        with PDFIUM_LOCK:
            for d in self._docs.values():
                try:
                    d.close()
                except Exception:
                    pass
        self._docs.clear()
        self.sources.clear()
        with self._lock:
            self._cache.clear()

    def open(self, path):
        self.close()
        self.path = path
        sid = self._add_source(path)
        return {"name": os.path.basename(path), "path": path, "pages": self._pages_of(sid)}

    def add_pdf(self, path):
        """Merge: returns the pages of another PDF to append."""
        return self._pages_of(self._add_source(path))

    @staticmethod
    def image_info(path):
        """An image file as a data URL + natural size (for image objects / image pages)."""
        with Image.open(path) as im:
            im.load()
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA")
            w, h = im.size
            im.thumbnail((2400, 2400))
            buf = io.BytesIO()
            im.save(buf, "PNG")
        return {"url": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode(),
                "w": w, "h": h, "name": os.path.basename(path)}

    @staticmethod
    def is_image(path):
        return path.lower().endswith(IMAGE_EXT)

    # ---------------- rendering ----------------
    def render(self, sid, index, rotate=0, scale=1.0, thumb=False):
        scale = max(0.1, min(4.0, round(float(scale) * 4) / 4))   # bucket to 0.25 steps
        key = (sid, int(index), int(rotate) % 360, scale, thumb)
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
        with PDFIUM_LOCK:
            pdf = self._docs.get(sid)
            if pdf is None:
                return None
            pg = pdf[int(index)]
            img = pg.render(scale=scale, rotation=int(rotate) % 360).to_pil()
            pg.close()
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "JPEG", quality=72 if thumb else 88)
        url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        with self._lock:
            self._cache[key] = url
            while len(self._cache) > self.CACHE_SIZE:
                self._cache.popitem(last=False)
        return url

    # ---------------- search ----------------
    def search(self, query, pages):
        """Returns [{page: n, rects: [[x, y, w, h], ...]}] in displayed-page coordinates."""
        query = (query or "").strip()
        if not query:
            return []
        results = []
        with PDFIUM_LOCK:
            for n, p in enumerate(pages):
                pdf = self._docs.get(p.get("src"))
                if pdf is None:
                    continue
                pg = pdf[int(p["index"])]
                tp = pg.get_textpage()
                rects = []
                searcher = tp.search(query, match_case=False)
                while True:
                    m = searcher.get_next()
                    if not m:
                        break
                    start, count = m
                    for k in range(tp.count_rects(start, count)):
                        rects.append(self._to_display(pg, tp.get_rect(k), p))
                searcher.close()
                tp.close()
                pg.close()
                if rects:
                    results.append({"page": n, "rects": rects})
        return results

    @staticmethod
    def _to_display(pg, rect, p):
        """PDF page coords -> displayed coords (points, top-left origin), incl. extra rotation."""
        l, b, r, t = rect
        rot = (int(p.get("rotate", 0)) // 90) % 4
        w, h = (p["h"], p["w"]) if rot in (1, 3) else (p["w"], p["h"])
        S = 10  # sub-point precision
        xs, ys = [], []
        dx, dy = ctypes.c_int(), ctypes.c_int()
        for px, py in ((l, b), (r, t), (l, t), (r, b)):
            pdfium_c.FPDF_PageToDevice(pg.raw, 0, 0, int(w * S), int(h * S), rot, px, py, dx, dy)
            xs.append(dx.value / S)
            ys.append(dy.value / S)
        return [round(min(xs), 2), round(min(ys), 2), round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2)]

    # ---------------- save ----------------
    def save(self, pages, out_path):
        PdfWriterJob(self.sources, pages).write(out_path)
        return out_path


class PdfWriterJob:
    """Builds the output PDF with pypdf (pages) + reportlab (stamped objects)."""

    FONTS = {  # family -> (regular, bold, italic, bold-italic, baseline factor)
        "Helvetica": ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique", 0.947),
        "Times": ("Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic", 0.938),
        "Courier": ("Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique", 0.866),
    }

    def __init__(self, sources, pages):
        self.sources = sources
        self.pages = pages

    def write(self, out_path):
        from pypdf import PdfReader, PdfWriter, Transformation

        readers = {}
        for sid, path in self.sources.items():
            with open(path, "rb") as f:                   # read into memory: allows overwriting the source
                readers[sid] = PdfReader(io.BytesIO(f.read()))
        writer = PdfWriter()
        for p in self.pages:
            if p.get("src"):
                src_page = readers[p["src"]].pages[int(p["index"])]
                page = writer.add_page(src_page)
                if int(p.get("rotate", 0)) % 360:
                    page.rotate(int(p["rotate"]) % 360)
                page.transfer_rotation_to_content()       # make 'displayed' orientation the real one
                box = page.cropbox
                llx, lly = float(box.left), float(box.bottom)
                w, h = float(box.width), float(box.height)
            else:
                w, h = float(p["w"]), float(p["h"])
                if int(p.get("rotate", 0)) % 180:
                    w, h = h, w
                page = writer.add_blank_page(width=w, height=h)
                llx = lly = 0.0
            objs = p.get("objects") or []
            if objs:
                overlay = PdfReader(io.BytesIO(self._overlay(objs, w, h))).pages[0]
                page.merge_transformed_page(overlay, Transformation().translate(llx, lly))
        tmp = out_path + ".tmp"
        with open(tmp, "wb") as f:
            writer.write(f)
        os.replace(tmp, out_path)

    # ---------- objects -> one-page PDF ----------
    @staticmethod
    def _rgb(hexcol):
        hexcol = (hexcol or "#000000").lstrip("#")
        return tuple(int(hexcol[i:i + 2], 16) / 255 for i in (0, 2, 4))

    def _overlay(self, objs, w, h):
        from reportlab.pdfgen import canvas
        from reportlab.lib.utils import ImageReader
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=(w, h))
        for o in objs:
            t = o.get("type")
            x, y = float(o.get("x", 0)), float(o.get("y", 0))
            ow, oh = float(o.get("w", 0)), float(o.get("h", 0))
            c.saveState()
            if t == "text":
                fam = self.FONTS.get(o.get("font"), self.FONTS["Helvetica"])
                style = (1 if o.get("bold") else 0) + (2 if o.get("italic") else 0)
                size = float(o.get("size", 12))
                c.setFillColorRGB(*self._rgb(o.get("color")))
                c.setFont(fam[style], size)
                lead = size * 1.2
                for i, line in enumerate(str(o.get("text", "")).split("\n")):
                    base = h - (y + i * lead + fam[4] * size)
                    if o.get("align") == "center":
                        c.drawCentredString(x + ow / 2, base, line)
                    elif o.get("align") == "right":
                        c.drawRightString(x + ow, base, line)
                    else:
                        c.drawString(x, base, line)
            elif t in ("highlight", "rect", "whiteout"):
                if t == "whiteout":
                    c.setFillColorRGB(1, 1, 1)
                    c.rect(x, h - y - oh, ow, oh, stroke=0, fill=1)
                elif t == "highlight":
                    c.setFillColorRGB(*self._rgb(o.get("color", "#FFE14D")))
                    c.setFillAlpha(float(o.get("opacity", 0.35)))
                    c.rect(x, h - y - oh, ow, oh, stroke=0, fill=1)
                else:
                    c.setStrokeColorRGB(*self._rgb(o.get("color", "#A4442F")))
                    c.setLineWidth(float(o.get("stroke", 2)))
                    c.rect(x, h - y - oh, ow, oh, stroke=1, fill=0)
            elif t == "ink":
                pts = o.get("points") or []
                if len(pts) >= 2:
                    c.setStrokeColorRGB(*self._rgb(o.get("color", "#1F1C1A")))
                    c.setLineWidth(float(o.get("stroke", 2)))
                    c.setLineCap(1)
                    c.setLineJoin(1)
                    path = c.beginPath()
                    path.moveTo(pts[0][0], h - pts[0][1])
                    for px, py in pts[1:]:
                        path.lineTo(px, h - py)
                    c.drawPath(path, stroke=1, fill=0)
            elif t == "image" and o.get("url"):
                img = _data_url_to_image(o["url"])
                c.drawImage(ImageReader(img), x, h - y - oh, ow, oh, mask="auto")
            c.restoreState()
        c.showPage()
        c.save()
        return buf.getvalue()
