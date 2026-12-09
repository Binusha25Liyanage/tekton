@echo off
rem ===================================================================
rem  TEKTON - build the installer you can share (one .exe file)
rem
rem  Result:  Output\TEKTON_Setup_<version>.exe
rem  Needs:   the project .venv (Python 3.12) and Inno Setup 6.3+ (free)
rem  Double-click this file, or run it from cmd in the project folder.
rem ===================================================================
setlocal
cd /d "%~dp0"
title TEKTON - build installer

set "PY=%~dp0.venv\Scripts\python.exe"
if exist "%PY%" goto :have_venv
echo [!] The .venv folder was not found. Create it first:
echo       py -3.12 -m venv .venv
echo       .venv\Scripts\pip install -r requirements.txt
goto :fail

:have_venv
echo [1/5] Checking packages ...
"%PY%" -m pip install -q -r requirements.txt pyinstaller
if errorlevel 1 goto :fail

echo [2/5] Preparing icons and version ...
"%PY%" -c "from core.shell import Branding; Branding.ensure_icon()"
if errorlevel 1 goto :fail
set "VERSION="
"%PY%" packaging\make_version_info.py > "%TEMP%\tekton_version.txt"
if errorlevel 1 goto :fail
set /p VERSION=<"%TEMP%\tekton_version.txt"
if not defined VERSION goto :fail
echo        TEKTON %VERSION%

echo [3/5] Building TEKTON.exe - this takes a few minutes ...
"%PY%" -m PyInstaller --noconfirm --clean --log-level WARN --distpath dist --workpath build packaging\tekton.spec
if errorlevel 1 goto :fail

echo [4/5] Finding Inno Setup ...
set "ISCC="
if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" set "ISCC=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"
if defined ISCC goto :have_iscc
echo [!] Inno Setup 6 is not installed. It is free - install it once with:
echo       winget install JRSoftware.InnoSetup
echo     or download it from https://jrsoftware.org/isdl.php
echo     then run build_installer.bat again. (dist\TEKTON\TEKTON.exe is already built.)
goto :fail

:have_iscc
echo [5/5] Building the installer ...
"%ISCC%" /Qp /DAppVersion=%VERSION% packaging\installer\tekton.iss
if errorlevel 1 goto :fail

echo.
echo  ==============================================================
echo   Done:  Output\TEKTON_Setup_%VERSION%.exe
echo   Send this one file. The other person double-clicks it.
echo  ==============================================================
explorer /select,"%~dp0Output\TEKTON_Setup_%VERSION%.exe"
pause
exit /b 0

:fail
echo.
echo  Build stopped - see the message above.
pause
exit /b 1
