"""
Document model — one class per file type.

    BaseDocument (abstract)
     ├─ PdfDocument
     │    └─ OfficeDocument (abstract: converts itself to PDF first — Template Method)
     │         ├─ WordDocument
     │         ├─ ExcelDocument
     │         └─ PowerPointDocument
     └─ ImageDocument

    DocumentFactory.create(path) picks the right class (Factory pattern).

Every document exposes the same interface — load(), pages(), page_count,
detected_paper, detected_orient, info — so the rest of TEKTON never needs to
know which kind of file it is handling (polymorphism).
"""
import os
import tempfile
import threading
import uuid
from abc import ABC, abstractmethod

import pypdfium2 as pdfium
from PIL import Image

from .config import PDF_EXT, IMAGE_EXT, WORD_EXT, EXCEL_EXT, PPT_EXT, parse_range, detect_paper

# pdfium is not thread-safe: every pdfium call in TEKTON goes through this lock
PDFIUM_LOCK = threading.RLock()


# =====================================================================
#  Base class
# =====================================================================
class BaseDocument(ABC):
    kind = "file"                  # overridden by subclasses
    label = "File"

    def __init__(self, path):
        self.path = path
        self.name = os.path.basename(path)
        self.page_count = None
        self.detected_paper = None
        self.detected_orient = None
        self.info = "Not analysed"
        self.loaded = False
        self.error = None

    # ---- interface every document implements ----
    @abstractmethod
    def _analyse(self):
        """Read page sizes and fill page_count / detected_* fields."""

    @abstractmethod
    def pages(self, dpi, page_range, reverse=False):
        """Yield (PIL image, source dpi) for each selected page."""

    # ---- shared behaviour ----
    @property
    def needs_conversion(self):
        return False

    @property
    def is_office(self):
        return False

    def load(self, convert=False, **options):
        """Analyse the file. Subclasses that need slow work only do it when convert=True."""
        self.error = None
        try:
            self._analyse()
            self.loaded = True
        except Exception as e:
            self.error = str(e)
            self.info = f"Error: {e}"
            raise

    def _set_detection(self, sizes, detect_size=True):
        if not sizes:
            self.info = "Empty"
            return
        self.detected_paper = detect_paper(*sizes[0]) if detect_size else None
        land = sum(1 for w, h in sizes if w > h)
        self.detected_orient = "Landscape" if land > len(sizes) / 2 else "Portrait"
        mixed = 0 < land < len(sizes)
        bits = [f"{self.page_count} page{'s' if self.page_count != 1 else ''}"]
        if detect_size:
            bits.append(self.detected_paper or "custom size")
        bits.append(self.detected_orient + (" (mixed)" if mixed else ""))
        self.info = " · ".join(bits)

    def __repr__(self):
        return f"<{type(self).__name__} {self.name!r}>"


# =====================================================================
#  PDF
# =====================================================================
class PdfDocument(BaseDocument):
    kind = "pdf"
    label = "PDF"
    MAX_ANALYSE_PAGES = 60

    @property
    def pdf_path(self):
        return self.path

    def _analyse(self):
        with PDFIUM_LOCK:
            pdf = pdfium.PdfDocument(self.pdf_path)
            try:
                n = len(pdf)
                sizes = []
                for i in range(min(n, self.MAX_ANALYSE_PAGES)):
                    pg = pdf[i]
                    sizes.append(pg.get_size())
                    pg.close()
            finally:
                pdf.close()
        self.page_count = n
        self._set_detection(sizes)

    def pages(self, dpi, page_range, reverse=False):
        if self.pdf_path is None:
            raise RuntimeError("Document has not been converted yet")
        with PDFIUM_LOCK:
            pdf = pdfium.PdfDocument(self.pdf_path)
            n = len(pdf)
        try:
            idx = parse_range(page_range, n)
            if reverse:
                idx = idx[::-1]
            for i in idx:
                with PDFIUM_LOCK:
                    pg = pdf[i]
                    img = pg.render(scale=dpi / 72).to_pil()
                    pg.close()
                yield img, dpi
        finally:
            with PDFIUM_LOCK:
                pdf.close()


# =====================================================================
#  Images
# =====================================================================
class ImageDocument(BaseDocument):
    kind = "image"
    label = "Image"

    @staticmethod
    def source_dpi(im):
        try:
            v = float(im.info.get("dpi")[0])
            if 30 <= v <= 1200:
                return v
        except Exception:
            pass
        return 96.0

    @staticmethod
    def flatten(im):
        if im.mode in ("RGB", "L"):
            return im.copy()
        if im.mode in ("RGBA", "LA", "P", "PA"):
            im = im.convert("RGBA")
            bg = Image.new("RGB", im.size, "white")
            bg.paste(im, mask=im.split()[-1])
            return bg
        return im.convert("RGB")

    def _analyse(self):
        with Image.open(self.path) as im:
            w, h = im.size
            dpi = self.source_dpi(im)
        self.page_count = 1
        self._set_detection([(w / dpi * 72, h / dpi * 72)], detect_size=False)

    def pages(self, dpi, page_range, reverse=False):
        if not parse_range(page_range, 1):
            return
        with Image.open(self.path) as im:
            src = self.source_dpi(im)
            img = self.flatten(im)
        yield img, src


# =====================================================================
#  Office (converted to PDF by the installed Microsoft Office)
# =====================================================================
class ConversionCache:
    """Remembers converted PDFs so preview and print don't convert twice."""

    def __init__(self):
        self._lock = threading.Lock()
        self._files = {}

    def get_or_create(self, key, factory):
        with self._lock:
            hit = self._files.get(key)
            if hit and os.path.isfile(hit):
                return hit
            out = factory()
            self._files[key] = out
            return out

    def cleanup(self):
        for p in list(self._files.values()):
            try:
                os.remove(p)
            except OSError:
                pass
        self._files.clear()


CONVERSIONS = ConversionCache()


class OfficeDocument(PdfDocument):
    """Template Method: load() converts to PDF (subclass-specific _export), then
    analyses that PDF exactly like a normal PdfDocument."""
    kind = "office"
    app_name = "Office"
    com_prog_id = None

    def __init__(self, path):
        super().__init__(path)
        self._pdf = None
        self.options = {}
        self.info = f"{self.label} file — detected at preview/print"

    @property
    def pdf_path(self):
        return self._pdf

    @property
    def is_office(self):
        return True

    @property
    def needs_conversion(self):
        return self._pdf is None

    def load(self, convert=False, **options):
        if self._pdf is None:
            if not convert:
                return
            self.options = options
            try:
                self._pdf = self.convert()
            except Exception as e:
                self.error = str(e)
                self.info = f"Error: {e}"
                raise
        super().load()

    def convert(self):
        key = (self.path, os.path.getmtime(self.path), self._cache_variant())
        return CONVERSIONS.get_or_create(key, self._convert_now)

    def _cache_variant(self):
        return None

    def _convert_now(self):
        import pythoncom
        import win32com.client
        out = os.path.join(tempfile.gettempdir(), f"tekton_{uuid.uuid4().hex}.pdf")
        pythoncom.CoInitialize()
        try:
            app = win32com.client.DispatchEx(self.com_prog_id)
            try:
                self._export(app, out)
            finally:
                app.Quit()
        finally:
            pythoncom.CoUninitialize()
        return out

    @abstractmethod
    def _export(self, app, out_pdf):
        """Open self.path in the Office app and export it to out_pdf."""


class WordDocument(OfficeDocument):
    kind = "word"
    label = "Word"
    app_name = "Word"
    com_prog_id = "Word.Application"

    def _export(self, app, out_pdf):
        app.Visible = False
        app.DisplayAlerts = 0
        doc = app.Documents.Open(self.path, ReadOnly=True, AddToRecentFiles=False,
                                 ConfirmConversions=False)
        doc.ExportAsFixedFormat(out_pdf, 17)          # wdExportFormatPDF
        doc.Close(False)


class ExcelDocument(OfficeDocument):
    kind = "excel"
    label = "Excel"
    app_name = "Excel"
    com_prog_id = "Excel.Application"

    def _cache_variant(self):
        return bool(self.options.get("excel_fit_width", True))

    def _export(self, app, out_pdf):
        app.Visible = False
        app.DisplayAlerts = False
        wb = app.Workbooks.Open(self.path, ReadOnly=True)
        if self.options.get("excel_fit_width", True):
            self._fit_columns_to_width(app, wb)
        wb.ExportAsFixedFormat(0, out_pdf)              # xlTypePDF
        wb.Close(False)

    @staticmethod
    def _fit_columns_to_width(app, wb):
        try:
            app.PrintCommunication = False
        except Exception:
            pass
        for ws in wb.Worksheets:
            try:
                ur, ps = ws.UsedRange, ws.PageSetup
                if ur.Width > ur.Height:
                    ps.Orientation = 2                  # landscape for wide tables
                ps.Zoom = False
                ps.FitToPagesWide = 1
                ps.FitToPagesTall = False
            except Exception:
                pass
        try:
            app.PrintCommunication = True
        except Exception:
            pass


class PowerPointDocument(OfficeDocument):
    kind = "powerpoint"
    label = "PowerPoint"
    app_name = "PowerPoint"
    com_prog_id = "PowerPoint.Application"

    def _export(self, app, out_pdf):
        pres = app.Presentations.Open(self.path, ReadOnly=True, WithWindow=False)
        pres.SaveAs(out_pdf, 32)                        # ppSaveAsPDF
        pres.Close()


# =====================================================================
#  Factory
# =====================================================================
class DocumentFactory:
    _registry = [
        (PDF_EXT, PdfDocument),
        (IMAGE_EXT, ImageDocument),
        (WORD_EXT, WordDocument),
        (EXCEL_EXT, ExcelDocument),
        (PPT_EXT, PowerPointDocument),
    ]

    @classmethod
    def supports(cls, path):
        return any(path.lower().endswith(exts) for exts, _ in cls._registry)

    @classmethod
    def create(cls, path):
        low = path.lower()
        for exts, klass in cls._registry:
            if low.endswith(exts):
                return klass(path)
        raise ValueError(f"Unsupported file type: {os.path.basename(path)}")
