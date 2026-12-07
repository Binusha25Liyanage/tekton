"""Print settings (value object) and the settings file (persistence)."""
import json
import os

from .config import (AUTO, PRINTER_SETTING, DEFAULTS, PER_FILE_KEYS, SETTINGS_FILE, parse_range)


class PrintSettings:
    """An immutable-ish bundle of print settings for ONE file.

    Built by layering:  panel defaults  <  rule settings  <  manual file settings.
    `resolve(doc)` turns the 'Auto' choices into real values for that document.
    """

    def __init__(self, values):
        self._v = dict(DEFAULTS)
        self._v.update(values or {})
        self.paper_res = None        # filled by resolve()
        self.orient_res = None

    # dict-style access keeps the rest of the code simple
    def __getitem__(self, key):
        if key == "paper_res":
            return self.paper_res
        if key == "orient_res":
            return self.orient_res
        return self._v[key]

    def get(self, key, default=None):
        try:
            return self[key]
        except KeyError:
            return default

    def as_dict(self):
        d = dict(self._v)
        d.update(paper_res=self.paper_res, orient_res=self.orient_res)
        return d

    @classmethod
    def layered(cls, *layers):
        merged = {}
        for layer in layers:
            merged.update(layer or {})
        return cls(merged)

    # ---- validation ----
    def validate(self):
        parse_range(self._v["pages"], 9999)
        if int(self._v["copies"]) < 1:
            raise ValueError("copies must be 1 or more")

    # ---- Auto → real values ----
    def resolve(self, doc):
        paper = self._v.get("paper", AUTO)
        if paper == AUTO:
            paper = doc.detected_paper
        elif paper == PRINTER_SETTING:
            paper = None
        self.paper_res = paper

        o = self._v.get("orientation", AUTO)
        if o == AUTO:
            o = doc.detected_orient or "Portrait"
            if str(self._v.get("per_sheet", "1")) == "2":   # 2-up flips the sheet, like Word
                o = "Landscape" if o == "Portrait" else "Portrait"
        self.orient_res = o
        return self

    @property
    def auto_orientation(self):
        return self._v.get("orientation") == AUTO

    def summary(self):
        v = self._v
        scale = v["scaling"] + (f" {v['custom_pct']}" if v["scaling"] == "Custom %" else "")
        parts = [self.paper_res or "Printer paper", self.orient_res or "?", scale]
        if str(v["per_sheet"]) != "1":
            parts.append(f"{v['per_sheet']}/sheet")
        if v["color"] != PRINTER_SETTING:
            parts.append(v["color"])
        if v["sides"] != PRINTER_SETTING:
            parts.append(v["sides"])
        parts.append(f"{v['copies']} cop{'y' if int(v['copies']) == 1 else 'ies'}")
        if str(v["pages"]).strip().lower() not in ("", "all"):
            parts.append(f"pages {v['pages']}")
        return " · ".join(parts)

    @staticmethod
    def clean_overrides(values):
        """Validates per-file overrides coming from the UI."""
        clean = {}
        for k, v in (values or {}).items():
            if k not in PER_FILE_KEYS or v in (None, ""):
                continue
            if k in ("copies", "custom_pct"):
                n = int(v)
                if n < 1:
                    raise ValueError(f"{k} must be 1 or more")
                clean[k] = n
            elif k == "pages":
                parse_range(v, 9999)
                clean[k] = str(v)
            else:
                clean[k] = str(v)
        return clean


class SettingsStore:
    """Loads / saves %APPDATA%\\Tekton\\settings.json (panel defaults, rules, flags)."""

    def __init__(self, path=SETTINGS_FILE):
        self.path = path
        self.data = {}
        self.load()

    def load(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                self.data = json.load(f)
        except Exception:
            self.data = {}
        return self.data

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(self.data, f, indent=2)

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, key, value, save=True):
        self.data[key] = value
        if save:
            self.save()

    def panel_defaults(self):
        out = dict(DEFAULTS)
        out.update({k: v for k, v in self.data.items() if k in DEFAULTS})
        return out

    @staticmethod
    def coerce(key, value):
        d = DEFAULTS.get(key)
        if isinstance(d, bool):
            return bool(value)
        if isinstance(d, int):
            try:
                return max(0, int(value))
            except (TypeError, ValueError):
                return d
        return "" if value is None else str(value)
