"""
TEKTON — Print & PDF Studio
Batch printing with per-file settings and preview, plus a PDF Studio for editing PDFs.

Run:       .venv\\Scripts\\python tekton.py          (or the desktop shortcut)
Debug:     .venv\\Scripts\\python tekton.py --debug  (opens WebView dev tools)
"""
import os
import sys
import threading
import traceback
from datetime import datetime

from core.config import APP_NAME, APP_SUBTITLE, APP_VERSION, BASE_DIR, LOG_DIR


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
        from app.window_chrome import WindowChrome
        DesktopIntegration.set_taskbar_identity()     # own taskbar button (before any window)
        threading.Thread(target=DesktopIntegration.retag_shortcuts, daemon=True).start()   # keep pinned icons grouped
        self.icon = Branding.ensure_icon()             # rebuilds icons when assets/logo.png changes
        from app.splash import SplashScreen
        self.chrome = WindowChrome()                   # frameless window: our own title bar + controls
        self.splash = SplashScreen(APP_VERSION)        # small loading window shown first
        self.bridge = Bridge(chrome=self.chrome, splash=self.splash)
        self.debug = debug
        self.window = None

    def run(self):
        import webview
        self._patch_webview2()
        # 1) the splash: only the loading card, on its own, straight away
        self.splash.create(webview, show_main=lambda: self.window.show())
        # 2) the main window loads hidden behind it and appears when ready (Bridge.app_ready)
        self.window = webview.create_window(
            f"{APP_NAME} — {APP_SUBTITLE}", "web/index.html", js_api=self.bridge,
            width=self.WIDTH, height=self.HEIGHT, min_size=self.MIN_SIZE, background_color="#E9E2D4",
            frameless=True, easy_drag=False, hidden=True)  # no Windows title bar; the top bar drags the window
        self.chrome.attach(self.window)                   # fit + centre on show, maximise, resize, rounded corners
        self.bridge.attach(self.window)
        self.window.events.closing += self._on_closing
        self.window.events.closed += self.bridge.shutdown
        webview.start(http_server=True, debug=self.debug, icon=self.icon)

    # ------------------------------------------------------------------
    @staticmethod
    def _patch_webview2():
        """pywebview switches off the browser's right-click menu unless debug is on. The Documents editor
        needs it (spelling suggestions, cut / copy / paste), so switch it back on inside pywebview's own
        WebView2 set-up — that code already runs on the window's thread, so nothing can deadlock.
        (The page itself blocks the menu everywhere except text fields and the editor.)"""
        try:
            from webview.platforms import edgechromium
        except Exception:
            return                                            # not Windows / not WebView2: nothing to do
        original = edgechromium.EdgeChrome.on_webview_ready
        if getattr(original, "_tekton", False):
            return

        def on_webview_ready(self, sender, args):
            original(self, sender, args)
            try:
                if args.IsSuccess:
                    sender.CoreWebView2.Settings.AreDefaultContextMenusEnabled = True
            except Exception:
                pass                                          # only the right-click menu is missing
        on_webview_ready._tekton = True
        edgechromium.EdgeChrome.on_webview_ready = on_webview_ready

    def _on_closing(self):
        if self.bridge.is_printing():
            return self.window.create_confirmation_dialog(APP_NAME, "Printing is in progress. Quit anyway?")
        return True


if __name__ == "__main__":
    try:
        TektonApp(debug="--debug" in sys.argv).run()
    except Exception:
        crash(traceback.format_exc())
