"""
Bridge — the Facade between the web UI and TEKTON's classes.

Every public method is callable from JavaScript as  window.pywebview.api.<name>(...)
It holds no business logic of its own: it delegates to FileQueue, PrintRun,
PreviewService, StudioSession, Printer, RuleSet, SettingsStore and EventBus.
Internal attributes start with "_" so pywebview does not expose them.
"""
import json
import os
import threading
import time
from datetime import datetime

from core.config import (APP_NAME, APP_VERSION, LOG_DIR, WORK_DIR, INFO, OK, ERROR, STEP,
                         SUPPORTED, CHOICES, PER_FILE_KEYS, DEFAULTS, migrate_legacy_settings,
                         USER_TEMPLATES_DIR, BUILTIN_TEMPLATES_DIR, EDITABLE_DOC_EXT)
from core.documents import CONVERSIONS, DocumentFactory
from core.events import EventBus
from core.printer import Printer, JobMonitor
from core.rules import RuleSet, Rule, EXAMPLE_RULES, describe
from core.settings import PrintSettings, SettingsStore
from app.print_queue import FileQueue
from app.print_run import PrintRun
from app.preview import PreviewService
from app.studio import StudioSession
from app.word import DocxReader, DocxWriter, WordAutomation, TemplateLibrary
from app.pdf_convert import PdfToWordConverter
from app.paste_import import ClipboardFiles, ItemImporter, KINDS
from app.fonts import FontCatalog
from app.dictation import Dictation, LANGUAGES as DICTATION_LANGUAGES


class Bridge:
    def __init__(self, printer_cls=Printer, chrome=None, splash=None):
        self._Printer = printer_cls             # injectable (tests use a fake)
        self._window = None
        self._chrome = chrome                   # WindowChrome (frameless window controls) — None in tests
        self._splash = splash                   # SplashScreen (separate loading window) — None in tests
        self._dictation = Dictation(lambda kind, **kw: self._bus.emit(kind, **kw))   # any-language dictation
        DocxWriter.font_catalog = FontCatalog          # Sinhala text gets a font that has Sinhala letters
        threading.Thread(target=FontCatalog.all, daemon=True).start()   # read installed fonts in the background
        self._importer = ItemImporter(word_reader=DocxReader, word_automation=WordAutomation,
                                      pdf_converter=PdfToWordConverter, document_factory=DocumentFactory)
        migrated = migrate_legacy_settings()
        self._store = SettingsStore()
        self._panel = self._store.panel_defaults()
        self._rules = RuleSet(self._store.get("rules", []))
        self._queue = FileQueue()
        self._preview = PreviewService()
        self._studio = StudioSession()
        self._templates = TemplateLibrary(BUILTIN_TEMPLATES_DIR, USER_TEMPLATES_DIR)
        self._devmodes = {}
        self._run = None
        self._answers = {}
        self._bus = EventBus()
        self._monitor = JobMonitor(self._bus.log, on_finished=self._push_chip)
        self._migrated = migrated

    # ==================================================================
    #  wiring
    # ==================================================================
    def attach(self, window):
        self._window = window
        self._bus.subscribe(self._send_to_page)
        self._bus.start()
        self._monitor.start()

    def _send_to_page(self, batch):
        if self._window is not None:
            self._window.evaluate_js(f"window.TK && TK.app && TK.app.onEvents({json.dumps(batch)})")

    def _log(self, level, msg):
        self._bus.log(level, msg)

    def _printer(self):
        return self._Printer(self._panel.get("printer", ""))

    def _push_rows(self):
        self._bus.emit("files", rows=self.rows())

    def _push_chip(self):
        self._bus.emit("chip", status=self._printer().status())

    def _dialog(self, kind, **kw):
        import webview
        res = self._window.create_file_dialog(getattr(webview.FileDialog, kind), **kw)
        return list(res) if isinstance(res, (list, tuple)) else ([res] if res else [])

    # ==================================================================
    #  startup
    # ==================================================================
    def init(self):
        printers = self._Printer.installed()
        if self._panel.get("printer") not in printers:
            d = self._Printer.default_name()
            self._panel["printer"] = d if d in printers else (printers[0] if printers else "")
        return {
            "app": APP_NAME, "version": APP_VERSION, "settings": self._panel, "choices": CHOICES,
            "perFileKeys": PER_FILE_KEYS, "printers": printers,
            "devmodeCustom": self._panel["printer"] in self._devmodes,
            "rows": self.rows(), "askShortcut": not self._store.get("shortcut_asked"),
            "signature": self._store.get("signature"),
        }

    def startup_check(self):
        self._log(STEP, f"{APP_NAME} v{APP_VERSION} started")
        if self._migrated:
            self._log(OK, "Settings and rules carried over from LAPICIDA")
        if self._Printer.spooler_running() is False:
            self._log(ERROR, "Print Spooler service is NOT running — nothing can print until it is started.")
        return self._printer().status()

    def printer_status(self, name=None):
        return self._Printer(name or self._panel.get("printer", "")).status()

    # ==================================================================
    #  settings panel
    # ==================================================================
    def set_setting(self, key, value):
        if key in DEFAULTS:
            self._panel[key] = SettingsStore.coerce(key, value)
            if key == "printer":
                self._log(INFO, f"Printer selected: {value}")
        return self.rows()

    def save_defaults(self):
        try:
            self._store.data.update(self._panel)
            self._store.data["rules"] = self._rules.to_list()
            self._store.save()
            self._log(OK, "Settings saved as default")
            return True
        except Exception as e:
            self._log(ERROR, f"Could not save settings: {e}")
            return False

    def reset_defaults(self):
        p = self._panel.get("printer")
        self._panel = dict(DEFAULTS, printer=p)
        self._devmodes.pop(p, None)
        self._log(INFO, "Settings reset")
        return {"settings": self._panel, "rows": self.rows(), "devmodeCustom": False}

    # ==================================================================
    #  printers
    # ==================================================================
    def refresh_printers(self):
        printers = self._Printer.installed()
        self._log(INFO, "Printers found: " + (" | ".join(printers) or "none"))
        if self._panel.get("printer") not in printers:
            d = self._Printer.default_name()
            self._panel["printer"] = d if d in printers else (printers[0] if printers else "")
        return {"printers": printers, "printer": self._panel["printer"],
                "devmodeCustom": self._panel["printer"] in self._devmodes}

    def printer_properties(self):
        pr = self._printer()
        if not pr.name:
            return False
        try:
            import win32gui
            hwnd = win32gui.FindWindow(None, self._window.title) if self._window else 0
            dm = pr.properties_dialog(hwnd, self._devmodes.get(pr.name))
            if dm is not None:
                self._devmodes[pr.name] = dm
                self._log(OK, f"Printer properties saved for '{pr.name}' (paper 'Printer setting' uses these)")
        except Exception as e:
            self._log(ERROR, f"Could not open printer properties: {e}")
        return pr.name in self._devmodes

    def check_printer(self):
        pr = self._printer()
        if not pr.exists:
            self._log(ERROR, f"Printer '{pr.name}' is not installed (removed or renamed).")
            self._log(INFO, "Installed printers: " + (" | ".join(self._Printer.installed()) or "none"))
        else:
            pr.check(self._log)
        return pr.status()

    def open_queue(self):
        pr = self._printer()
        if pr.name:
            pr.open_queue_window()
            self._log(INFO, f"Opened print queue for '{pr.name}'")

    def _fallback_paper(self):
        pr = self._printer()
        try:
            dm = self._devmodes.get(pr.name) or pr.fresh_devmode()
        except Exception:
            dm = None
        return pr.devmode_paper_name(dm) if dm is not None else None

    # ==================================================================
    #  print queue (files)
    # ==================================================================
    def rows(self):
        return self._queue.rows(self._panel)

    def add_files(self):
        exts = ";".join("*" + e for e in SUPPORTED)
        return self.add_paths(self._dialog("OPEN", allow_multiple=True,
                                           file_types=(f"Printable files ({exts})", "PDF files (*.pdf)",
                                                       "All files (*.*)")))

    def add_folder(self):
        res = self._dialog("FOLDER")
        if not res:
            return self.rows()
        folder = res[0]
        return self.add_paths(sorted(os.path.join(folder, f) for f in os.listdir(folder)
                                     if os.path.isfile(os.path.join(folder, f))))

    def add_paths(self, paths):
        new = self._queue.add(paths or [], self._rules)
        if new:
            ruled = sum(1 for it in new if it.rule_names)
            self._log(INFO, f"Added {len(new)} file(s)" + (f" — {ruled} matched rules" if ruled else ""))
            threading.Thread(target=self._analyse, args=(new,), daemon=True).start()
        return self.rows()

    def _analyse(self, items):
        for it in items:
            try:
                it.doc.load()
            except Exception as e:
                self._log(ERROR, f"Cannot read {it.doc.name}: {e}")
        self._push_rows()

    def remove(self, ids):
        self._queue.remove(ids)
        return self.rows()

    def clear(self):
        self._queue.clear()
        return self.rows()

    def sort_files(self):
        self._queue.sort_by_name()
        return self.rows()

    def move(self, ids, d):
        self._queue.move(ids, int(d))
        return self.rows()

    def get_files(self, ids):
        sel = self._queue.find(ids)
        if not sel:
            return None
        return {"count": len(sel), "name": sel[0].doc.name, "info": sel[0].doc.info, "manual": dict(sel[0].manual)}

    def edit_files(self, ids, values):
        clean = PrintSettings.clean_overrides(values)
        sel = self._queue.find(ids)
        for it in sel:
            it.manual = dict(clean)
        self._log(INFO, f"Own settings {'set' if clean else 'cleared'} for {len(sel)} file(s)"
                        + (f": {describe(clean)}" if clean else ""))
        return self.rows()

    def reset_files(self, ids):
        return self.edit_files(ids, {})

    # ==================================================================
    #  rules
    # ==================================================================
    def get_rules(self):
        return self._rules.to_list()

    def example_rules(self):
        return [r.to_dict() for r in EXAMPLE_RULES]

    def save_rules(self, rules):
        self._rules = RuleSet([Rule.from_dict(r) for r in (rules or [])])
        try:
            self._store.set("rules", self._rules.to_list())
        except Exception as e:
            self._log(ERROR, f"Could not save rules: {e}")
        hit = self._queue.apply_rules(self._rules)
        self._log(OK, f"Rules saved ({len(self._rules)}) — {hit} file(s) in the list match")
        return self.rows()

    # ==================================================================
    #  preview
    # ==================================================================
    def preview_prepare(self, item_id):
        it = self._queue.get(item_id)
        if it is None:
            return {"error": "File no longer in the list"}
        try:
            was_loaded = it.doc.loaded
            res = self._preview.prepare(it, self._panel, self._fallback_paper())
            if not was_loaded:
                self._push_rows()
            res.update(printer=self._panel.get("printer", ""), dpi=self._panel.get("quality"))
            return res
        except Exception as e:
            return {"error": str(e)}

    def preview_sheet(self, item_id, n, thumb=False):
        return self._preview.sheet(item_id, n, thumb)

    # ==================================================================
    #  printing
    # ==================================================================
    def print_precheck(self, ids):
        pr = self._printer()
        if not pr.exists:
            self._log(ERROR, f"Printer '{pr.name}' is not installed (removed or renamed).")
            self._log(INFO, "Installed printers: " + (" | ".join(self._Printer.installed()) or "none"))
            r = self.refresh_printers()
            return {"ok": False, "printers": r, "error": "The selected printer no longer exists. The list was "
                                                         "refreshed — pick the printer and press Print again."}
        targets = self._queue.find(ids) if ids else list(self._queue)
        if not targets:
            return {"ok": False, "error": "No files to print."}
        for it in targets:
            try:
                it.settings(self._panel).validate()
            except (ValueError, TypeError):
                return {"ok": False, "error": f"Invalid pages / copies for {it.doc.name}"}
        good = pr.check(self._log)
        return {"ok": True, "printerOk": good, "count": len(targets), "printer": pr.name, "selected": bool(ids)}

    def print_start(self, ids):
        if self._run and self._run.running:
            return False
        pr = self._printer()
        targets = self._queue.find(ids) if ids else list(self._queue)
        try:
            base_dm = pr.copy_devmode(self._devmodes.get(pr.name))
        except Exception as e:
            self._log(ERROR, f"Could not read printer settings: {e}")
            return False

        def finished_hook():
            self._push_chip()

        self._run = PrintRun(pr, base_dm, self._panel, targets, self._bus, self._monitor,
                             ask=self._ask, on_rows_changed=self._push_rows)
        self._run.start()
        threading.Thread(target=self._wait_run, args=(self._run, finished_hook), daemon=True).start()
        return True

    def _wait_run(self, run, hook):
        while run.running:
            time.sleep(0.5)
        hook()

    def stop(self):
        if self._run:
            self._run.stop()

    def answer(self, token, ok):
        ev = self._answers.get(token)
        if ev:
            ev["ok"] = bool(ok)
            ev["event"].set()

    def _ask(self, title, message, paper):
        token = f"ask{time.time_ns()}"
        ev = {"event": threading.Event(), "ok": False}
        self._answers[token] = ev
        self._bus.emit("ask", token=token, title=title, message=message, paper=paper or "")
        ev["event"].wait()
        self._answers.pop(token, None)
        return ev["ok"]

    # ==================================================================
    #  PDF Studio
    # ==================================================================
    def studio_open_dialog(self):
        res = self._dialog("OPEN", allow_multiple=False, file_types=("PDF files (*.pdf)", "All files (*.*)"))
        return self.studio_open(res[0]) if res else None

    def studio_open(self, path):
        try:
            doc = self._studio.open(path)
            self._log(INFO, f"PDF Studio: opened {doc['name']} ({len(doc['pages'])} pages)")
            return doc
        except Exception as e:
            self._log(ERROR, f"PDF Studio: cannot open {os.path.basename(path)}: {e}")
            return {"error": str(e)}

    def studio_open_item(self, item_id):
        """Open a print-queue file in the Studio (PDFs directly, images as a page)."""
        it = self._queue.get(item_id)
        if it is None:
            return {"error": "File no longer in the list"}
        if it.doc.kind == "pdf":
            return self.studio_open(it.path)
        if it.doc.kind == "image":
            return {"imagePage": self._studio.image_info(it.path)}
        try:
            if it.doc.needs_conversion:
                self._log(INFO, f"Converting {it.doc.name} to PDF for the Studio…")
                it.doc.load(convert=True, excel_fit_width=self._panel["excel_fit_width"])
            doc = self._studio.open(it.doc.pdf_path)
            doc["name"] = os.path.splitext(it.doc.name)[0] + ".pdf"
            doc["path"] = None                      # converted temp file: force Save As
            return doc
        except Exception as e:
            return {"error": str(e)}

    def studio_add_pdf(self):
        res = self._dialog("OPEN", allow_multiple=True, file_types=("PDF files (*.pdf)",))
        pages = []
        for path in res:
            try:
                pages += self._studio.add_pdf(path)
                self._log(INFO, f"PDF Studio: merged {os.path.basename(path)}")
            except Exception as e:
                self._log(ERROR, f"PDF Studio: cannot merge {os.path.basename(path)}: {e}")
        return pages

    def studio_pick_image(self):
        exts = "*.png;*.jpg;*.jpeg;*.bmp;*.gif;*.webp;*.tif;*.tiff"
        res = self._dialog("OPEN", allow_multiple=False, file_types=(f"Images ({exts})",))
        if not res:
            return None
        try:
            return self._studio.image_info(res[0])
        except Exception as e:
            self._log(ERROR, f"Cannot read image: {e}")
            return None

    def studio_page(self, src, index, rotate=0, scale=1.0, thumb=False):
        return self._studio.render(src, index, rotate, scale, thumb)

    def studio_search(self, query, pages):
        return self._studio.search(query, pages)

    def studio_save(self, pages, path=None, name="document.pdf"):
        if not path:
            res = self._dialog("SAVE", save_filename=name, file_types=("PDF files (*.pdf)",))
            if not res:
                return None
            path = res[0]
            if not path.lower().endswith(".pdf"):
                path += ".pdf"
        try:
            self._studio.save(pages, path)
            self._log(OK, f"PDF Studio: saved {path}")
            return path
        except Exception as e:
            self._log(ERROR, f"PDF Studio: save failed: {e}")
            return {"error": str(e)}

    def studio_send_to_queue(self, pages, name="document.pdf"):
        os.makedirs(WORK_DIR, exist_ok=True)
        base = os.path.splitext(os.path.basename(name))[0]
        path = os.path.join(WORK_DIR, f"{base}_edited_{datetime.now():%H%M%S}.pdf")
        try:
            self._studio.save(pages, path)
        except Exception as e:
            self._log(ERROR, f"PDF Studio: could not prepare the file: {e}")
            return {"error": str(e)}
        self._log(OK, f"PDF Studio: sent {os.path.basename(path)} to the print queue")
        return {"rows": self.add_paths([path]), "path": path}

    def studio_close(self):
        self._studio.close()

    def studio_to_word(self, pages, name="document.pdf"):
        """PDF Studio -> Documents: the pages as currently arranged (order, rotation, deletions,
        annotations included) are saved to a temporary PDF and converted to an editable Word document."""
        os.makedirs(WORK_DIR, exist_ok=True)
        stem = os.path.splitext(os.path.basename(name))[0]
        tmp = os.path.join(WORK_DIR, f"{stem}_to_word_{datetime.now():%H%M%S}.pdf")
        try:
            self._studio.save(pages, tmp)
            return self._pdf_to_doc(tmp, name=f"{stem}.pdf")
        except Exception as e:
            self._log(ERROR, f"PDF Studio: Convert to Word failed: {e}")
            return {"error": str(e)}

    # ==================================================================
    #  Documents (Word editor)
    # ==================================================================
    def docs_templates(self):
        return self._templates.list()

    def docs_template(self, tid):
        try:
            return {"html": self._templates.load(tid)}
        except Exception as e:
            return {"error": str(e)}

    def docs_save_template(self, name, html):
        try:
            path = self._templates.save(name, html)
            self._log(OK, f"Documents: template saved — {name}")
            return {"path": path}
        except Exception as e:
            return {"error": str(e)}

    def docs_open_dialog(self):
        res = self._dialog("OPEN", allow_multiple=False,
                           file_types=("Documents (*.docx;*.doc;*.rtf;*.odt;*.txt;*.pdf)",
                                       "Word documents (*.docx;*.doc)", "PDF files — convert to Word (*.pdf)",
                                       "All files (*.*)"))
        return self.docs_open(res[0]) if res else None

    def _pdf_to_doc(self, path, name=None):
        """PDF -> editor HTML with tables, pictures and page setup (Phase 3)."""
        name = name or os.path.basename(path)
        self._log(STEP, f"Documents: converting {name} to Word (text, tables, pictures)…")
        t0 = time.time()
        res = PdfToWordConverter(path).convert()
        self._log(OK, f"Documents: {name} converted in {time.time() - t0:.1f}s — {res.pages} page(s), "
                      f"{res.tables} table(s), {res.images} picture(s)")
        for w in res.warnings:
            self._log(INFO, f"Documents: {w}")
        stem = os.path.splitext(name)[0]
        return {"name": f"{stem}.docx", "path": None, "base": None, "html": res.html, "page": res.page,
                "converted": True, "stats": {"pages": res.pages, "tables": res.tables,
                                             "images": res.images, "warnings": list(res.warnings)}}

    def docs_open(self, path):
        """Any editable document -> editor HTML (+ the .docx used as the base when saving)."""
        name = os.path.basename(path)
        ext = os.path.splitext(path)[1].lower()
        try:
            if ext == ".pdf":
                return self._pdf_to_doc(path)
            if ext == ".txt":
                with open(path, encoding="utf-8", errors="replace") as f:
                    lines = f.read().splitlines()
                import html as h
                body = "".join(f"<p>{h.escape(ln) or '<br>'}</p>" for ln in lines) or "<p><br></p>"
                self._log(INFO, f"Documents: opened {name}")
                return {"name": os.path.splitext(name)[0] + ".docx", "path": None, "base": None,
                        "html": body, "page": None, "converted": True}
            base = path
            if ext != ".docx":
                self._log(INFO, f"Documents: converting {name} to .docx with Microsoft Word…")
                base = WordAutomation.to_docx(path)
            reader = DocxReader(base)
            html = reader.to_html()
            self._log(INFO, f"Documents: opened {name}")
            return {"name": name if ext == ".docx" else os.path.splitext(name)[0] + ".docx",
                    "path": path if ext == ".docx" else None, "base": base, "html": html,
                    "page": reader.page_setup(), "converted": ext != ".docx"}
        except Exception as e:
            self._log(ERROR, f"Documents: cannot open {name}: {e}")
            return {"error": str(e)}

    def docs_open_item(self, item_id):
        it = self._queue.get(item_id)
        if it is None:
            return {"error": "File no longer in the list"}
        return self.docs_open(it.path)

    def _write_docx(self, html, out, base=None, page=None):
        DocxWriter(base_path=base, page=page).write(html, out)
        return out

    def docs_save(self, html, path=None, base=None, name="Document.docx", page=None):
        """Save as .docx (or .pdf if that is the chosen extension). path=None → Save As dialog."""
        if not path:
            res = self._dialog("SAVE", save_filename=name,
                               file_types=("Word document (*.docx)", "PDF document (*.pdf)"))
            if not res:
                return None
            path = res[0]
        try:
            if path.lower().endswith(".pdf"):
                return self._export_pdf(html, path, base, page)
            if not path.lower().endswith(".docx"):
                path += ".docx"
            self._write_docx(html, path, base, page)
            self._log(OK, f"Documents: saved {path}")
            return {"path": path, "pdf": False}
        except Exception as e:
            self._log(ERROR, f"Documents: save failed: {e}")
            return {"error": str(e)}

    def docs_export_pdf(self, html, base=None, name="Document.pdf", page=None):
        res = self._dialog("SAVE", save_filename=os.path.splitext(name)[0] + ".pdf",
                           file_types=("PDF document (*.pdf)",))
        if not res:
            return None
        path = res[0] if res[0].lower().endswith(".pdf") else res[0] + ".pdf"
        try:
            return self._export_pdf(html, path, base, page)
        except Exception as e:
            self._log(ERROR, f"Documents: PDF export failed: {e}")
            return {"error": f"PDF export needs Microsoft Word. ({e})"}

    def _export_pdf(self, html, path, base, page):
        os.makedirs(WORK_DIR, exist_ok=True)
        tmp = os.path.join(WORK_DIR, f"export_{datetime.now():%H%M%S%f}.docx")
        self._write_docx(html, tmp, base, page)
        self._log(INFO, "Documents: exporting PDF with Microsoft Word…")
        WordAutomation.to_pdf(tmp, path)
        self._log(OK, f"Documents: PDF saved {path}")
        return {"path": path, "pdf": True}

    def docs_send_to_queue(self, html, base=None, name="Document.docx", page=None):
        os.makedirs(WORK_DIR, exist_ok=True)
        stem = os.path.splitext(os.path.basename(name))[0]
        path = os.path.join(WORK_DIR, f"{stem}_edited_{datetime.now():%H%M%S}.docx")
        try:
            self._write_docx(html, path, base, page)
        except Exception as e:
            self._log(ERROR, f"Documents: could not prepare the file: {e}")
            return {"error": str(e)}
        self._log(OK, f"Documents: sent {os.path.basename(path)} to the print queue")
        return {"rows": self.add_paths([path]), "path": path}

    def docs_open_in_word(self, html, path=None, base=None, name="Document.docx", page=None):
        """Saves (to the document's own path, or a work copy) and opens it in Microsoft Word."""
        try:
            if not path:
                os.makedirs(WORK_DIR, exist_ok=True)
                path = os.path.join(WORK_DIR, f"{os.path.splitext(os.path.basename(name))[0]}_{datetime.now():%H%M%S}.docx")
            self._write_docx(html, path, base, page)
            WordAutomation.open_in_word(path)
            self._log(OK, f"Documents: opened in Microsoft Word — {path}")
            return {"path": path}
        except Exception as e:
            self._log(ERROR, f"Documents: could not open in Word: {e}")
            return {"error": str(e)}

    def docs_pick_image(self):
        return self.studio_pick_image()

    # ---------------- fonts (font picker) ----------------
    def docs_fonts(self, refresh=False):
        """Installed fonts (+ which can show Sinhala), the Sinhala default and the recently used fonts."""
        out = FontCatalog.refresh() if refresh else None
        res = FontCatalog.listing()
        res["recent"] = self._store.get("recent_fonts", [])
        if refresh:
            self._log(INFO, f"Documents: {len(out)} fonts installed on this PC")
        return res

    def docs_font_used(self, name):
        recent = [n for n in self._store.get("recent_fonts", []) if n != name]
        self._store.set("recent_fonts", ([name] + recent)[:8])

    # ---------------- combine files (paste from File Explorer / Insert › Combine Files) ----------------
    def _describe_files(self, paths):
        items = [self._importer.describe(p, i) for i, p in enumerate(paths)]
        return {"items": items} if items else None

    def clipboard_files(self):
        """Files copied in File Explorer (folders expanded) with thumbnails, for the order pop-up."""
        paths = ClipboardFiles.read()
        if paths:
            self._log(INFO, f"Documents: {len(paths)} copied file(s) on the clipboard")
        return self._describe_files(paths)

    def docs_pick_files(self):
        exts = ";".join(f"*{e}" for exts, _ in KINDS.values() for e in exts)
        res = self._dialog("OPEN", allow_multiple=True,
                           file_types=(f"Pictures and documents ({exts})", "All files (*.*)"))
        return self._describe_files(ClipboardFiles.expand(res)) if res else None

    def docs_import_item(self, path, opts=None):
        """One item of a combine — returns editor HTML (or an error the pop-up shows per file)."""
        name = os.path.basename(path)
        t0 = time.time()
        try:
            res = self._importer.to_html(path, opts or {})
            self._log(OK, f"Documents: added {name} ({res['kind']}, {time.time() - t0:.1f}s)")
            for w in res["warnings"]:
                self._log(INFO, f"Documents: {w}")
            return res
        except Exception as e:
            self._log(ERROR, f"Documents: could not add {name}: {e}")
            return {"error": str(e)}

    # ---------------- splash window ----------------
    def splash_progress(self, pct, text=""):
        """Main page loading progress -> the splash window. False when there is no splash window."""
        if not self._splash:
            return False
        self._splash.progress(pct, text)
        return True

    def app_ready(self):
        """Main page is ready: the splash finishes, the main window appears, the splash closes.
        Returns once the main window is visible."""
        if self._splash:
            self._splash.finish()
        return True

    # ---------------- window controls (frameless window) ----------------
    def win_state(self):
        return self._chrome.state() if self._chrome else {"frameless": False, "maximized": False}

    def win_minimize(self):
        if self._chrome:
            self._chrome.minimize()

    def win_toggle_max(self):
        return self._chrome.toggle_maximize() if self._chrome else False

    def win_set_bounds(self, x, y, w, h):
        if self._chrome:
            self._chrome.set_bounds(x, y, w, h)

    def win_close(self):
        if self._window is not None:
            self._window.destroy()

    def clipboard_read(self):
        """Clipboard for the ribbon's Paste button: HTML (with formatting), plain text and/or a picture."""
        out = {"html": None, "text": None, "image": None, "imageWidth": None,
               "files": self.clipboard_files()}
        try:
            import win32clipboard
            fmt_html = win32clipboard.RegisterClipboardFormat("HTML Format")
            win32clipboard.OpenClipboard()
            try:
                if win32clipboard.IsClipboardFormatAvailable(fmt_html):
                    raw = win32clipboard.GetClipboardData(fmt_html)
                    out["html"] = self._cf_html_fragment(raw)
                if win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_UNICODETEXT):
                    out["text"] = win32clipboard.GetClipboardData(win32clipboard.CF_UNICODETEXT)
            finally:
                win32clipboard.CloseClipboard()
        except Exception as e:
            self._log(INFO, f"Clipboard: text not readable ({e})")
        try:
            from PIL import ImageGrab
            import base64, io
            img = ImageGrab.grabclipboard()
            if img is not None and hasattr(img, "save"):
                buf = io.BytesIO()
                img.convert("RGB").save(buf, "PNG")
                out["image"] = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
                out["imageWidth"] = img.width
        except Exception as e:
            self._log(INFO, f"Clipboard: picture not readable ({e})")
        if not any((out["html"], out["text"], out["image"], out["files"])):
            return None
        return out

    @staticmethod
    def _cf_html_fragment(raw):
        """Windows CF_HTML -> the copied fragment (between StartFragment / EndFragment)."""
        if isinstance(raw, bytes):
            data = raw
        else:
            data = raw.encode("utf-8", "surrogatepass")
        text = data.decode("utf-8", "replace")
        for a, b in (("<!--StartFragment-->", "<!--EndFragment-->"),):
            if a in text and b in text:
                return text.split(a, 1)[1].split(b, 1)[0]
        import re
        m_s, m_e = re.search(rb"StartFragment:(\d+)", data), re.search(rb"EndFragment:(\d+)", data)
        if m_s and m_e:
            return data[int(m_s.group(1)):int(m_e.group(1))].decode("utf-8", "replace")
        return text

    # ---------------- TEKTON dictation (any language, e.g. Sinhala) ----------------
    def dictation_languages(self):
        return {"languages": [{"code": c, "name": n} for c, n in DICTATION_LANGUAGES],
                "last": self._store.get("dictation_lang", "si-LK"), "running": self._dictation.running}

    def dictation_start(self, lang):
        res = self._dictation.start(lang)
        if res.get("ok"):
            self._store.set("dictation_lang", lang)
            name = dict(DICTATION_LANGUAGES).get(lang, lang)
            self._log(INFO, f"Documents: dictation started — {name}")
        return res

    def dictation_stop(self):
        was = self._dictation.running
        self._dictation.stop()
        if was:
            self._log(INFO, "Documents: dictation stopped")
        return True

    def start_dictation(self):
        """Dictate: opens Windows voice typing (Win+H) — it types into the focused editor."""
        try:
            import win32api, win32con
            VK_LWIN, VK_H = 0x5B, 0x48
            win32api.keybd_event(VK_LWIN, 0, 0, 0)
            win32api.keybd_event(VK_H, 0, 0, 0)
            win32api.keybd_event(VK_H, 0, win32con.KEYEVENTF_KEYUP, 0)
            win32api.keybd_event(VK_LWIN, 0, win32con.KEYEVENTF_KEYUP, 0)
            self._log(INFO, "Documents: Windows voice typing started (Win+H)")
            return {"ok": True}
        except Exception as e:
            return {"error": f"Could not start Windows voice typing ({e}). Press Win+H yourself, "
                             "or turn it on in Settings → Time & language → Speech."}

    def item_editor(self, item_id):
        """Which editor opens a queue file: 'docs' for Word-type files, 'studio' for the rest."""
        it = self._queue.get(item_id)
        if it is None:
            return None
        return "docs" if it.path.lower().endswith(EDITABLE_DOC_EXT) else "studio"

    def save_signature(self, data_url):
        self._store.set("signature", data_url)
        return True

    # ==================================================================
    #  log helpers
    # ==================================================================
    def copy_text(self, text):
        try:
            import win32clipboard
            win32clipboard.OpenClipboard()
            try:
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardText(text, win32clipboard.CF_UNICODETEXT)
            finally:
                win32clipboard.CloseClipboard()
            return True
        except Exception:
            return False

    def save_log(self, text):
        res = self._dialog("SAVE", save_filename=f"tekton_log_{datetime.now():%Y%m%d_%H%M}.txt",
                           file_types=("Text files (*.txt)",))
        if not res:
            return False
        with open(res[0], "w", encoding="utf-8") as f:
            f.write(text)
        self._log(OK, f"Log saved: {res[0]}")
        return True

    def open_log_folder(self):
        os.makedirs(LOG_DIR, exist_ok=True)
        os.startfile(LOG_DIR)

    def ui_log(self, level, msg):
        self._log(level, msg)

    # ==================================================================
    #  shortcut / lifecycle
    # ==================================================================
    def create_shortcut(self):
        from core.shell import DesktopIntegration
        try:
            made = DesktopIntegration.create_shortcuts()
            self._log(OK, "Shortcut created: " + " | ".join(made))
            return True
        except Exception as e:
            self._log(ERROR, f"Could not create shortcut: {e}")
            return False

    def shortcut_answered(self):
        try:
            self._store.set("shortcut_asked", True)
        except Exception:
            pass

    def is_printing(self):
        return bool(self._run and self._run.running)

    def shutdown(self):
        self._dictation.stop()
        self._studio.close()
        CONVERSIONS.cleanup()
