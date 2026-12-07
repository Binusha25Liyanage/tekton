"""
SheetComposer — turns document pages into finished sheet images.
Used by BOTH printing and preview, so the preview is exactly what prints.
"""
from PIL import Image


def mm_to_px(mm, dpi):
    return int(round(float(mm) / 25.4 * dpi))


class SheetComposer:
    """Composes pages onto sheets (N-up, scaling, rotation, margins, colour)."""

    GAP_MM = 3

    def __init__(self, settings, canvas_w, canvas_h, dpi, margin_px=0):
        self.s = settings                       # PrintSettings (resolved)
        self.canvas_w, self.canvas_h = canvas_w, canvas_h
        self.dpi = dpi
        self.margin = margin_px
        self.n_up = max(1, int(settings["per_sheet"]))
        self.mode = "L" if settings["color"] == "Black & white" else "RGB"
        self.gap = mm_to_px(self.GAP_MM, dpi) if self.n_up > 1 else 0

    # ---------- layout maths ----------
    @staticmethod
    def best_grid(n, W, H, iw, ih, allow_rotate):
        """cols x rows for n pages per sheet that gives the biggest pages."""
        best, best_scale = (1, n), -1
        for cols in range(1, n + 1):
            if n % cols:
                continue
            rows = n // cols
            cw, ch = W / cols, H / rows
            scale = min(cw / iw, ch / ih)
            if allow_rotate:
                scale = max(scale, min(cw / ih, ch / iw))
            if scale > best_scale:
                best, best_scale = (cols, rows), scale
        return best

    def _ratio(self, iw, ih, cell_w, cell_h, src_dpi):
        fit = min(cell_w / iw, cell_h / ih)
        natural = self.dpi / float(src_dpi)      # 100 %
        mode = self.s["scaling"]
        if mode == "Fit to page":
            ratio = fit
        elif mode == "Actual size":
            ratio = natural
        elif mode == "Shrink oversized pages":
            ratio = min(natural, fit)
        else:
            ratio = natural * max(1, int(self.s.get("custom_pct", 100))) / 100
        return min(ratio, fit) if self.n_up > 1 else ratio

    def _place(self, img, src_dpi, cell_w, cell_h):
        img = img.convert("L") if self.mode == "L" else (img if img.mode in ("RGB", "L") else img.convert("RGB"))
        iw, ih = img.size
        if self.s.auto_orientation and (iw > ih) != (cell_w > cell_h) and abs(iw - ih) > 0.03 * max(iw, ih):
            img = img.transpose(Image.ROTATE_90)       # mixed-orientation files
            iw, ih = ih, iw
        r = self._ratio(iw, ih, cell_w, cell_h, src_dpi)
        size = (max(1, int(iw * r)), max(1, int(ih * r)))
        if size != (iw, ih):
            img = img.resize(size, Image.LANCZOS, reducing_gap=3.0)
        return img

    def _compose(self, items):
        m = self.margin
        W, H = max(10, self.canvas_w - 2 * m), max(10, self.canvas_h - 2 * m)
        sheet = Image.new(self.mode, (self.canvas_w, self.canvas_h), "white")
        iw, ih = items[0][0].size
        cols, rows = self.best_grid(self.n_up, W, H, iw, ih, self.s.auto_orientation)
        cw = (W - self.gap * (cols - 1)) / cols
        ch = (H - self.gap * (rows - 1)) / rows
        for k, (img, src_dpi) in enumerate(items):
            r, c = divmod(k, cols)
            p = self._place(img, src_dpi, cw, ch)
            if p.mode != self.mode:
                p = p.convert(self.mode)
            x = int(m + c * (cw + self.gap) + (cw - p.width) / 2)
            y = int(m + r * (ch + self.gap) + (ch - p.height) / 2)
            sheet.paste(p, (x, y))
        return sheet

    # ---------- public ----------
    def sheets(self, doc, stop_event=None):
        """Yield finished sheet images for `doc`."""
        batch = []
        for item in doc.pages(self.dpi, self.s["pages"], self.s.get("reverse", False)):
            if stop_event is not None and stop_event.is_set():
                return
            batch.append(item)
            if len(batch) == self.n_up:
                yield self._compose(batch)
                batch = []
        if batch:
            yield self._compose(batch)
