"""PreviewService — renders sheets exactly as they will print, at screen resolution."""
import base64
import io
import json
import threading

from PIL import Image, ImageDraw

from core.config import PAPERS
from core.layout import SheetComposer, mm_to_px


def image_to_data_url(img, fmt="PNG", quality=85):
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.convert("RGB").save(buf, "JPEG", quality=quality)
        mime = "image/jpeg"
    else:
        img.save(buf, "PNG")
        mime = "image/png"
    return f"data:{mime};base64," + base64.b64encode(buf.getvalue()).decode()


class PreviewService:
    DPI = 72
    HW_MARGIN_MM = 4            # typical non-printable edge
    MAX_SHEETS = 300

    def __init__(self):
        self._cache = {}        # item id -> {"sig", "sheets"}
        self._lock = threading.Lock()

    def prepare(self, item, panel, fallback_paper):
        """Render all sheets of one queue item. Returns info for the UI."""
        s = item.settings(panel)
        doc = item.doc
        if not doc.loaded:
            doc.load(convert=True, excel_fit_width=s["excel_fit_width"])
        s.resolve(doc)
        paper = s.paper_res or fallback_paper or "A4"
        sig = json.dumps([s.as_dict(), paper], sort_keys=True, default=str)
        with self._lock:
            hit = self._cache.get(item.id)
        if not hit or hit["sig"] != sig:
            hit = {"sig": sig, "sheets": self._render(doc, s, paper)}
            with self._lock:
                self._cache[item.id] = hit
        return {
            "count": len(hit["sheets"]), "more": len(hit["sheets"]) >= self.MAX_SHEETS,
            "info": f"{doc.info} → {s.summary()}", "by": item.source(), "kind": item.kind,
            "paper": paper, "assumed": not s.paper_res, "landscape": s.orient_res == "Landscape",
        }

    def _render(self, doc, s, paper):
        _, w_mm, h_mm = PAPERS[paper]
        if s.orient_res == "Landscape":
            w_mm, h_mm = h_mm, w_mm
        dpi = self.DPI
        pw, ph = mm_to_px(w_mm, dpi), mm_to_px(h_mm, dpi)
        hw = mm_to_px(self.HW_MARGIN_MM, dpi)
        composer = SheetComposer(s, pw - 2 * hw, ph - 2 * hw, dpi, mm_to_px(s.get("margin_mm", 0), dpi))
        out = []
        for k, sheet in enumerate(composer.sheets(doc)):
            if k >= self.MAX_SHEETS:
                break
            page = Image.new("RGB", (pw, ph), "white")
            page.paste(sheet.convert("RGB"), (hw, hw))
            self._dashed_frame(ImageDraw.Draw(page), hw, pw, ph)
            out.append(page)
        return out

    @staticmethod
    def _dashed_frame(dr, hw, pw, ph, color=(205, 200, 190)):
        for x in range(hw, pw - hw, 6):
            dr.line([(x, hw), (min(x + 3, pw - hw), hw)], fill=color)
            dr.line([(x, ph - hw - 1), (min(x + 3, pw - hw), ph - hw - 1)], fill=color)
        for y in range(hw, ph - hw, 6):
            dr.line([(hw, y), (hw, min(y + 3, ph - hw))], fill=color)
            dr.line([(pw - hw - 1, y), (pw - hw - 1, min(y + 3, ph - hw))], fill=color)

    def sheet(self, item_id, n, thumb=False):
        with self._lock:
            hit = self._cache.get(int(item_id))
        if not hit or not (0 <= int(n) < len(hit["sheets"])):
            return None
        img = hit["sheets"][int(n)]
        if thumb:
            img = img.copy()
            img.thumbnail((160, 160))
        return image_to_data_url(img)

    def forget(self, item_id):
        with self._lock:
            self._cache.pop(int(item_id), None)
