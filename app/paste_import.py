"""
Combine files into a document — the engine behind "Arrange pasted items" in Documents.

    ClipboardFiles   files copied in File Explorer (CF_HDROP), folders expanded
    ItemImporter     one file -> a description (for the order pop-up, with a thumbnail)
                     and -> editor HTML (pictures, PDF with tables, Word, Excel/CSV tables,
                     PowerPoint slides as pictures, text)
"""
import base64
import csv
import html as html_lib
import io
import os
import re
from datetime import date, datetime

from core.documents import PDFIUM_LOCK

IMAGE = (".png", ".jpg", ".jpeg", ".jfif", ".gif", ".bmp", ".tif", ".tiff", ".webp")
KINDS = {
    "image": (IMAGE, "Picture"),
    "pdf": ((".pdf",), "PDF"),
    "word": ((".docx", ".doc", ".rtf", ".odt"), "Word document"),
    "excel": ((".xlsx", ".xlsm", ".xls"), "Excel workbook"),
    "csv": ((".csv",), "CSV table"),
    "powerpoint": ((".pptx", ".ppt"), "PowerPoint"),
    "text": ((".txt", ".md", ".log"), "Text file"),
}
MAX_ITEMS = 200
MAX_PICTURE_PX = 2000          # pictures larger than this are scaled down (keeps the editor fast)
MAX_TABLE_ROWS = 2000


def kind_of(path):
    ext = os.path.splitext(path)[1].lower()
    for kind, (exts, _label) in KINDS.items():
        if ext in exts:
            return kind
    return None


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def data_url(img, quality=88):
    """Pillow image -> data URL (JPEG when there is no transparency, otherwise PNG)."""
    buf = io.BytesIO()
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        img.convert("RGBA").save(buf, "PNG", optimize=True)
        mime = "image/png"
    else:
        img.convert("RGB").save(buf, "JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
    return f"data:{mime};base64,{base64.b64encode(buf.getvalue()).decode()}"


# =====================================================================
class ClipboardFiles:
    """Paths of files copied in File Explorer (Ctrl+C on files)."""

    @staticmethod
    def read():
        try:
            import win32clipboard
            import win32con
        except ImportError:
            return []
        try:
            win32clipboard.OpenClipboard()
            try:
                if not win32clipboard.IsClipboardFormatAvailable(win32con.CF_HDROP):
                    return []
                paths = list(win32clipboard.GetClipboardData(win32con.CF_HDROP))
            finally:
                win32clipboard.CloseClipboard()
        except Exception:
            return []
        return ClipboardFiles.expand(paths)

    @staticmethod
    def expand(paths):
        """Folders are replaced by the files inside them (sorted by name, like File Explorer)."""
        out = []
        for p in paths:
            if os.path.isdir(p):
                for root, dirs, files in os.walk(p):
                    dirs.sort(key=natural_key)
                    out += [os.path.join(root, f) for f in sorted(files, key=natural_key)]
            elif os.path.isfile(p):
                out.append(p)
        return out[:MAX_ITEMS]


# =====================================================================
class ItemImporter:
    """Turns one file into editor HTML. Options (from the pop-up):
        picture: 'fit' (page width) | 'original' (natural size, never wider than the page) | 'half'
        max_px:  text width of the page in CSS pixels
        heading: True -> the file name is added as a heading above the item
    """

    def __init__(self, word_reader=None, word_automation=None, pdf_converter=None, document_factory=None):
        # injected so the importer can be tested without Word / without the rest of the app
        self.word_reader = word_reader
        self.word_automation = word_automation
        self.pdf_converter = pdf_converter
        self.document_factory = document_factory

    # ---------------- the order pop-up ----------------
    def describe(self, path, idx):
        kind = kind_of(path)
        name = os.path.basename(path)
        try:
            size = os.path.getsize(path)
        except OSError:
            size = 0
        item = {"id": idx, "path": path, "name": name, "kind": kind or "other",
                "label": KINDS[kind][1] if kind else "Not supported", "size": size,
                "ok": kind is not None, "thumb": None, "detail": ""}
        if not kind:
            item["reason"] = f"{os.path.splitext(name)[1] or 'This file type'} cannot be combined into a document"
            return item
        try:
            if kind == "image":
                from PIL import Image, ImageOps
                with Image.open(path) as im:
                    item["detail"] = f"{im.width} × {im.height}px"
                    im = ImageOps.exif_transpose(im)
                    im.thumbnail((160, 160))
                    item["thumb"] = data_url(im, 80)
            elif kind == "pdf":
                import pypdfium2 as pdfium
                with PDFIUM_LOCK:
                    pdf = pdfium.PdfDocument(path)
                    try:
                        n = len(pdf)
                        item["detail"] = f"{n} page{'s' if n != 1 else ''}"
                        page = pdf[0]
                        scale = 160 / max(page.get_width(), page.get_height())
                        item["thumb"] = data_url(page.render(scale=scale).to_pil(), 80)
                    finally:
                        pdf.close()
        except Exception as e:                        # a broken file still shows, marked
            item["detail"] = f"cannot read: {e}"
        return item

    # ---------------- editor HTML ----------------
    def to_html(self, path, opts=None):
        opts = opts or {}
        kind = kind_of(path)
        if not kind:
            raise ValueError(f"{os.path.basename(path)}: this file type cannot be combined")
        warnings = []
        body = getattr(self, f"_{kind}")(path, opts, warnings)
        if opts.get("heading"):
            stem = os.path.splitext(os.path.basename(path))[0]
            body = f"<h2>{html_lib.escape(stem)}</h2>{body}"
        return {"html": body, "kind": kind, "warnings": warnings}

    # pictures -------------------------------------------------------
    def _picture_html(self, img, opts, caption=None):
        from PIL import ImageOps
        img = ImageOps.exif_transpose(img)
        if max(img.size) > MAX_PICTURE_PX:
            img.thumbnail((MAX_PICTURE_PX, MAX_PICTURE_PX))
        max_px = int(opts.get("max_px") or 640)
        mode = opts.get("picture", "fit")
        width = {"fit": max_px, "half": max_px // 2 - 6}.get(mode, min(img.width, max_px))
        tag = f'<img src="{data_url(img)}" style="width:{max(40, width)}px">'
        align = "" if mode == "half" else ' style="text-align:center"'
        return f"<p{align}>{tag}</p>"

    def _image(self, path, opts, warnings):
        from PIL import Image
        with Image.open(path) as im:
            im.load()
            if getattr(im, "n_frames", 1) > 1:
                warnings.append(f"{os.path.basename(path)}: only the first frame is used")
            return self._picture_html(im.copy(), opts)

    # documents ------------------------------------------------------
    def _pdf(self, path, opts, warnings):
        res = self.pdf_converter(path).convert()
        warnings += [f"{os.path.basename(path)}: {w}" for w in res.warnings]
        return res.html

    def _word(self, path, opts, warnings):
        base = path
        if not path.lower().endswith(".docx"):
            base = self.word_automation.to_docx(path)          # .doc / .rtf / .odt via Microsoft Word
        return self.word_reader(base).to_html()

    def _text(self, path, opts, warnings):
        text = self._read_text(path)
        return "".join(f"<p>{html_lib.escape(ln) or '<br>'}</p>" for ln in text.splitlines()) or "<p><br></p>"

    @staticmethod
    def _read_text(path):
        raw = open(path, "rb").read()
        for enc in ("utf-8-sig", "utf-16", "cp1252"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", "replace")

    # tables ---------------------------------------------------------
    @staticmethod
    def _table(rows, styles=None, warnings=None, name=""):
        """rows: list of lists of display strings; styles[(r, c)] = css."""
        rows = [r for r in rows]
        if len(rows) > MAX_TABLE_ROWS:
            if warnings is not None:
                warnings.append(f"{name}: only the first {MAX_TABLE_ROWS} rows were added")
            rows = rows[:MAX_TABLE_ROWS]
        if not rows:
            return "<p><br></p>"
        width = max(len(r) for r in rows)
        out = ['<table class="doc-table"><tbody>']
        for ri, r in enumerate(rows):
            tag = "th" if ri == 0 else "td"
            cells = []
            for ci in range(width):
                v = r[ci] if ci < len(r) else ""
                css = (styles or {}).get((ri, ci))
                st = f' style="{css}"' if css else ""
                cells.append(f"<{tag}{st}>{html_lib.escape(v) if v else '<br>'}</{tag}>")
            out.append("<tr>" + "".join(cells) + "</tr>")
        out.append("</tbody></table><p><br></p>")
        return "".join(out)

    def _csv(self, path, opts, warnings):
        text = self._read_text(path)
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = list(csv.reader(io.StringIO(text), dialect))
        return self._table(rows, warnings=warnings, name=os.path.basename(path))

    @staticmethod
    def _cell_text(v, number_format=""):
        """The value as Excel would show it (common number formats: decimals, thousands, %)."""
        if v is None:
            return ""
        if isinstance(v, datetime):
            return v.strftime("%Y-%m-%d %H:%M") if (v.hour or v.minute) else v.strftime("%Y-%m-%d")
        if isinstance(v, date):
            return v.strftime("%Y-%m-%d")
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            return str(v)
        fmt = (number_format or "General").split(";")[0]
        m = re.search(r"\.([0#]+)", fmt)
        decimals = len(m.group(1)) if m else (0 if re.search(r"[0#]", fmt) else None)
        if "%" in fmt:
            return f"{v * 100:.{decimals or 0}f}%"
        if decimals is None:                                  # General
            return str(int(v)) if float(v).is_integer() else f"{v:.10g}"
        from decimal import Decimal, ROUND_HALF_UP                # Excel rounds 0.5 up (Python rounds to even)
        q = Decimal(str(v)).quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_HALF_UP)
        return f"{q:{',' if ',' in fmt else ''}.{decimals}f}"

    def _excel(self, path, opts, warnings):
        if path.lower().endswith(".xls"):                   # old format: Excel exports a PDF, tables read from it
            pdf = self.document_factory.create(path).convert()
            return self._pdf(pdf, opts, warnings)
        try:
            import openpyxl
        except ImportError:
            raise RuntimeError("Excel files need the 'openpyxl' package:\n    .venv\\Scripts\\pip install openpyxl") from None
        wb = openpyxl.load_workbook(path, data_only=True, read_only=False)
        parts = []
        sheets = [ws for ws in wb.worksheets if ws.sheet_state == "visible"]
        for ws in sheets:
            rows, styles = [], {}
            max_r, max_c = 0, 0
            for row in ws.iter_rows():                        # used range, trailing blanks trimmed
                for c in row:
                    if c.value not in (None, ""):
                        max_r, max_c = max(max_r, c.row), max(max_c, c.column)
            for r_i, row in enumerate(ws.iter_rows(min_row=1, max_row=max_r, max_col=max_c)):
                vals = []
                for c_i, c in enumerate(row):
                    vals.append(self._cell_text(c.value, c.number_format))
                    css = []
                    if c.font is not None and c.font.bold:
                        css.append("font-weight:bold")
                    fill = c.fill
                    if fill is not None and fill.fill_type == "solid":
                        rgb = getattr(fill.fgColor, "rgb", None)
                        if isinstance(rgb, str) and len(rgb) == 8 and rgb[:2] != "00":
                            css.append(f"background-color:#{rgb[2:]}")
                    if css:
                        styles[(r_i, c_i)] = ";".join(css)
                rows.append(vals)
            if len(sheets) > 1:
                parts.append(f"<h3>{html_lib.escape(ws.title)}</h3>")
            parts.append(self._table(rows, styles, warnings, f"{os.path.basename(path)} › {ws.title}"))
        wb.close()
        return "".join(parts) or "<p><br></p>"

    def _powerpoint(self, path, opts, warnings):
        """Slides become pictures (keeps the design exactly), one after another."""
        import pypdfium2 as pdfium
        pdf_path = self.document_factory.create(path).convert()     # PowerPoint exports a PDF
        parts = []
        with PDFIUM_LOCK:
            pdf = pdfium.PdfDocument(pdf_path)
            try:
                for i in range(len(pdf)):
                    img = pdf[i].render(scale=150 / 72).to_pil()
                    parts.append(self._picture_html(img, {**opts, "picture": "fit"}))
            finally:
                pdf.close()
        return "".join(parts)
