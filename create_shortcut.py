"""Run once (or after moving the project folder) to (re)create the desktop + Start Menu shortcuts.

    .venv\\Scripts\\python create_shortcut.py

The shortcut starts TEKTON with pythonw.exe (windowless Python), so no black console window opens.
"""
import os

from core.shell import Branding, DesktopIntegration

if __name__ == "__main__":
    Branding.ensure_icon()
    target, args = DesktopIntegration._launch_target()
    for p in DesktopIntegration.create_shortcuts():
        print("Created:", p)
    print("Starts:", target, args)
    if os.path.basename(target).lower() == "python.exe":
        print("WARNING: pythonw.exe was not found, so a console window will still open.\n"
              "         Create the venv first:  py -3.12 -m venv .venv")
    else:
        print("OK: opens without a console window.")
    print("To pin to the taskbar: right-click the desktop icon -> Show more options -> Pin to taskbar.")
