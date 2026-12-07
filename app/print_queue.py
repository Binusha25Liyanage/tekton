"""The print queue: files waiting to be printed, each with its own settings."""
import os
import threading

from core.config import AUTO
from core.documents import DocumentFactory
from core.settings import PrintSettings


class QueueItem:
    _next_id = 1

    def __init__(self, path):
        self.id = QueueItem._next_id
        QueueItem._next_id += 1
        self.path = path
        self.doc = DocumentFactory.create(path)
        self.manual = {}            # set by the user for this file
        self.rule = {}              # set by matching rules
        self.rule_names = []

    @property
    def kind(self):
        if self.doc.error:
            return "error"
        if self.manual:
            return "manual"
        return "rule" if self.rule_names else "default"

    def source(self):
        if self.manual:
            return "Manual"
        if self.rule_names:
            return "Rule: " + ", ".join(self.rule_names)
        return "Default"

    def settings(self, panel):
        """Effective settings: panel < rules < manual."""
        return PrintSettings.layered(panel, self.rule, self.manual)

    def apply_rules(self, ruleset):
        self.rule, self.rule_names = ruleset.apply(self.doc.name)

    # ---- row for the UI table ----
    @staticmethod
    def _disp(val, detected, doc):
        if val != AUTO:
            return val
        if detected:
            return f"Auto → {detected}"
        return "Auto (document)" if doc.needs_conversion else "Auto → printer"

    def row(self, n, panel):
        s = self.settings(panel)
        d = self.doc
        orient = d.detected_orient
        if orient and s["orientation"] == AUTO and str(s["per_sheet"]) == "2":
            orient = "Landscape" if orient == "Portrait" else "Portrait"
        pages = str(d.page_count) if d.page_count else "?"
        if str(s["pages"]).strip().lower() not in ("", "all"):
            pages += f" ({s['pages']})"
        return {
            "id": self.id, "n": n, "name": d.name, "type": os.path.splitext(d.name)[1][1:].upper(),
            "docKind": d.kind, "pages": pages,
            "paper": self._disp(s["paper"], d.detected_paper if d.kind != "image" else None, d),
            "orient": self._disp(s["orientation"], orient, d),
            "scaling": s["scaling"] if s["scaling"] != "Custom %" else f"Custom {s['custom_pct']}%",
            "copies": s["copies"],
            "color": {"Black & white": "Black & white", "Color": "Color"}.get(s["color"], "Printer"),
            "sheet": s["per_sheet"], "by": self.source(), "kind": self.kind,
            "info": d.info, "error": d.error or "", "path": self.path,
        }


class FileQueue:
    """Ordered, thread-safe list of QueueItems."""

    def __init__(self):
        self._items = []
        self.lock = threading.RLock()

    def __iter__(self):
        with self.lock:
            return iter(list(self._items))

    def __len__(self):
        return len(self._items)

    def add(self, paths, ruleset):
        new = []
        with self.lock:
            existing = {it.path for it in self._items}
            for p in paths:
                p = os.path.normpath(p)
                name = os.path.basename(p)
                if DocumentFactory.supports(p) and p not in existing and not name.startswith("~$"):
                    it = QueueItem(p)
                    it.apply_rules(ruleset)
                    self._items.append(it)
                    existing.add(p)
                    new.append(it)
        return new

    def find(self, ids):
        ids = {int(i) for i in (ids or [])}
        with self.lock:
            return [it for it in self._items if it.id in ids]

    def get(self, item_id):
        found = self.find([item_id])
        return found[0] if found else None

    def remove(self, ids):
        drop = {int(i) for i in (ids or [])}
        with self.lock:
            self._items = [it for it in self._items if it.id not in drop]

    def clear(self):
        with self.lock:
            self._items = []

    def sort_by_name(self):
        with self.lock:
            self._items.sort(key=lambda it: it.doc.name.lower())

    def move(self, ids, d):
        sel = {int(i) for i in (ids or [])}
        with self.lock:
            idx = [i for i, it in enumerate(self._items) if it.id in sel]
            if d > 0:
                idx = idx[::-1]
            for i in idx:
                j = i + d
                if 0 <= j < len(self._items) and self._items[j].id not in sel:
                    self._items[i], self._items[j] = self._items[j], self._items[i]

    def apply_rules(self, ruleset):
        with self.lock:
            for it in self._items:
                it.apply_rules(ruleset)
            return sum(1 for it in self._items if it.rule_names)

    def rows(self, panel):
        with self.lock:
            return [it.row(i + 1, panel) for i, it in enumerate(self._items)]
