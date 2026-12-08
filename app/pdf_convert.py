"""
Phase 3 — PDF → Word (editable).

    PdfToWordConverter   reads a PDF with pdfplumber and rebuilds it as editor HTML:
                         tables (ruled grids) → real tables, text → paragraphs with runs
                         (font, size, bold, italic, colour), headings, alignment, indents,
                         images, page breaks, page size + margins.
    LineBuilder          groups words into lines and lines into paragraphs
    ConversionResult     html + page setup + statistics + warnings

The HTML is the same format the Documents editor uses, so the result opens straight in
the editor and saves to .docx with DocxWriter.

Limits: scanned PDFs (pictures of text) have no text to read (no OCR); multi-column
layouts become a single column; tables are detected from their ruling lines.
"""
import base64
import html as html_lib
import io
import re
import statistics
from dataclasses import dataclass, field

from core.documents import PDFIUM_LOCK

PT_TO_PX = 96 / 72
PT_TO_MM = 25.4 / 72

FONT_ALIASES = {
    "helvetica": "Arial", "arialmt": "Arial", "arial": "Arial", "timesnewromanpsmt": "Times New Roman",
    "times": "Times New Roman", "timesnewroman": "Times New Roman", "times-roman": "Times New Roman",
    "couriernewpsmt": "Courier New", "courier": "Courier New", "couriernew": "Courier New",
    "calibri": "Calibri", "cambria": "Cambria", "verdana": "Verdana", "tahoma": "Tahoma", "georgia": "Georgia",
    "segoeui": "Segoe UI", "iskoolapota": "Iskoola Pota", "nirmalaui": "Nirmala UI", "dejavusans": "Arial",
}


def clean_font(fontname):
    """'ABCDEF+Calibri-BoldItalic' -> ('Calibri', bold, italic)."""
    name = (fontname or "").split("+")[-1]
    low = name.lower()
    bold = any(k in low for k in ("bold", "black", "heavy", "semibold", "demi"))
    italic = any(k in low for k in ("italic", "oblique"))
    base = re.split(r"[-,]", name)[0]
    base = re.sub(r"(PSMT|MT|PS)$", "", base)
    family = FONT_ALIASES.get(base.lower().replace(" ", ""), re.sub(r"(?<=[a-z])(?=[A-Z])", " ", base))
    return family or "Arial", bold, italic


def color_hex(c):
    """pdfplumber colour (gray / rgb / cmyk tuple, 0..1) -> 'RRGGBB' or None for black/none."""
    if c is None:
        return None
    if isinstance(c, (int, float)):
        c = (c,)
    try:
        c = tuple(float(x) for x in c)
    except (TypeError, ValueError):
        return None
    if len(c) == 1:
        r = g = b = c[0]
    elif len(c) == 3:
        r, g, b = c
    elif len(c) == 4:
        cc, m, y, k = c
        r, g, b = (1 - cc) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)
    else:
        return None
    hx = "".join(f"{max(0, min(255, round(v * 255))):02X}" for v in (r, g, b))
    return None if hx in ("000000",) else hx


@dataclass
class Line:
    words: list
    top: float
    bottom: float
    x0: float
    x1: float

    @property
    def size(self):
        return statistics.median(w["size"] for w in self.words)

    @property
    def text(self):
        return " ".join(w["text"] for w in self.words)


@dataclass
class Block:
    kind: str               # "para" | "table" | "image"
    top: float
    html: str


@dataclass
class ConversionResult:
    html: str
    page: dict
    pages: int = 0
    tables: int = 0
    images: int = 0
    warnings: list = field(default_factory=list)


class LineBuilder:
    """Words → lines → paragraphs, with run styling."""

    def __init__(self, body_size, content_x0, content_x1):
        self.body = body_size
        self.cx0, self.cx1 = content_x0, content_x1
        self.width = max(1, content_x1 - content_x0)

    @staticmethod
    def lines(words, tol=2.5):
        words = sorted(words, key=lambda w: (round(w["top"]), w["x0"]))
        out = []
        for w in words:
            if out and abs(w["top"] - out[-1].top) <= tol:
                ln = out[-1]
                ln.words.append(w)
                ln.bottom = max(ln.bottom, w["bottom"])
                ln.x0, ln.x1 = min(ln.x0, w["x0"]), max(ln.x1, w["x1"])
            else:
                out.append(Line([w], w["top"], w["bottom"], w["x0"], w["x1"]))
        for ln in out:
            ln.words.sort(key=lambda w: w["x0"])
        return out

    def align(self, ln):
        left_gap, right_gap = ln.x0 - self.cx0, self.cx1 - ln.x1
        if ln.x1 - ln.x0 < self.width * 0.85 and left_gap > 24 and right_gap > 24 and abs(left_gap - right_gap) < 18:
            return "center"
        if left_gap > self.width * 0.35 and right_gap < 12:
            return "right"
        return "left"

    def paragraphs(self, lines):
        """Group consecutive lines into paragraphs."""
        paras = []
        for ln in lines:
            if paras:
                prev = paras[-1][-1]
                gap = ln.top - prev.bottom
                same_size = abs(ln.size - prev.size) < 0.6
                same_align = self.align(ln) == self.align(prev) or self.align(ln) == "left" == self.align(paras[-1][0])
                close = gap < max(3.5, prev.size * 0.55)
                if close and same_size and same_align and abs(ln.x0 - paras[-1][0].x0) < 30:
                    paras[-1].append(ln)
                    continue
            paras.append([ln])
        return paras

    def tag_for(self, size, bold):
        r = size / self.body if self.body else 1
        if r >= 1.6:
            return "h1"
        if r >= 1.3 or (r >= 1.15 and bold):
            return "h2"
        return "p"

    def paragraph_html(self, lines):
        first = lines[0]
        sizes = [ln.size for ln in lines]
        size = statistics.median(sizes)
        bold_all = all(clean_font(w["fontname"])[1] for ln in lines for w in ln.words)
        tag = self.tag_for(size, bold_all)
        css = []
        al = self.align(first)
        if len(lines) > 1 and al == "left" and all(abs(ln.x1 - self.cx1) < 14 for ln in lines[:-1]):
            al = "justify"
        if al != "left":
            css.append(f"text-align:{al}")
        indent = first.x0 - self.cx0
        if al in ("left", "justify") and indent > 18:
            css.append(f"margin-left:{round(indent * PT_TO_PX)}px")
        parts = []
        for i, ln in enumerate(lines):
            if i:
                prev = lines[i - 1]
                parts.append("<br>" if (prev.x1 - prev.x0) < self.width * 0.7 and al != "justify" else " ")
            parts.append(self.runs(ln.words, heading=tag != "p"))
        attr = f' style="{";".join(css)}"' if css else ""
        return f"<{tag}{attr}>{''.join(parts)}</{tag}>"

    def runs(self, words, heading=False):
        out, cur, cur_key = [], [], None

        def flush():
            if not cur:
                return
            fam, bold, italic, size, col = cur_key
            text = html_lib.escape(" ".join(w["text"] for w in cur))
            css = []
            if not heading:
                if abs(size - self.body) >= 0.75:
                    css.append(f"font-size:{round(size * 2) / 2:g}pt")
                if fam not in ("Arial", "Calibri"):
                    css.append(f"font-family:'{fam}'")
            if col:
                css.append(f"color:#{col}")
            if bold and not heading:
                text = f"<b>{text}</b>"
            if italic:
                text = f"<i>{text}</i>"
            out.append(f'<span style="{";".join(css)}">{text}</span>' if css else text)

        for w in words:
            fam, bold, italic = clean_font(w["fontname"])
            key = (fam, bold, italic, round(w["size"] * 2) / 2, color_hex(w.get("non_stroking_color")))
            if key != cur_key:
                flush()
                out.append(" " if out else "")
                cur, cur_key = [], key
            cur.append(w)
        flush()
        return "".join(out).strip()


class PdfToWordConverter:
    TABLE_SETTINGS = {"vertical_strategy": "lines", "horizontal_strategy": "lines",
                      "snap_tolerance": 3, "join_tolerance": 3, "intersection_tolerance": 4}
    IMAGE_DPI = 150

    def __init__(self, path, page_breaks=True):
        self.path = path
        self.page_breaks = page_breaks

    # ------------------------------------------------------------------
    def convert(self):
        blocks_all, stats = [], {"tables": 0, "images": 0}
        warnings = []
        try:
            import pdfplumber                       # imported here: TEKTON still starts without it
        except ImportError:
            raise RuntimeError("PDF → Word needs the 'pdfplumber' package, which is not installed.\n"
                               "Close TEKTON, then in the project folder run:\n"
                               "    .venv\\Scripts\\pip install pdfplumber") from None
        with pdfplumber.open(self.path) as pdf:
            if not pdf.pages:
                raise ValueError("The PDF has no pages.")
            all_words = []
            for pg in pdf.pages:
                all_words += pg.extract_words(extra_attrs=["fontname", "size"])
            if not all_words:
                raise ValueError("This PDF has no text layer — it is a scanned picture of a document, "
                                 "so there is no text to convert (OCR is not available).")
            body = statistics.median(round(w["size"] * 2) / 2 for w in all_words)
            page_setup = self._page_setup(pdf.pages[0])
            for n, pg in enumerate(pdf.pages):
                if n and self.page_breaks:
                    blocks_all.append('<hr class="page-break">')
                blocks_all += [b.html for b in self._page_blocks(pg, body, stats)]
            if len(pdf.pages) > 1 and self._looks_multicolumn(pdf.pages[0]):
                warnings.append("This PDF seems to use columns — the text was converted into a single column.")
            pages = len(pdf.pages)
        return ConversionResult(html="".join(blocks_all) or "<p><br></p>", page=page_setup, pages=pages,
                                tables=stats["tables"], images=stats["images"], warnings=warnings)

    # ------------------------------------------------------------------
    @staticmethod
    def _page_setup(pg):
        w_mm, h_mm = pg.width * PT_TO_MM, pg.height * PT_TO_MM
        words = pg.extract_words()
        if words:
            left = min(w["x0"] for w in words) * PT_TO_MM
            right = (pg.width - max(w["x1"] for w in words)) * PT_TO_MM
            top = min(w["top"] for w in words) * PT_TO_MM
        else:
            left = right = top = 25.4
        clamp = lambda v: round(max(10.0, min(30.0, v)), 1)
        return {"width_mm": round(w_mm, 1), "height_mm": round(h_mm, 1),
                "margin_left_mm": clamp(left), "margin_right_mm": clamp(right),
                "margin_top_mm": clamp(top), "margin_bottom_mm": clamp(top)}

    @staticmethod
    def _looks_multicolumn(pg):
        words = pg.extract_words()
        if len(words) < 60:
            return False
        mid = pg.width / 2
        crossing = sum(1 for w in words if w["x0"] < mid - 5 < mid + 5 < w["x1"])
        left = sum(1 for w in words if w["x1"] < mid)
        right = sum(1 for w in words if w["x0"] > mid)
        return crossing < len(words) * 0.02 and min(left, right) > len(words) * 0.3

    def _page_blocks(self, pg, body, stats):
        blocks = []
        tables = [t for t in pg.find_tables(self.TABLE_SETTINGS) if len(t.rows) >= 1 and len(t.rows[0].cells) >= 2]
        boxes = [t.bbox for t in tables]

        def inside(w):
            cx, cy = (w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2
            return any(x0 - 1 <= cx <= x1 + 1 and t0 - 1 <= cy <= b1 + 1 for x0, t0, x1, b1 in boxes)

        words = [w for w in pg.extract_words(extra_attrs=["fontname", "size", "non_stroking_color"],
                                             keep_blank_chars=False, use_text_flow=False) if not inside(w)]
        all_words = pg.extract_words()
        cx0 = min((w["x0"] for w in all_words), default=72)
        cx1 = max((w["x1"] for w in all_words), default=pg.width - 72)
        lb = LineBuilder(body, cx0, cx1)
        for para in lb.paragraphs(LineBuilder.lines(words)):
            blocks.append(Block("para", para[0].top, lb.paragraph_html(para)))
        for t in tables:
            blocks.append(Block("table", t.bbox[1], self._table_html(pg, t)))
            stats["tables"] += 1
        for im in self._images(pg, boxes):
            blocks.append(im)
            stats["images"] += 1
        blocks.sort(key=lambda b: b.top)
        return blocks

    def _table_html(self, pg, table):
        rows_html = []
        for r_i, row in enumerate(table.rows):
            cells_html = []
            for c_i, bbox in enumerate(row.cells):
                if bbox is None:                         # merged with the cell on its left
                    continue
                crop = pg.within_bbox(bbox, strict=False)
                words = crop.extract_words(extra_attrs=["fontname", "size", "non_stroking_color"])
                lines = LineBuilder.lines(words)
                bold = bool(words) and all(clean_font(w["fontname"])[1] for w in words)
                text = "<br>".join(html_lib.escape(ln.text) for ln in lines) or "<br>"
                span = 1
                for nxt in row.cells[c_i + 1:]:
                    if nxt is None:
                        span += 1
                    else:
                        break
                tag = "th" if (r_i == 0 and bold) else "td"
                cs = f' colspan="{span}"' if span > 1 else ""
                cells_html.append(f"<{tag}{cs}>{text}</{tag}>")
            rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
        return f'<table class="doc-table"><tbody>{"".join(rows_html)}</tbody></table>'

    def _images(self, pg, table_boxes):
        out = []
        imgs = [i for i in pg.images if (i["x1"] - i["x0"]) > 20 and (i["bottom"] - i["top"]) > 20]
        if not imgs:
            return out
        import pypdfium2 as pdfium
        scale = self.IMAGE_DPI / 72
        with PDFIUM_LOCK:
            doc = pdfium.PdfDocument(self.path)
            try:
                page = doc[pg.page_number - 1]
                full = page.render(scale=scale).to_pil()
                page.close()
            finally:
                doc.close()
        for im in imgs:
            x0, top, x1, bottom = (max(0, im["x0"]), max(0, im["top"]), min(pg.width, im["x1"]), min(pg.height, im["bottom"]))
            if any(bx0 <= x0 and x1 <= bx1 and bt <= top and bottom <= bb for bx0, bt, bx1, bb in table_boxes):
                continue
            crop = full.crop((int(x0 * scale), int(top * scale), int(x1 * scale), int(bottom * scale)))
            buf = io.BytesIO()
            crop.convert("RGB").save(buf, "PNG")
            url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
            w_px = round((x1 - x0) * PT_TO_PX)
            out.append(Block("image", top, f'<p><img src="{url}" style="width:{w_px}px"></p>'))
        return out
