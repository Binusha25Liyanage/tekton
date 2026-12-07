"""PrintRun — one batch print: prepare (convert/detect), group by paper, print each file, report."""
import threading
import time
import traceback

from core.config import INFO, OK, WARN, ERROR, STEP, PAPERS, PAPER_ORDER
from core.printer import PrintJob, PrinterConnectionError, Cancelled


class PrintRun:
    def __init__(self, printer, base_devmode, panel, items, bus, monitor, ask, on_rows_changed):
        self.printer = printer
        self.base_dm = base_devmode
        self.panel = dict(panel)
        self.jobs = [(it, it.settings(self.panel)) for it in items]   # snapshot now
        self.bus = bus
        self.log = bus.log
        self.monitor = monitor
        self.ask = ask                       # ask(title, message, paper) -> bool (blocks)
        self.on_rows_changed = on_rows_changed
        self.stop_event = threading.Event()
        self.running = False
        self.errors, self.sent = [], 0

    def start(self):
        self.running = True
        self.bus.emit("printing", active=True, total=len(self.jobs))
        threading.Thread(target=self._run, daemon=True, name="PrintRun").start()

    def stop(self):
        if self.running:
            self.stop_event.set()
            self.log(WARN, "Stop requested — finishing the current sheet then stopping…")

    # ------------------------------------------------------------------
    def _run(self):
        import pythoncom
        pythoncom.CoInitialize()
        t0 = time.time()
        try:
            self.log(STEP, f"=== Print run: {len(self.jobs)} file(s) → '{self.printer.name}' ===")
            prepared = self._prepare()
            if self.panel["group_by_paper"]:
                prepared = self._group(prepared)
            self._print_all(prepared)
        except Exception as ex:
            self.errors.append(str(ex))
            self.log(ERROR, f"Run failed: {ex}")
        finally:
            pythoncom.CoUninitialize()
            self.running = False
        self.log(STEP if not self.errors else WARN,
                 f"=== Run finished in {time.time() - t0:.1f}s: {self.sent} sent, {len(self.errors)} failed ===")
        self.bus.emit("printing", active=False, sent=self.sent, errors=self.errors[:15])

    def _prepare(self):
        """Convert Office files, analyse the rest, resolve Auto settings."""
        prepared = []
        for it, s in self.jobs:
            d = it.doc
            fallback = False
            if d.needs_conversion:
                self.log(INFO, f"Converting {d.name} with Microsoft {d.app_name}"
                               + (" (fit columns to width)" if d.kind == "excel" and s["excel_fit_width"] else "") + "…")
                self.bus.emit("progress", value=0, max=len(self.jobs), label=f"Converting {d.name}…")
                try:
                    d.load(convert=True, excel_fit_width=s["excel_fit_width"])
                    self.log(OK, f"Converted — {d.info}")
                except Exception as ex:
                    self.log(WARN, f"{d.app_name} conversion failed ({ex}) — using the default app; settings will NOT apply.")
                    fallback = True
            elif not d.loaded:
                try:
                    d.load()
                except Exception as ex:
                    self.log(ERROR, f"Cannot read {d.name}: {ex}")
            prepared.append((it, s.resolve(d), fallback))
        self.on_rows_changed()
        return prepared

    def _group(self, prepared):
        order = {name: i for i, name in enumerate(PAPER_ORDER)}
        prepared = sorted(prepared, key=lambda t: order.get(t[1].paper_res, -1))
        groups = []
        for _, s, _ in prepared:
            g = s.paper_res or "printer paper"
            if g not in groups:
                groups.append(g)
        self.log(INFO, "Grouped by paper: " + " → ".join(groups))
        return prepared

    def _print_all(self, prepared):
        supported = self.printer.supported_papers()
        prev_paper = object()
        total = len(prepared)
        for n, (it, s, fallback) in enumerate(prepared, 1):
            if self.stop_event.is_set():
                self.log(WARN, f"Stopped — {total - n + 1} file(s) not printed")
                break
            paper = s.paper_res
            if self.panel["group_by_paper"] and self.panel["pause_between_groups"] and n > 1 and paper != prev_paper:
                count = sum(1 for _, ss, _ in prepared[n - 1:] if ss.paper_res == paper)
                self.log(STEP, f"Paper change → {paper or 'printer paper'} — waiting for you")
                if not self.ask(f"Load {paper or 'default'} paper",
                                f"Next: {count} file(s) on {paper or 'the printer default'} paper. "
                                "Load that paper, then press OK. Cancel stops printing.", paper):
                    self.log(WARN, "Stopped at paper change by user")
                    break
            prev_paper = paper
            if not self._print_one(n, total, it, s, fallback, supported):
                break
            self.bus.emit("progress", value=n, max=total, label=f"Printing {n}/{total}: {it.doc.name}")

    def _print_one(self, n, total, it, s, fallback, supported):
        """Returns False when the whole run must stop."""
        name = it.doc.name
        self.bus.emit("progress", value=n - 1, max=total, label=f"Printing {n}/{total}: {name}")
        self.log(STEP, f"[{n}/{total}] {name}")
        self.log(INFO, f"{s.summary()}   (set by: {it.source()})")
        if s.paper_res and supported and PAPERS[s.paper_res][0] not in supported:
            self.log(WARN, f"This printer's driver does not list {s.paper_res} paper — it may print on the default paper.")
        try:
            if fallback:
                import win32api
                for _ in range(max(1, int(s["copies"]))):
                    win32api.ShellExecute(0, "print", it.path, None, ".", 0)
                    time.sleep(2)
                self.log(INFO, "Handed to the default app (default printer, can't be tracked)")
                self.sent += 1
                return True
            dm = self.printer.copy_devmode(self.base_dm)
            self.printer.apply_settings(dm, s)
            job_id, sheets = PrintJob(self.printer, dm, s, it.doc, self.log, self.stop_event).run()
            self.sent += 1
            if job_id:
                self.log(OK, f"Spooled as job #{job_id} ({sheets} sheet(s)) — tracking it")
                self.monitor.watch(self.printer.name, job_id, name)
            else:
                self.log(OK, f"Sent to spooler ({sheets} sheet(s))")
            return True
        except Cancelled:
            self.log(WARN, f"{name}: cancelled")
            return False
        except PrinterConnectionError as ex:
            self.errors.append(f"{name}: cannot connect to printer ({ex})")
            self.log(ERROR, f"Cannot connect to the printer driver: {ex}")
            self.log(ERROR, "Windows cannot talk to this printer — run stopped. Clear the queue / restart the "
                            "Print Spooler, power-cycle the printer, then Check Printer.")
            return False
        except Exception as ex:
            self.errors.append(f"{name}: {ex}")
            self.log(ERROR, f"FAILED: {ex}")
            for line in traceback.format_exc().strip().splitlines()[-4:]:
                self.log(ERROR, "    " + line.strip())
            return True
