"""TEKTON configuration: app identity, paths, print choices and default settings."""
import os
import shutil
import sys

APP_NAME = "TEKTON"
APP_SUBTITLE = "Print & Document Studio"
APP_VERSION = "3.8.0"
APP_ID = "Tekton.PrintStudio"                 # Windows taskbar identity (also written into the shortcuts)
APP_TAGLINE = "Master builder of print runs"

if getattr(sys, "frozen", False):
    # installed TEKTON.exe (PyInstaller): read-only files (web/, assets/) live in its _internal folder
    INSTALL_DIR = os.path.dirname(sys.executable)
    BASE_DIR = getattr(sys, "_MEIPASS", INSTALL_DIR)
else:
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    INSTALL_DIR = BASE_DIR
IS_INSTALLED = bool(getattr(sys, "frozen", False))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
WEB_DIR = os.path.join(BASE_DIR, "web")
MAIN_SCRIPT = os.path.join(BASE_DIR, "tekton.py")

_APPDATA = os.environ.get("APPDATA", os.path.expanduser("~"))
DATA_DIR = os.path.join(_APPDATA, "Tekton")
SETTINGS_FILE = os.path.join(DATA_DIR, "settings.json")
LOG_DIR = os.path.join(DATA_DIR, "logs")
WORK_DIR = os.path.join(DATA_DIR, "work")          # edited files sent to the print queue
USER_TEMPLATES_DIR = os.path.join(DATA_DIR, "templates")
BUILTIN_TEMPLATES_DIR = os.path.join(ASSETS_DIR, "templates")
LEGACY_SETTINGS = os.path.join(_APPDATA, "Lapicida", "settings.json")

CREATE_NO_WINDOW = 0x08000000

# ---- log levels ----
INFO, OK, WARN, ERROR, STEP = "INFO", "OK", "WARN", "ERROR", "STEP"

# ---- file types ----
PDF_EXT = (".pdf",)
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif", ".webp")
WORD_EXT = (".docx", ".doc", ".rtf", ".txt")
EXCEL_EXT = (".xlsx", ".xlsm", ".xls", ".csv")
PPT_EXT = (".pptx", ".ppt")
SUPPORTED = PDF_EXT + IMAGE_EXT + WORD_EXT + EXCEL_EXT + PPT_EXT
EDITABLE_DOC_EXT = (".docx", ".doc", ".rtf", ".odt", ".txt")      # opened in the Documents editor

# ---- paper sizes: name -> (Windows DMPAPER code, width mm, height mm) ----
PAPERS = {
    "A4": (9, 210.0, 297.0),
    "A3": (8, 297.0, 420.0),
    "A5": (11, 148.0, 210.0),
    "Letter": (1, 215.9, 279.4),
    "Legal": (5, 215.9, 355.6),
}
DMPAPER_TO_NAME = {v[0]: k for k, v in PAPERS.items()}
PAPER_ORDER = list(PAPERS)

AUTO = "Auto (from file)"
PRINTER_SETTING = "Printer setting"

PAPER_CHOICES = [AUTO, PRINTER_SETTING] + list(PAPERS)
ORIENT_CHOICES = [AUTO, "Portrait", "Landscape"]
SIDES = {PRINTER_SETTING: None, "Print one sided": 1,
         "Both sides - long edge": 2, "Both sides - short edge": 3}
COLORS = {PRINTER_SETTING: None, "Color": 2, "Black & white": 1}
SCALING = ["Fit to page", "Actual size", "Shrink oversized pages", "Custom %"]
PER_SHEET = ["1", "2", "4", "6", "9", "16"]
QUALITY = ["150", "300", "600"]

CHOICES = {"paper": PAPER_CHOICES, "orientation": ORIENT_CHOICES, "sides": list(SIDES),
           "color": list(COLORS), "scaling": SCALING, "per_sheet": PER_SHEET, "quality": QUALITY}

# Settings that can be set per file (or by a rule)
PER_FILE_KEYS = ["pages", "copies", "paper", "orientation", "sides", "color",
                 "scaling", "custom_pct", "per_sheet"]

DEFAULTS = {
    # per-file defaults
    "pages": "All",
    "copies": 1,
    "paper": AUTO,
    "orientation": AUTO,
    "sides": PRINTER_SETTING,
    "color": PRINTER_SETTING,
    "scaling": "Fit to page",
    "custom_pct": 100,
    "per_sheet": "1",
    # print-run (global) settings
    "printer": "",
    "collate": True,
    "margin_mm": 0,
    "quality": "300",
    "reverse": False,
    "excel_fit_width": True,
    "group_by_paper": False,
    "pause_between_groups": False,
}


def migrate_legacy_settings():
    """First TEKTON start: carry settings + rules over from LAPICIDA."""
    if not os.path.isfile(SETTINGS_FILE) and os.path.isfile(LEGACY_SETTINGS):
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            shutil.copyfile(LEGACY_SETTINGS, SETTINGS_FILE)
            return True
        except OSError:
            pass
    return False


def parse_range(text, total):
    """'All' / '' / '1-3, 5, 8-' -> zero-based page indexes. Raises ValueError if invalid."""
    t = (str(text) if text is not None else "").strip().lower()
    if t in ("", "all"):
        return list(range(total))
    pages = []
    for part in t.replace(" ", "").split(","):
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            a = int(a) if a else 1
            b = int(b) if b else total
            if a > b:
                raise ValueError(part)
            pages.extend(range(a, b + 1))
        else:
            pages.append(int(part))
    return [p - 1 for p in pages if 1 <= p <= total]


def detect_paper(w_pt, h_pt, tol_mm=5.0):
    """Match a page size (points) to a known paper name, else None."""
    a, b = sorted((w_pt * 25.4 / 72, h_pt * 25.4 / 72))
    for name, (_, pw, ph) in PAPERS.items():
        if abs(a - pw) <= tol_mm and abs(b - ph) <= tol_mm:
            return name
    return None
