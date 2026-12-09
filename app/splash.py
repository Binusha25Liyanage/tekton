"""
SplashScreen — the small loading window shown while TEKTON starts.

Only the loading card appears (its own small, centred, borderless window). The main window
loads hidden behind it and reports real progress (settings, printers…) through the Bridge;
when it is ready the splash finishes its bar, the main window appears, then the splash closes.

    progress(pct, text)   from the main page while it loads
    finish(show_main)     main page ready -> (minimum time) -> bar to 100% -> main window -> close
A safety timer shows the main window anyway if the page never reports ready.
"""
import json
import threading
import time


class SplashScreen:
    WIDTH, HEIGHT = 560, 380
    MIN_SECONDS = 3.2                 # the splash is shown at least this long (calm, not a flash)
    SAFETY_SECONDS = 25               # main window shown even if the page never says it is ready

    def __init__(self, version):
        self.version = version
        self.window = None
        self._t0 = time.time()
        self._finished = False
        self._lock = threading.Lock()
        self._show_main = None

    def create(self, webview, show_main):
        self._show_main = show_main
        self._t0 = time.time()
        x, y = self.centre(self.WIDTH, self.HEIGHT)
        self.window = webview.create_window(
            "TEKTON", f"web/splash.html?v={self.version}", width=self.WIDTH, height=self.HEIGHT,
            x=x, y=y, frameless=True, easy_drag=False, resizable=False, on_top=True,
            background_color="#F1E9DC")
        self.window.events.shown += self._style
        timer = threading.Timer(self.SAFETY_SECONDS, self.finish)
        timer.daemon = True
        timer.start()
        return self.window

    @staticmethod
    def centre(w, h):
        """Logical position that puts a w×h window in the middle of the main screen's working area
        (the screen without the taskbar). pywebview's own "centre screen" places the window before
        its real size is set, so it lands off-centre — especially with display scaling (125%…)."""
        try:
            import ctypes
            from ctypes import wintypes
            user32 = ctypes.windll.user32
            rect = wintypes.RECT()
            user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0)        # SPI_GETWORKAREA
            scale = 1.0
            if user32.IsProcessDPIAware():                                      # physical pixels -> logical
                try:
                    scale = user32.GetDpiForSystem() / 96
                except Exception:
                    scale = 1.0
            left, top = rect.left / scale, rect.top / scale
            width, height = (rect.right - rect.left) / scale, (rect.bottom - rect.top) / scale
            return int(left + (width - w) / 2), int(top + (height - h) / 2)
        except Exception:
            return None, None                                                  # pywebview centres it

    def _style(self):
        """On show: centre exactly (real size, real screen) + rounded corners and border on Windows 11."""
        try:
            from System import Action
            from System.Drawing import Point
            import System.Windows.Forms as WinForms
            from app.window_chrome import WindowChrome
            form = self.window.native

            def apply():
                try:
                    wa = WinForms.Screen.FromControl(form).WorkingArea                 # physical pixels
                    form.Location = Point(wa.X + (wa.Width - form.Width) // 2, wa.Y + (wa.Height - form.Height) // 2)
                except Exception:
                    pass
                try:
                    WindowChrome.windows11_frame(int(form.Handle.ToInt64()))
                except Exception:
                    pass
            form.BeginInvoke(Action(apply))
        except Exception:
            pass

    def _js(self, code):
        if self.window is None:
            return
        try:
            self.window.evaluate_js(f"window.splashSet && ({code})")
        except Exception:
            pass                                          # the splash is cosmetic: never fatal

    def progress(self, pct, text):
        if not self._finished:
            self._js(f"splashSet({float(pct)}, {json.dumps(text)})")

    def finish(self):
        """Main page is ready (or the safety timer fired)."""
        with self._lock:
            if self._finished:
                return
            self._finished = True
        wait = self.MIN_SECONDS - (time.time() - self._t0)
        if wait > 0:
            time.sleep(wait)
        self._js("splashDone()")
        time.sleep(0.9)                                   # let the bar reach 100% and show "Ready"
        try:
            if self._show_main:
                self._show_main()
        finally:
            time.sleep(0.35)                              # main window painted before the splash goes
            try:
                self.window.destroy()
            except Exception:
                pass
