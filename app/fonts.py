"""
FontCatalog — the fonts installed on this PC, as Word sees them.

Windows is asked for every font family (GDI EnumFontFamiliesEx — the same list Word shows);
bitmap-only fonts and vertical '@' variants are left out because the editor cannot use them.
For each family we also ask Windows which characters the font really contains
(GetFontUnicodeRanges), so TEKTON knows which fonts can show Sinhala (and Tamil).

The result is cached for the session. Off Windows (tests) a small built-in list is used.
"""
import ctypes
import struct
import sys
import threading

SINHALA_TEST = (0x0D85, 0x0DCA, 0x0DD2)          # අ, the al-lakuna (්) and ි — a real Sinhala font has all three
TAMIL_TEST = (0x0B85, 0x0BCD)                   # அ, ்
# What Word uses for Sinhala on Windows, best first (only installed ones are used)
SINHALA_PREFERRED = ("Iskoola Pota", "Nirmala UI", "Noto Sans Sinhala", "Noto Serif Sinhala", "Abhaya Libre",
                     "Malithi Web", "Yaldevi", "Gemunu Libre", "Bhashitha", "Yasarath")
# off-Windows fallback (and for when Windows cannot be asked)
STATIC = {
    "Arial": False, "Calibri": False, "Calibri Light": False, "Cambria": False, "Candara": False,
    "Century Gothic": False, "Consolas": False, "Courier New": False, "Garamond": False, "Georgia": False,
    "Segoe UI": False, "Tahoma": False, "Times New Roman": False, "Trebuchet MS": False, "Verdana": False,
    "Iskoola Pota": True, "Nirmala UI": True,
}


class FontCatalog:
    _lock = threading.Lock()
    _fonts = None                                # {name: {"sinhala": bool, "tamil": bool}}

    # ------------------------------------------------------------------
    @classmethod
    def all(cls):
        with cls._lock:
            if cls._fonts is None:
                fonts = None
                if sys.platform == "win32":
                    try:
                        fonts = cls._from_windows()
                    except Exception:
                        fonts = None
                if not fonts:
                    fonts = {n: {"sinhala": s, "tamil": False} for n, s in STATIC.items()}
                cls._fonts = dict(sorted(fonts.items(), key=lambda kv: kv[0].lower()))
            return cls._fonts

    @classmethod
    def refresh(cls):
        with cls._lock:
            cls._fonts = None
        return cls.all()

    @classmethod
    def listing(cls):
        """For the font picker."""
        fonts = cls.all()
        return {"fonts": [{"name": n, "sinhala": v["sinhala"], "tamil": v["tamil"]} for n, v in fonts.items()],
                "sinhalaDefault": cls.sinhala_default()}

    @classmethod
    def supports_sinhala(cls, name):
        """True / False for an installed font, None when the font is not installed here."""
        info = cls.all().get(name)
        if info is None:
            for n, v in cls.all().items():          # Word names are case-insensitive
                if n.lower() == (name or "").lower():
                    return v["sinhala"]
            return None
        return info["sinhala"]

    @classmethod
    def sinhala_default(cls):
        fonts = cls.all()
        for n in SINHALA_PREFERRED:
            if fonts.get(n, {}).get("sinhala"):
                return n
        for n, v in fonts.items():
            if v["sinhala"]:
                return n
        return "Iskoola Pota"                      # Word's own default for Sinhala

    # ------------------------------------------------------------------
    @classmethod
    def _from_windows(cls):
        from ctypes import wintypes
        gdi32, user32 = ctypes.windll.gdi32, ctypes.windll.user32

        class LOGFONTW(ctypes.Structure):
            _fields_ = [("lfHeight", wintypes.LONG), ("lfWidth", wintypes.LONG),
                        ("lfEscapement", wintypes.LONG), ("lfOrientation", wintypes.LONG),
                        ("lfWeight", wintypes.LONG), ("lfItalic", wintypes.BYTE),
                        ("lfUnderline", wintypes.BYTE), ("lfStrikeOut", wintypes.BYTE),
                        ("lfCharSet", wintypes.BYTE), ("lfOutPrecision", wintypes.BYTE),
                        ("lfClipPrecision", wintypes.BYTE), ("lfQuality", wintypes.BYTE),
                        ("lfPitchAndFamily", wintypes.BYTE), ("lfFaceName", wintypes.WCHAR * 32)]

        RASTER_FONTTYPE = 0x0001
        FONTENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.POINTER(LOGFONTW), ctypes.c_void_p,
                                          wintypes.DWORD, wintypes.LPARAM)
        names = set()

        def on_font(lf, _tm, font_type, _lp):
            name = lf.contents.lfFaceName
            if name and not name.startswith("@") and not (font_type & RASTER_FONTTYPE):
                names.add(name)
            return 1

        # 64-bit handles: declare every signature so ctypes never truncates a handle to 32 bits
        gdi32.EnumFontFamiliesExW.argtypes = [wintypes.HDC, ctypes.POINTER(LOGFONTW), FONTENUMPROC,
                                              wintypes.LPARAM, wintypes.DWORD]
        gdi32.CreateFontW.argtypes = [ctypes.c_int] * 5 + [wintypes.DWORD] * 8 + [wintypes.LPCWSTR]
        gdi32.CreateFontW.restype = wintypes.HFONT
        gdi32.SelectObject.restype = wintypes.HGDIOBJ
        gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
        gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
        gdi32.GetFontUnicodeRanges.argtypes = [wintypes.HDC, ctypes.c_void_p]
        gdi32.GetFontUnicodeRanges.restype = wintypes.DWORD
        user32.GetDC.restype = wintypes.HDC
        user32.GetDC.argtypes = [wintypes.HWND]
        user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]

        hdc = user32.GetDC(0)
        try:
            lf = LOGFONTW()
            lf.lfCharSet = 1                                  # DEFAULT_CHARSET = every family once per charset
            callback = FONTENUMPROC(on_font)                 # kept alive for the whole call
            gdi32.EnumFontFamiliesExW(hdc, ctypes.byref(lf), callback, 0, 0)
            out = {}
            for name in names:
                ranges = cls._ranges(gdi32, hdc, name)
                has = lambda cps: bool(ranges) and all(any(lo <= cp < lo + n for lo, n in ranges) for cp in cps)
                out[name] = {"sinhala": has(SINHALA_TEST), "tamil": has(TAMIL_TEST)}
            return out
        finally:
            user32.ReleaseDC(0, hdc)

    @staticmethod
    def _ranges(gdi32, hdc, name):
        """[(first code point, count), …] the font really contains."""
        hfont = gdi32.CreateFontW(-16, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, name)   # DEFAULT_CHARSET
        if not hfont:
            return []
        old = gdi32.SelectObject(hdc, hfont)
        try:
            size = gdi32.GetFontUnicodeRanges(hdc, None)
            if not size:
                return []
            buf = ctypes.create_string_buffer(size)
            gdi32.GetFontUnicodeRanges(hdc, buf)
            _cb, _flags, _glyphs, count = struct.unpack_from("<IIII", buf, 0)
            return [struct.unpack_from("<HH", buf, 16 + 4 * i) for i in range(count)]
        finally:
            gdi32.SelectObject(hdc, old)
            gdi32.DeleteObject(hfont)
