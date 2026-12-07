"""Replace the TEKTON logo everywhere (icon, taskbar, splash, top bar).

Usage:  .venv\\Scripts\\python tools\\set_logo.py  path\\to\\new_logo.png
The image should be square (1024×1024 is ideal) with the round medallion centred.
"""
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from core.shell import Branding  # noqa: E402

if __name__ == "__main__":
    if len(sys.argv) != 2 or not os.path.isfile(sys.argv[1]):
        sys.exit(__doc__)
    if os.path.abspath(sys.argv[1]) != os.path.abspath(Branding.SOURCE):
        shutil.copyfile(sys.argv[1], Branding.SOURCE)
    ico = Branding.build()
    print("Logo updated:", Branding.SOURCE)
    print("Icon:", ico)
    print("Run create_shortcut.py again so Windows picks up the new shortcut icon.")
