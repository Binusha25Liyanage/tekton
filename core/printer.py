"""
Printer access.

    Printer      one Windows printer: status, connection check, driver settings (DEVMODE)
    PrintJob     prints ONE document as one Windows job
    JobMonitor   background thread that follows submitted jobs in the Windows queue
"""
import re
import subprocess
import threading
import time

import pywintypes
import win32con
import win32gui
import win32print
import win32serviceutil
import win32ui
from PIL import ImageWin

from .config import INFO, OK, WARN, ERROR, STEP, CREATE_NO_WINDOW, PAPERS, SIDES, COLORS, DMPAPER_TO_NAME
from .layout import SheetComposer, mm_to_px

HORZRES, VERTRES, LOGPIXELSX = 8, 10, 88
DC_PAPERS = 2


class PrinterConnectionError(Exception):
    """Windows could not open a device context for the printer."""


class Cancelled(Exception):
    """The user pressed Stop."""


def flags_text(value, table, empty="Ready"):
    return ", ".join(t for bit, t in table.items() if value & bit) or empty


# =====================================================================
#  Printer
# =====================================================================
class Printer:
    STATUS = {
        0x1: "Paused", 0x2: "Error", 0x4: "Pending deletion", 0x8: "Paper jam",
        0x10: "Out of paper", 0x20: "Manual feed", 0x40: "Paper problem", 0x80: "Offline",
        0x100: "I/O active", 0x200: "Busy", 0x400: "Printing", 0x800: "Output bin full",
        0x1000: "Not available", 0x2000: "Waiting", 0x4000: "Processing",
        0x8000: "Initializing", 0x10000: "Warming up", 0x20000: "Toner low",
        0x40000: "No toner", 0x80000: "Page punt", 0x100000: "User intervention required",
        0x200000: "Out of memory", 0x400000: "Door open", 0x800000: "Server unknown",
        0x1000000: "Power save",
    }
    BAD = (0x1 | 0x2 | 0x8 | 0x10 | 0x40 | 0x80 | 0x800 | 0x1000 | 0x40000 |
           0x100000 | 0x400000 | 0x800000)
    ATTR_WORK_OFFLINE = 0x400

    def __init__(self, name):
        self.name = name

    # ---------- class-level queries ----------
    @staticmethod
    def installed():
        flags = win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS
        return [p[2] for p in win32print.EnumPrinters(flags)]

    @staticmethod
    def default_name():
        try:
            return win32print.GetDefaultPrinter()
        except Exception:
            return ""

    @staticmethod
    def spooler_running():
        try:
            return win32serviceutil.QueryServiceStatus("Spooler")[1] == 4
        except Exception:
            return None

    @staticmethod
    def ping(host):
        try:
            r = subprocess.run(["ping", "-n", "1", "-w", "1500", host], capture_output=True,
                               text=True, creationflags=CREATE_NO_WINDOW, timeout=5)
            return r.returncode == 0 and "TTL=" in r.stdout.upper()
        except Exception:
            return False

    # ---------- this printer ----------
    @property
    def exists(self):
        return bool(self.name) and self.name in self.installed()

    def info(self):
        h = win32print.OpenPrinter(self.name)
        try:
            return win32print.GetPrinter(h, 2)
        finally:
            win32print.ClosePrinter(h)

    def status(self):
        """Short status for the top-bar badge: {name, text, level}."""
        if not self.name:
            return {"name": "No printer", "text": "Not found", "level": "error"}
        try:
            info = self.info()
        except Exception:
            return {"name": self.name, "text": "Not connected", "level": "error"}
        st = info.get("Status", 0)
        if info.get("Attributes", 0) & self.ATTR_WORK_OFFLINE:
            return {"name": self.name, "text": "Offline", "level": "error"}
        if st & self.BAD:
            return {"name": self.name, "text": flags_text(st, self.STATUS), "level": "error"}
        jobs = info.get("cJobs", 0)
        if jobs:
            return {"name": self.name, "text": f"Ready · {jobs} in queue", "level": "warn"}
        return {"name": self.name, "text": "Ready", "level": "ok"}

    def supported_papers(self):
        try:
            port = self.info().get("pPortName") or ""
            return set(win32print.DeviceCapabilities(self.name, port, DC_PAPERS))
        except Exception:
            return None

    def check(self, log):
        """Full connection check, logged step by step. Returns True if printing should work."""
        log(STEP, f"Checking printer '{self.name}'")
        sp = self.spooler_running()
        if sp is False:
            log(ERROR, "Windows 'Print Spooler' service is NOT running. "
                       "Start it: Win+R → services.msc → Print Spooler → Start.")
            return False
        if sp:
            log(OK, "Print Spooler service is running")
        try:
            info = self.info()
        except Exception as e:
            if getattr(e, "winerror", None) == 1801:
                log(ERROR, f"No printer named '{self.name}' exists right now (removed, renamed or re-detected).")
                log(INFO, "Printers Windows has now: " + " | ".join(self.installed()))
            else:
                log(ERROR, f"Cannot connect to the printer driver: {e}")
            return False

        port = info.get("pPortName") or ""
        log(INFO, f"Driver: {info.get('pDriverName')} | Port: {port} | Jobs waiting in queue: {info.get('cJobs', 0)}")
        ok = True
        if info.get("Attributes", 0) & self.ATTR_WORK_OFFLINE:
            log(ERROR, "Printer is set to 'Use Printer Offline'. Open Print Queue → Printer menu → untick it.")
            ok = False
        st = info.get("Status", 0)
        if st & self.BAD:
            log(ERROR, f"Printer reports: {flags_text(st, self.STATUS)}")
            ok = False
        else:
            log(OK, f"Printer reports: {flags_text(st, self.STATUS)}")

        ip = re.search(r"(\d{1,3}(?:\.\d{1,3}){3})", port)
        if ip:
            if self.ping(ip.group(1)):
                log(OK, f"Network printer at {ip.group(1)} is reachable (ping OK)")
            else:
                log(ERROR, f"Network printer at {ip.group(1)} does NOT respond to ping.")
                ok = False
        elif port.upper().startswith("WSD"):
            log(WARN, "WSD network port: Windows may show 'Ready' even when the printer is off.")
        elif port.upper().startswith("USB"):
            log(INFO, "USB printer: make sure the cable is connected and the printer is on.")
        if info.get("cJobs", 0) > 0:
            log(WARN, f"{info['cJobs']} old job(s) waiting in the queue — a stuck job blocks new ones. "
                      "Use 'Open Print Queue' to cancel them.")
        log(OK if ok else ERROR, "Printer check passed ✔" if ok else "Printer check found problems ✖")
        return ok

    def open_queue_window(self):
        subprocess.Popen(["rundll32", "printui.dll,PrintUIEntry", "/o", "/n", self.name])

    # ---------- DEVMODE (driver settings) ----------
    def fresh_devmode(self):
        h = win32print.OpenPrinter(self.name)
        try:
            return win32print.GetPrinter(h, 2)["pDevMode"]
        finally:
            win32print.ClosePrinter(h)

    def copy_devmode(self, base):
        """New driver-validated DEVMODE initialised from `base`."""
        new = self.fresh_devmode()
        if base is None or new is None:
            return new
        h = win32print.OpenPrinter(self.name)
        try:
            win32print.DocumentProperties(0, h, self.name, new, base,
                                          win32con.DM_IN_BUFFER | win32con.DM_OUT_BUFFER)
        finally:
            win32print.ClosePrinter(h)
        return new

    def properties_dialog(self, hwnd, base):
        """Shows the driver's own Properties dialog. Returns the new DEVMODE or None."""
        base = base or self.fresh_devmode()
        out = self.fresh_devmode()
        h = win32print.OpenPrinter(self.name)
        try:
            ret = win32print.DocumentProperties(
                hwnd, h, self.name, out, base,
                win32con.DM_IN_PROMPT | win32con.DM_IN_BUFFER | win32con.DM_OUT_BUFFER)
        finally:
            win32print.ClosePrinter(h)
        return out if ret == 1 else None

    @staticmethod
    def devmode_paper_name(dm):
        try:
            return DMPAPER_TO_NAME.get(dm.PaperSize)
        except Exception:
            return None

    @staticmethod
    def apply_settings(dm, s):
        """Write resolved PrintSettings into a DEVMODE."""
        if dm is None:
            return
        if s.paper_res:
            dm.PaperSize = PAPERS[s.paper_res][0]
            dm.Fields |= win32con.DM_PAPERSIZE
        if s.orient_res:
            dm.Orientation = (win32con.DMORIENT_LANDSCAPE if s.orient_res == "Landscape"
                              else win32con.DMORIENT_PORTRAIT)
            dm.Fields |= win32con.DM_ORIENTATION
        duplex = SIDES.get(s["sides"])
        if duplex:
            dm.Duplex = duplex
            dm.Fields |= win32con.DM_DUPLEX
        color = COLORS.get(s["color"])
        if color:
            dm.Color = color
            dm.Fields |= win32con.DM_COLOR
        dm.Copies = 1                       # copies are done by TEKTON so collate works everywhere
        dm.Fields |= win32con.DM_COPIES

    def open_dc(self, devmode, log):
        log(INFO, "Connecting to printer driver…")
        try:
            return win32gui.CreateDC("WINSPOOL", self.name, devmode)
        except pywintypes.error as e:
            if devmode is None:
                raise PrinterConnectionError(f"{e.winerror}: {e.strerror}") from e
            log(WARN, f"Driver refused these settings ({e.winerror}: {e.strerror}). "
                      "Retrying with the printer's default settings…")
        try:
            return win32gui.CreateDC("WINSPOOL", self.name, None)
        except pywintypes.error as e:
            raise PrinterConnectionError(f"{e.winerror}: {e.strerror}") from e

    def find_job_id(self, doc_name):
        try:
            h = win32print.OpenPrinter(self.name)
            try:
                jobs = win32print.EnumJobs(h, 0, 999, 1)
            finally:
                win32print.ClosePrinter(h)
            ids = [j["JobId"] for j in jobs if j.get("pDocument") == doc_name]
            return max(ids) if ids else None
        except Exception:
            return None


# =====================================================================
#  PrintJob
# =====================================================================
class PrintJob:
    """Prints one document as one Windows job (its own paper/orientation)."""

    def __init__(self, printer, devmode, settings, doc, log, stop_event):
        self.printer = printer
        self.devmode = devmode
        self.s = settings
        self.doc = doc
        self.log = log
        self.stop = stop_event
        self.sheet_no = 0
        self.job_id = None

    def run(self):
        """Returns (job_id, sheet_count)."""
        dc = win32ui.CreateDCFromHandle(self.printer.open_dc(self.devmode, self.log))
        started = False
        try:
            pw, ph = dc.GetDeviceCaps(HORZRES), dc.GetDeviceCaps(VERTRES)
            ddpi = dc.GetDeviceCaps(LOGPIXELSX)
            cdpi = min(int(self.s["quality"]), ddpi)
            cw, ch = max(1, round(pw * cdpi / ddpi)), max(1, round(ph * cdpi / ddpi))
            landscape = pw > ph
            self.log(OK, f"Printer connected — printable area {pw}×{ph} px @ {ddpi} dpi "
                         f"({'landscape' if landscape else 'portrait'})")
            if self.s.orient_res and landscape != (self.s.orient_res == "Landscape"):
                self.log(WARN, f"Driver did not switch to {self.s.orient_res} — pages are fitted to the paper anyway")
            composer = SheetComposer(self.s, cw, ch, cdpi, mm_to_px(self.s.get("margin_mm", 0), cdpi))
            duplex = self.devmode is not None and getattr(self.devmode, "Duplex", 1) in (2, 3)

            self.job_id = dc.StartDoc(self.doc.name)
            started = True
            if not isinstance(self.job_id, int) or self.job_id <= 0:
                self.job_id = None
            self.log(INFO, f"Print job started{f' (job #{self.job_id})' if self.job_id else ''}")

            copies = max(1, int(self.s["copies"]))
            if self.s.get("collate", True):
                for c in range(copies):
                    count = 0
                    for sheet in composer.sheets(self.doc, self.stop):
                        self._out(dc, sheet, pw, ph)
                        count += 1
                    if duplex and count % 2 == 1 and c < copies - 1:
                        self._blank(dc)
            else:
                for sheet in composer.sheets(self.doc, self.stop):
                    for _ in range(copies):
                        self._out(dc, sheet, pw, ph)
            if self.stop.is_set():
                raise Cancelled()
            dc.EndDoc()
            started = False
            if self.sheet_no == 0:
                self.log(WARN, "Nothing was printed — check the Pages setting")
            return self.job_id or self.printer.find_job_id(self.doc.name), self.sheet_no
        finally:
            if started:
                self.log(WARN, "Job aborted — cancelling it in the print queue")
                try:
                    dc.AbortDoc()
                except Exception:
                    pass
            dc.DeleteDC()

    def _out(self, dc, sheet, pw, ph):
        if self.stop.is_set():
            raise Cancelled()
        dc.StartPage()
        ImageWin.Dib(sheet).draw(dc.GetHandleOutput(), (0, 0, pw, ph))
        dc.EndPage()
        self.sheet_no += 1
        self.log(INFO, f"Sheet {self.sheet_no} sent to print queue")

    def _blank(self, dc):
        dc.StartPage()
        dc.EndPage()
        self.sheet_no += 1
        self.log(INFO, f"Blank sheet {self.sheet_no} added (duplex copy separator)")


# =====================================================================
#  JobMonitor
# =====================================================================
class JobMonitor:
    """Follows submitted jobs in the Windows print queue and logs every status change."""

    STATUS = {
        0x1: "Paused", 0x2: "Error", 0x4: "Deleting", 0x8: "Spooling", 0x10: "Printing",
        0x20: "Printer offline", 0x40: "Out of paper", 0x80: "Printed", 0x100: "Deleted",
        0x200: "Blocked", 0x400: "User intervention required", 0x800: "Restarting",
        0x1000: "Complete", 0x2000: "Retained",
    }
    BAD = 0x1 | 0x2 | 0x20 | 0x40 | 0x200 | 0x400
    DONE = 0x80 | 0x1000
    STUCK_SECONDS = 90
    POLL_SECONDS = 1.5

    def __init__(self, log, on_finished=None):
        self.log = log
        self.on_finished = on_finished
        self._jobs = {}
        self._lock = threading.Lock()

    def start(self):
        threading.Thread(target=self._loop, daemon=True, name="JobMonitor").start()
        return self

    def watch(self, printer_name, job_id, doc_name):
        with self._lock:
            self._jobs[(printer_name, job_id)] = {"name": doc_name, "last": None,
                                                  "start": time.time(), "stuck": False}

    def _done(self, key):
        with self._lock:
            self._jobs.pop(key, None)
        if self.on_finished:
            self.on_finished()

    def _loop(self):
        while True:
            time.sleep(self.POLL_SECONDS)
            with self._lock:
                items = list(self._jobs.items())
            for key, j in items:
                self._poll(key, j)

    def _poll(self, key, j):
        printer, jid = key
        name = j["name"]
        try:
            h = win32print.OpenPrinter(printer)
            try:
                try:
                    job = win32print.GetJob(h, jid, 1)
                except pywintypes.error:
                    job = None
            finally:
                win32print.ClosePrinter(h)
        except Exception as e:
            self.log(ERROR, f"Job #{jid} '{name}': lost connection to printer ({e})")
            return self._done(key)
        if job is None:
            self.log(OK, f"Job #{jid} '{name}': accepted by the printer ✔")
            return self._done(key)
        st = job.get("Status", 0)
        text = flags_text(st, self.STATUS, empty="Waiting in queue")
        if job.get("pStatus"):
            text += f" — {job['pStatus']}"
        if text != j["last"]:
            self.log(ERROR if st & self.BAD else INFO,
                     f"Job #{jid} '{name}': {text} ({job.get('PagesPrinted', 0)}/{job.get('TotalPages', 0)} pages)")
            j["last"] = text
        if st & self.DONE:
            self.log(OK, f"Job #{jid} '{name}': printed ✔")
            return self._done(key)
        if not j["stuck"] and time.time() - j["start"] > self.STUCK_SECONDS:
            j["stuck"] = True
            self.log(WARN, f"Job #{jid} '{name}' still in the queue after {self.STUCK_SECONDS}s — "
                           "printer off/disconnected or blocked by an older job.")
