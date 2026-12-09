"""
Windows desktop integration and branding.

    Branding             builds every logo/icon file from ONE source image
    DesktopIntegration   taskbar identity + desktop / Start Menu shortcuts
"""
import ctypes
import os
import sys

from PIL import Image, ImageDraw, ImageFilter

from .config import APP_ID, APP_NAME, APP_SUBTITLE, ASSETS_DIR, WEB_DIR, MAIN_SCRIPT, BASE_DIR, INSTALL_DIR, IS_INSTALLED


class Branding:
    """assets/logo.png (square, ideally 1024×1024) → icon + emblems used by the app."""

    SOURCE = os.path.join(ASSETS_DIR, "logo.png")
    ICO = os.path.join(ASSETS_DIR, "tekton.ico")
    ICON_SIZES = [(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64),
                  (128, 128), (256, 256)]
    OUTPUTS = {"emblem.png": 512, "emblem_small.png": 96, "icon.png": 256}

    @classmethod
    def _circle(cls, im):
        """Circular crop of the logo (it is a round medallion)."""
        side = min(im.size)
        im = im.crop(((im.width - side) // 2, (im.height - side) // 2,
                      (im.width + side) // 2, (im.height + side) // 2)).convert("RGBA")
        big = side * 4
        mask = Image.new("L", (big, big), 0)
        inset = int(big * 0.035)
        ImageDraw.Draw(mask).ellipse([inset, inset, big - inset, big - inset], fill=255)
        mask = mask.resize((side, side), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))
        im.putalpha(mask)
        return im

    @classmethod
    def build(cls, source=None):
        """Regenerate all derived images. Safe to call at every start."""
        source = source or cls.SOURCE
        with Image.open(source) as src:
            round_logo = cls._circle(src)
        img_dir = os.path.join(WEB_DIR, "img")
        os.makedirs(img_dir, exist_ok=True)
        for name, size in cls.OUTPUTS.items():
            round_logo.resize((size, size), Image.LANCZOS).save(os.path.join(img_dir, name))
        cls._write_ico(round_logo)
        return cls.ICO

    @classmethod
    def _write_ico(cls, round_logo):
        """Large sizes show the whole medallion; small sizes (taskbar) a close crop of the figure,
        so the icon stays readable at 16–32 px."""
        side = round_logo.width
        box = (int(side * 0.17), int(side * 0.19), int(side * 0.83), int(side * 0.85))   # the mason figure
        figure = round_logo.crop(box).convert("RGBA")
        bg = Image.new("RGBA", figure.size, (242, 235, 221, 255))
        bg.alpha_composite(figure)
        figure = cls._circle(bg)
        ring = ImageDraw.Draw(figure)
        w = max(2, figure.width // 22)
        ring.ellipse([w // 2, w // 2, figure.width - w // 2 - 1, figure.height - w // 2 - 1],
                     outline=(168, 112, 42, 255), width=w)
        imgs = []
        for w, h in cls.ICON_SIZES:
            src = figure if w <= 48 else round_logo
            imgs.append(src.resize((w, h), Image.LANCZOS))
        imgs[-1].save(cls.ICO, format="ICO", sizes=cls.ICON_SIZES, append_images=imgs[:-1])

    @classmethod
    def ensure_icon(cls):
        """Rebuild the .ico (and emblems) when assets/logo.png is newer."""
        if IS_INSTALLED:                                   # icons are built before packaging
            return cls.ICO if os.path.isfile(cls.ICO) else None
        if not os.path.isfile(cls.SOURCE):
            return cls.ICO if os.path.isfile(cls.ICO) else None
        if not os.path.isfile(cls.ICO) or os.path.getmtime(cls.SOURCE) > os.path.getmtime(cls.ICO):
            return cls.build()
        return cls.ICO


class DesktopIntegration:
    LEGACY_SHORTCUT_NAMES = ["LAPICIDA Batch Print.lnk", "TEKTON Print and PDF Studio.lnk"]

    @staticmethod
    def set_taskbar_identity():
        """Own taskbar button + icon instead of Python's."""
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
        except Exception:
            pass

    @staticmethod
    def _launch_target():
        """The shortcut must start pythonw.exe (the windowless Python), never python.exe —
        python.exe opens a black console window next to TEKTON.
        Preference: the project's own .venv → the Python running this → the py launcher (pyw)."""
        if getattr(sys, "frozen", False):
            return sys.executable, ""
        script = f'"{MAIN_SCRIPT}"'
        candidates = [
            os.path.join(BASE_DIR, ".venv", "Scripts", "pythonw.exe"),
            os.path.join(BASE_DIR, "venv", "Scripts", "pythonw.exe"),
            os.path.join(os.path.dirname(sys.executable), "pythonw.exe"),
            os.path.join(sys.base_prefix, "pythonw.exe"),
        ]
        for pyw in candidates:
            if os.path.isfile(pyw):
                return pyw, script
        pyw_launcher = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "pyw.exe")
        if os.path.isfile(pyw_launcher):
            return pyw_launcher, f"-3.12 {script}"
        return sys.executable, script                      # last resort (console will show)

    @staticmethod
    def _folder(csidl):
        from win32com.shell import shell
        return shell.SHGetFolderPath(0, csidl, None, 0)

    @classmethod
    def _locations(cls):
        from win32com.shell import shellcon
        return [cls._folder(shellcon.CSIDL_DESKTOPDIRECTORY), cls._folder(shellcon.CSIDL_PROGRAMS)]

    @classmethod
    def shortcut_name(cls):
        return f"{APP_NAME} {APP_SUBTITLE}.lnk".replace("&", "and")

    @classmethod
    def shortcut_exists(cls):
        try:
            return os.path.isfile(os.path.join(cls._locations()[0], cls.shortcut_name()))
        except Exception:
            return False

    @classmethod
    def retag_shortcuts(cls):
        """Existing TEKTON shortcuts (desktop, Start Menu, pinned to the taskbar) get the current
        taskbar ID, so a pinned icon and the running window stay one taskbar button after the ID
        changed in v3.6. Silent, best effort."""
        try:
            import pythoncom
            from win32com.shell import shell
            from win32com.propsys import propsys, pscon
        except ImportError:
            return 0
        pythoncom.CoInitialize()
        fixed = 0
        try:
            folders = list(cls._locations())
            pinned = os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Internet Explorer",
                                  "Quick Launch", "User Pinned", "TaskBar")
            folders.append(pinned)
            for folder in folders:
                if not os.path.isdir(folder):
                    continue
                for name in os.listdir(folder):
                    if not (name.lower().endswith(".lnk") and name.upper().startswith(APP_NAME.upper())):
                        continue
                    path = os.path.join(folder, name)
                    try:
                        link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None,
                                                          pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
                        persist = link.QueryInterface(pythoncom.IID_IPersistFile)
                        persist.Load(path, 2)                                # STGM_READWRITE
                        store = link.QueryInterface(propsys.IID_IPropertyStore)
                        current = store.GetValue(pscon.PKEY_AppUserModel_ID).GetValue()
                        if current == APP_ID:
                            continue
                        store.SetValue(pscon.PKEY_AppUserModel_ID,
                                       propsys.PROPVARIANTType(APP_ID, pythoncom.VT_LPWSTR))
                        store.Commit()
                        persist.Save(path, 0)
                        fixed += 1
                    except Exception:
                        continue
        finally:
            pythoncom.CoUninitialize()
        return fixed

    @classmethod
    def create_shortcuts(cls):
        """Desktop + Start Menu shortcuts carrying the icon AND the taskbar ID.
        Also removes the old LAPICIDA shortcuts."""
        import pythoncom
        from win32com.shell import shell
        from win32com.propsys import propsys, pscon

        ico = Branding.ensure_icon()
        target, args = cls._launch_target()
        made = []
        for folder in cls._locations():
            for old in cls.LEGACY_SHORTCUT_NAMES:
                try:
                    os.remove(os.path.join(folder, old))
                except OSError:
                    pass
            path = os.path.join(folder, cls.shortcut_name())
            link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None,
                                              pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
            link.SetPath(target)
            link.SetArguments(args)
            link.SetWorkingDirectory(INSTALL_DIR)
            if ico:
                link.SetIconLocation(ico, 0)
            link.SetDescription(f"{APP_NAME} — {APP_SUBTITLE}")
            try:
                store = link.QueryInterface(propsys.IID_IPropertyStore)
                store.SetValue(pscon.PKEY_AppUserModel_ID,
                               propsys.PROPVARIANTType(APP_ID, pythoncom.VT_LPWSTR))
                store.Commit()
            except Exception:
                pass
            link.QueryInterface(pythoncom.IID_IPersistFile).Save(path, 0)
            made.append(path)
        return made
