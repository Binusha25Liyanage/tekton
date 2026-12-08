"""
TEKTON — Print & PDF Studio
Batch printing with per-file settings and preview, plus a PDF Studio for editing PDFs.

Run:       .venv\\Scripts\\python tekton.py          (or the desktop shortcut)
Debug:     .venv\\Scripts\\python tekton.py --debug  (opens WebView dev tools)
"""
import os
import sys
import traceback
from datetime import datetime

from core.config import APP_NAME, APP_SUBTITLE, BASE_DIR, LOG_DIR


def crash(text):
    """pythonw has no console — make start-up errors visible."""
    try:
        os.makedirs(LOG_DIR, exist_ok=True)
        with open(os.path.join(LOG_DIR, "crash.log"), "a", encoding="utf-8") as f:
            f.write(f"\n==== {datetime.now()} ====\n{text}\n")
    except Exception:
        pass
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(
            0, f"{APP_NAME} could not start:\n\n{text[-1500:]}\n\nDetails: {LOG_DIR}\\crash.log",
            f"{APP_NAME} — error", 0x10)
    except Exception:
        print(text)


class TektonApp:
    """Creates the window and connects it to the Bridge."""

    WIDTH, HEIGHT, MIN_SIZE = 1440, 900, (1180, 720)

    def __init__(self, debug=False):
        os.chdir(BASE_DIR)
        from core.shell import Branding, DesktopIntegration
        from app.bridge import Bridge
        DesktopIntegration.set_taskbar_identity()     # own taskbar button (before any window)
        self.icon = Branding.ensure_icon()             # rebuilds icons when assets/logo.png changes
        self.bridge = Bridge()
        self.debug = debug
        self.window = None

    def run(self):
        import webview
        self.window = webview.create_window(
            f"{APP_NAME} — {APP_SUBTITLE}", "web/index.html", js_api=self.bridge,
            width=self.WIDTH, height=self.HEIGHT, min_size=self.MIN_SIZE, background_color="#E9E2D4")
        self.bridge.attach(self.window)
        self.window.events.closing += self._on_closing
        self.window.events.closed += self.bridge.shutdown
        self.window.events.loaded += self._enable_context_menu
        webview.start(http_server=True, debug=self.debug, icon=self.icon)

    def _enable_context_menu(self):
        """pywebview switches off the browser's right-click menu unless debug is on. The Documents editor
        needs it (spelling suggestions, cut / copy / paste), so turn it back on for WebView2;
        the page itself blocks the menu everywhere except text fields and the editor."""
        try:
            form = self.window.native
            core = form.browser.webview.CoreWebView2
            from System import Action                      # pythonnet, shipped with pywebview on Windows

            def enable():
                core.Settings.AreDefaultContextMenusEnabled = True
            form.Invoke(Action(enable))
        except Exception as e:                               # never fatal: only the right-click menu is missing
            self.bridge.ui_log("INFO", f"Right-click menu not available: {e}")

    def _on_closing(self):
        if self.bridge.is_printing():
            return self.window.create_confirmation_dialog(APP_NAME, "Printing is in progress. Quit anyway?")
        return True


if __name__ == "__main__":
    try:
        TektonApp(debug="--debug" in sys.argv).run()
    except Exception:
        crash(traceback.format_exc())
