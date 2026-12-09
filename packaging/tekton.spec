# -*- mode: python ; coding: utf-8 -*-
"""
PyInstaller build recipe for TEKTON  ->  dist\\TEKTON\\TEKTON.exe  (+ its _internal folder)

Run through build_installer.bat (project root), which then wraps the folder into
Output\\TEKTON_Setup_<version>.exe with Inno Setup.
"""
import os

from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))

# ---- TEKTON's own files: the web screens and assets (not web\src — that is only the CSS build source)
datas = []
for folder in ("web", "assets"):
    for dirpath, dirnames, files in os.walk(os.path.join(ROOT, folder)):
        dirnames[:] = [d for d in dirnames if d not in ("src", "node_modules", "__pycache__")]
        rel = os.path.relpath(dirpath, ROOT)
        for f in files:
            datas.append((os.path.join(dirpath, f), rel))

# ---- libraries with DLLs / data files that must travel with them
binaries, hiddenimports = [], []
for pkg in ("webview",              # WebView2 loader + .NET interop DLLs, JS bridge
            "clr_loader", "pythonnet",   # .NET runtime bridge used by pywebview on Windows
            "pypdfium2", "pypdfium2_raw",  # pdfium.dll (previews, PDF Studio, PDF -> Word)
            "pdfplumber", "pdfminer",      # PDF -> Word tables
            "docx",                        # python-docx default template
            "reportlab",                   # PDF writing fonts
            "speech_recognition",          # flac encoder used by dictation
            "sounddevice", "_sounddevice_data"):  # PortAudio DLL (microphone)
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception as e:                           # a library that is not installed is skipped
        print(f"[tekton.spec] skipped {pkg}: {e}")

hiddenimports += ["clr", "pythoncom", "pywintypes", "win32timezone", "win32com.shell", "win32com.propsys",
                  "win32clipboard", "openpyxl"]
hiddenimports += collect_submodules("app") + collect_submodules("core")   # some are imported lazily

a = Analysis(
    [os.path.join(ROOT, "tekton.py")],
    pathex=[ROOT],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "playwright"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="TEKTON",
    icon=os.path.join(ROOT, "assets", "tekton.ico"),
    version=os.path.join(SPECPATH, "version_info.txt"),
    console=False,              # no black window
    upx=False,                  # UPX-packed files trigger antivirus false alarms
)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="TEKTON")
