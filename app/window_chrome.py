"""
WindowChrome — the frameless TEKTON window (no Windows title bar).

The dark top bar of the page acts as the title bar (pywebview drag region); this class does
the parts the page cannot: fit + centre on start, minimise, maximise to the working area
(a frameless window would otherwise cover the taskbar), resizing from the page's edge
handles, and Windows 11 rounded corners with a thin border.

Every change to the form runs on the window's own thread with BeginInvoke (never blocks);
resizing uses SetWindowPos, which is safe from any thread.
"""
import ctypes


class WindowChrome:
    MIN_W, MIN_H = 1180, 720           # logical pixels, same as the window's min_size
    BORDER = 0x002A3A44                # COLORREF (0x00BBGGRR) for the Windows 11 window border

    def __init__(self):
        self.window = None
        self.form = None
        self.hwnd = None
        self.maximized = False
        self._restore = None
        self._min_phys = None

    def attach(self, window):
        self.window = window
        window.events.shown += self._on_shown

    # ------------------------------------------------------------------
    def _ui(self, fn):
        """Run fn on the window's thread without waiting."""
        try:
            from System import Action

            def safe():
                try:
                    fn()
                except Exception:
                    pass
            self.form.BeginInvoke(Action(safe))
        except Exception:
            pass

    @property
    def scale(self):
        return float(getattr(self.form, "_scale", 1.0) or 1.0)

    def _working_area(self):
        import System.Windows.Forms as WinForms
        return WinForms.Screen.FromControl(self.form).WorkingArea

    # ------------------------------------------------------------------
    def _on_shown(self):
        self.form = self.window.native

        def setup():
            from System.Drawing import Point, Size
            self.hwnd = int(self.form.Handle.ToInt64())
            self.windows11_frame(self.hwnd)
            wa = self._working_area()
            if wa.Width < 1300 or wa.Height < 760:                 # small laptop screen: use all of it
                self.form.MinimumSize = Size(min(self.form.MinimumSize.Width, wa.Width),
                                             min(self.form.MinimumSize.Height, wa.Height))
                self._maximize_now()
                return
            max_w, max_h = int(wa.Width * 0.94), int(wa.Height * 0.94)
            self.form.MinimumSize = Size(min(self.form.MinimumSize.Width, max_w),
                                         min(self.form.MinimumSize.Height, max_h))
            w, h = min(self.form.Width, max_w), min(self.form.Height, max_h)
            self._min_phys = (self.form.MinimumSize.Width, self.form.MinimumSize.Height)
            self.form.Size = Size(w, h)
            self.form.Location = Point(wa.X + (wa.Width - w) // 2, wa.Y + (wa.Height - h) // 2)
        self._ui(setup)

    @classmethod
    def windows11_frame(cls, hwnd):
        """Rounded corners + a thin border on Windows 11 (ignored on Windows 10). Also used by the splash."""
        try:
            from ctypes import wintypes
            dwm = ctypes.windll.dwmapi
            dwm.DwmSetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
            corner = ctypes.c_int(2)                                # DWMWCP_ROUND
            dwm.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(corner), 4)
            color = ctypes.c_uint(cls.BORDER)
            dwm.DwmSetWindowAttribute(hwnd, 34, ctypes.byref(color), 4)
        except Exception:
            pass

    # ------------------------------------------------------------------
    def state(self):
        s = self.scale
        mw, mh = self._min_phys or (int(self.MIN_W * s), int(self.MIN_H * s))
        return {"frameless": True, "maximized": self.maximized, "min": [int(mw / s), int(mh / s)]}

    def minimize(self):
        self.window.minimize()

    def _maximize_now(self):
        self._restore = self.form.Bounds
        self.form.Bounds = self._working_area()                     # not the whole screen: keep the taskbar
        self.maximized = True

    def toggle_maximize(self):
        """Maximise to the working area / restore. Returns the new state."""
        if self.form is None:
            return False
        if self.maximized:
            self.maximized = False

            def restore():
                if self._restore is not None:
                    self.form.Bounds = self._restore
            self._ui(restore)
        else:
            self.maximized = True
            self._ui(self._maximize_now)
        return self.maximized

    def set_bounds(self, x, y, w, h):
        """Resize from the page's edge handles (logical pixels in, physical pixels out)."""
        if not self.hwnd or self.maximized:
            return
        s = self.scale
        min_w, min_h = self._min_phys or (int(self.MIN_W * s), int(self.MIN_H * s))
        pw, ph = max(int(w * s), min_w), max(int(h * s), min_h)
        SWP_NOZORDER, SWP_NOACTIVATE = 0x0004, 0x0010
        ctypes.windll.user32.SetWindowPos(self.hwnd, 0, int(x * s), int(y * s), pw, ph,
                                          SWP_NOZORDER | SWP_NOACTIVATE)
