"""Writes packaging/version_info.txt (the version shown in TEKTON.exe › Properties › Details)
from APP_VERSION in core/config.py, and prints the version for build_installer.bat."""
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
text = open(os.path.join(ROOT, "core", "config.py"), encoding="utf-8").read()
version = re.search(r'APP_VERSION\s*=\s*"([^"]+)"', text).group(1)
nums = [int(n) for n in re.findall(r"\d+", version)][:4]
nums += [0] * (4 - len(nums))
tup = ", ".join(map(str, nums))

info = f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers=({tup}), prodvers=({tup}), mask=0x3f, flags=0x0, OS=0x40004,
                    fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040904B0', [
      StringStruct('CompanyName', 'TEKTON'),
      StringStruct('FileDescription', 'TEKTON Print & Document Studio'),
      StringStruct('FileVersion', '{version}'),
      StringStruct('InternalName', 'TEKTON'),
      StringStruct('OriginalFilename', 'TEKTON.exe'),
      StringStruct('ProductName', 'TEKTON Print & Document Studio'),
      StringStruct('ProductVersion', '{version}')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""
open(os.path.join(ROOT, "packaging", "version_info.txt"), "w", encoding="utf-8").write(info)
sys.stdout.write(version)
