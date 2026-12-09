# TEKTON — Architecture & OOP Design (v3.8.0)

## 1. Layers
```
┌──────────────────────────────────────────────────────────────┐
│  UI layer (web/ — HTML + Tailwind + JavaScript classes)      │
│  App · QueueView · PreviewWindow · PdfStudioView ·           │
│  WordEditorView (+ Ribbon) · Dialogs                         │
└───────────────▲──────────────────────────────┬───────────────┘
   events (EventBus → evaluate_js)     calls (window.pywebview.api)
┌───────────────┴──────────────────────────────▼───────────────┐
│  Application layer (app/)                                     │
│  Bridge (Facade) → FileQueue · PrintRun · PreviewService ·    │
│     StudioSession · DocxReader/Writer · PdfToWordConverter   │
└───────────────────────────────┬──────────────────────────────┘
┌───────────────────────────────▼──────────────────────────────┐
│  Domain layer (core/) — no UI code                            │
│  Documents · PrintSettings · SheetComposer · Printer ·        │
│  PrintJob · JobMonitor · Rule/RuleSet · EventBus · Branding   │
└──────────────────────────────────────────────────────────────┘
```

## 2. Python classes

### Documents: inheritance and polymorphism
```
BaseDocument (ABC)                      load(), pages(), page_count, detected_paper, info
 ├─ PdfDocument                         reads PDFs with pdfium
 │   └─ OfficeDocument (ABC)            Template Method: load() → convert() → _export()
 │        ├─ WordDocument               _export(): Word → PDF
 │        ├─ ExcelDocument              _export(): Excel → PDF (+ fit columns to width)
 │        └─ PowerPointDocument         _export(): PowerPoint → PDF
 └─ ImageDocument                       PNG/JPG/… as one page
DocumentFactory.create(path)            Factory: picks the class from the extension
ConversionCache                         converted PDFs reused by preview + print
```
The print engine only ever calls `doc.pages()`. It never checks which file type it has, which is polymorphism.

### Printing
| Class | Responsibility |
|---|---|
| `PrintSettings` | Value object. Layers *panel < rule < manual* and resolves "Auto" for a document. |
| `SettingsStore` | Persistence of `settings.json`. |
| `SheetComposer` | Pages → sheets: N-up, scaling, rotation, margins, colour. Shared by preview and print, so they always match. |
| `Printer` | One Windows printer: status, connection check, driver settings (DEVMODE), properties dialog. |
| `PrintJob` | Prints one document as one Windows job. |
| `JobMonitor` | Background thread that follows jobs in the Windows queue. |
| `PrintRun` | One batch: prepare, group by paper, pause, print, report. |
| `Rule` / `RuleSet` | Filename rules. |
| `EventBus` | Observer: producers `emit()`, the UI subscribes. Also writes the daily log file. |
| `QueueItem` / `FileQueue` | The print list (thread-safe). |
| `PreviewService` | Renders preview sheets and caches them. |
| `StudioSession` / `PdfWriterJob` | PDF Studio: open/merge/render/search, then write the edited PDF (pypdf + reportlab). |
| `DocxReader` | .docx → editor HTML: styles, fonts, sizes, colours, highlight/shading, alignment, indents, bullet/numbered lists (read from the numbering part), tables, images, page breaks, hyperlinks. |
| `DocxWriter` | Editor HTML → .docx. Re-uses the **original file as the base**, so page size, margins, headers, footers and styles survive. Writes complex-script fonts (Sinhala/Tamil). |
| `NumberingBuilder` | Real Word lists: creates an abstract numbering + instance per list (bullets ●/○/▪, 1./a./A./i./I.), so every list restarts and nested levels cycle like Word. |
| `PdfToWordConverter` | PDF → editor HTML (pdfplumber + pypdfium2): finds ruled **tables** first (header row, merged cells → colspan) and removes their words from the text flow, groups the remaining words into lines and paragraphs (`LineBuilder`: alignment, headings by size, bold/italic/colour runs), crops pictures, adds page breaks and estimates page size/margins. Returns a `ConversionResult` (html, page, statistics, warnings). |
| `ClipboardFiles` | Reads files copied in File Explorer (CF_HDROP); folders are expanded in name order (max 200 items). |
| `ItemImporter` | One file → description with thumbnail (for the order pop-up) and → editor HTML: pictures (EXIF-rotated, scaled to ≤2000px), PDF (via `PdfToWordConverter`), Word (via `DocxReader`, `WordAutomation` for old formats), Excel (openpyxl: used range, bold, fills, number formats as Excel shows them), CSV, PowerPoint (slides rendered as pictures), text. Dependencies are injected, so it is testable without Office. |
| `WindowChrome` | Frameless window support: fit + centre on show, maximise to the working area (keeps the taskbar), resize via `SetWindowPos`, Windows 11 rounded corners/border. Form changes run with `BeginInvoke` on the window thread. |
| `FontCatalog` | Installed font families from Windows (GDI `EnumFontFamiliesEx`, bitmap and '@' vertical fonts excluded) and, per font, whether it really contains Sinhala / Tamil letters (`GetFontUnicodeRanges`). Cached; loaded in the background at start-up; picks the Sinhala default (Iskoola Pota → Nirmala UI → …). |
| Complex script (in `DocxReader` / `DocxWriter`) | Sinhala and Tamil are "complex script" in Word. Reading: runs containing them use `w:rFonts w:cs`, `w:szCs`, `w:bCs`, `w:iCs`; the CSS font list becomes "Latin font, Sinhala font". Writing: Sinhala runs get a `w:cs` font that has Sinhala letters (`FontCatalog`), `w:szCs`, `w:bCs`, `w:iCs`, `w:hint="cs"` and `w:lang w:bidi="si-LK"`, all in schema order. |
| `PhraseSegmenter` | Splits 16 kHz mono microphone audio into spoken phrases: learns the room's background level while nobody speaks, threshold = 3× noise (min 350), keeps 300 ms before speech, ends a phrase after 0.8 s of silence (max 15 s), drops clicks/coughs under 250 ms. Pure and unit-tested. |
| `Dictation` | Two threads: microphone capture (sounddevice) → `PhraseSegmenter` → queue → recogniser (SpeechRecognition → Google, any BCP-47 language, e.g. si-LK). Emits `dictation` events (listening / hearing / level / recognizing / text / nomatch / error / stopped), each tagged with a session number so a restarted session's late events are ignored. English spoken punctuation is converted. Recogniser and microphone are injectable for tests. |
| `SplashScreen` | Separate small frameless, on-top window (`web/splash.html`) created before the main window. The main window is created hidden; its page reports real progress (`Bridge.splash_progress`) and calls `Bridge.app_ready()` when loaded. The splash then waits for its minimum time (3.2 s), runs the bar to 100 %, shows the main window and closes itself. A 25 s safety timer shows the main window even if the page never reports ready. |
| `HtmlTree` / `HtmlNode` | Small HTML parser used by `DocxWriter`. |
| `WordAutomation` | Microsoft Word via COM: .doc/.rtf → .docx, .docx → PDF, open in Word. |
| `TemplateLibrary` | Built-in templates (`assets/templates`) + user templates (`%APPDATA%\Tekton\templates`). |
| `Bridge` | **Facade**: the only object JavaScript talks to. It delegates everything to the classes above. |
| `Branding` / `DesktopIntegration` | Logo → icons; shortcuts and taskbar identity. |
| `TektonApp` | Creates the window and connects the Bridge. |

## 3. JavaScript classes
```
ApiClient                    one gateway to Python (Proxy)
Toast                        notifications
Dialog (base)                backdrop, shell, open/close, Esc
 ├─ ConfirmDialog            ask() / alert()
 ├─ FileSettingsDialog
 ├─ RulesDialog
 ├─ RuleEditor
 ├─ PauseDialog
 └─ SignatureDialog
OverrideFields               shared form rows for per-file settings
ActivityLog
FileTable · SettingsPanel · QueueView
PreviewWindow
Annotation (base)            position, move, resize, rotate-with-page, serialise
 ├─ TextAnnotation
 ├─ ImageAnnotation
 ├─ BoxAnnotation            highlight | rect | whiteout
 └─ InkAnnotation
StudioPage · StudioDocument · History (Memento: undo/redo)
PdfStudioView
WordDocumentState            name, paths, page setup, dirty flag
SelectionKeeper · PasteSanitizer · ImageResizer · TableTools · PageGuides
Ribbon                       tabs + contextual Table tab
RibbonMenu                   drop-down menus, table grid picker (one open at a time)
Palettes                     Word theme / standard / highlight colours
EditorHistory · Caret        Memento: one undo/redo history for the editor (pictures stored once)
TextTools                    styled spans on the selection, change case (formatting kept)
ParagraphTools               spacing, shading, borders, indents, sort, list styles
FormatPainter                copy formatting → paint onto the next selection
Structure                    repairs invalid nesting created by the browser (list inside <p>)
FindReplace                  CSS Highlight API matches (Unicode whole words), replace one / all in place
FontPicker                   installed fonts in their own typeface; groups, search, recent, Sinhala fallback
DictationBar                 floating dictation bar: language, level meter, status; phrases typed at the cursor
Singlish                     phonetic Latin -> Sinhala renderer (longest-match tokens, pending consonant, hal, ං before k/g/h, rakaransaya/yansaya/repaya with ZWJ)
SinglishTyping               editor mode: keeps the Latin letters of the current word and re-writes its Sinhala on every key (native insertText, so undo works)
LegacyFonts                  FM Abhaya / DL-Manel rule tables -> Unicode (+ clean-up of table glitches); font family detection
OldFontConverter             scans the document for old-font text, converts it in place (formatting kept), sets the Sinhala Unicode font; selection mode with a font chooser
PasteOrderDialog             Arrange pasted items: number + drag & drop ordering, options
CombineProgress              progress window while files are converted one by one
WindowChrome (ui)            title bar buttons, double-click maximise, edge resize handles
TemplatePickerDialog · InsertTableDialog · PromptDialog   (Dialog subclasses)
WordEditorView               Documents screen controller (composes all of the above)
App                          navigation, splash, event routing, shortcuts
```

## 4. OOP concepts and design patterns used
| Concept / pattern | Where |
|---|---|
| **Encapsulation** | `Bridge` internals are private (`_queue`, `_store`…), and only methods reach the UI. `FileQueue` hides its lock. |
| **Abstraction** | `BaseDocument`, `OfficeDocument` (Python ABCs); `Annotation`, `Dialog` (JS base classes). |
| **Inheritance** | Document hierarchy, Dialog hierarchy, Annotation hierarchy. |
| **Polymorphism** | `doc.pages()`, `OfficeDocument._export()`, `Annotation.paint()` / `rotateWithPage()`, `Dialog.render()` / `bind()`. |
| **Factory** | `DocumentFactory.create()`, `Annotation.from()`. |
| **Template Method** | `OfficeDocument.load()` → `convert()` → subclass `_export()`. |
| **Facade** | `Bridge` (Python ↔ UI), `ApiClient` (JS → Python). |
| **Observer** | `EventBus` → UI; `JobMonitor` → log. |
| **Memento** | `History` (PDF Studio) and `EditorHistory` (Documents) snapshots for undo/redo. |
| **Composition** | `WordEditorView` is built from small single-purpose tools (`TextTools`, `ParagraphTools`, `FindReplace`, `FormatPainter`, `Ribbon`…) instead of one large class. |
| **Command routing** | Every ribbon button is `data-act` / `data-menu`; `WordEditorView.run()` maps it to a method, and `edit()` wraps each change as one undo step. |
| **Value object** | `PrintSettings`. |
| **Dependency injection** | `Bridge(printer_cls=…)`, which lets tests run with a fake printer. |

## 5. Key flows
**Print run:** UI `print_precheck` → `Printer.check()` → confirm → `print_start` → `PrintRun` thread → for each item: `PrintSettings.resolve()` → `Printer.copy_devmode()` + `apply_settings()` → `PrintJob.run()` (`SheetComposer.sheets()` → GDI) → `JobMonitor.watch()` → `EventBus` → UI log and progress.

**PDF Studio save:** UI `StudioDocument.toJSON()` → `studio_save` → `PdfWriterJob.write()`. For each page: copy it, apply the extra rotation, `transfer_rotation_to_content()`, draw the objects with reportlab in displayed coordinates, then `merge_transformed_page()`.

**Documents save:** `WordEditorView.html()` (the editor HTML without editor-only markup) → `docs_save` → `DocxWriter(base=original .docx)`. The writer clears the body, keeps the section properties (page setup, headers, footers), then rebuilds the paragraphs, lists, tables and pictures from the HTML. Export PDF and Send to Print Queue write a .docx first. The print queue then converts it with Word (`WordDocument`), so printing uses Word's own layout.

**PDF → Word:** `docs_open(.pdf)` or PDF Studio's `studio_to_word` (saves the arranged pages to a temporary PDF first) → `PdfToWordConverter.convert()` → for each page: `find_tables()` (lines strategy) → table HTML; words outside tables → `LineBuilder` → paragraphs/headings; images cropped from a pypdfium2 render → HTML + page setup + statistics → the editor. Saving then goes through `DocxWriter` like any new document.

**Ribbon command:** button → `WordEditorView.run(act)` → `edit(fn)`: restore the selection (only if focus left the editor) → `history.commit()` → `fn()` → `Structure.normalize()` → `history.commit()` → refresh the ribbon state.

**Combine files:** Ctrl+V in the editor → paste event carries "Files" → `Bridge.clipboard_files()` (CF_HDROP + thumbnails) → one file: inserted directly; several: `PasteOrderDialog` → for each item in order `Bridge.docs_import_item(path, options)` → `ItemImporter.to_html()` → HTML joined with the chosen separator (back-to-back page breaks merged) → one `insertHtml` = one undo step.

**Start-up:** `TektonApp.run()` → `SplashScreen.create()` (visible at once) → main window `hidden=True` → page `App.start()` → `splash_progress` 10 → 25 (settings) → 55 (printers) → 80 (documents: fonts, dictation languages) → 92 → `app_ready()` → splash 100 % → `window.show()` (already fitted and centred by `WindowChrome`) → splash closes. Without a splash window (tests, browser) the in-page splash is used as before.

**Singlish typing:** keydown (capture) in the editor → letter? add to the word's Latin buffer → `Singlish.render(buffer)` → select the Sinhala shown so far for this word (verified against what was written) → `insertText` the new rendering. Space, punctuation, Enter, arrows or a click end the word. A Windows IME (Helakuru) is left alone: composition keys are ignored.

**Packaging:** `build_installer.bat` → `packaging/make_version_info.py` (exe version resource from `APP_VERSION`) → PyInstaller one-folder build (`packaging/tekton.spec`: web/ and assets/ as data, `collect_all` for webview, pythonnet/clr_loader, pypdfium2, pdfplumber/pdfminer, docx, reportlab, speech_recognition, sounddevice; no console, no UPX) → Inno Setup (`packaging/installer/tekton.iss`): per-user install, splash form + wizard images, WebView2 Evergreen bootstrapper downloaded only when the registry shows no runtime, Ready-page notes for WebView2 / Word, shortcuts with AppUserModelID, uninstall with optional settings removal. In the installed app `core.config` uses `sys._MEIPASS` for read-only files (`BASE_DIR`) and the exe folder for shortcuts (`INSTALL_DIR`); icons are pre-built (`IS_INSTALLED`).

## 6. Testing approach
The real `Bridge` runs behind a small local HTTP server with a fake `Printer` subclass and a fake `PrintJob`, which is possible because of dependency injection. Headless Chromium then drives the real UI: the queue, rules, per-file settings, preview, a print run with paper grouping and pause, and the PDF Studio (text, highlight, rectangle, pen, image, signature, search, page rotate/delete/blank, undo, Save As, Send to Print Queue) and Documents (templates, bold + size, table with Tab navigation and row insert, picture insert and resize, Save, opening a Legal .docx with header/footer/lists/image/Sinhala, editing and re-saving, Send to Print Queue, reopening from the queue). The v3.2 ribbon suite (`shoot_ribbon.py`, 29 checks) covers styles, change case, bullet/numbering styles, multilevel, sort, grow font, highlight/colour/small caps, sub/superscript toggle, format painter, line spacing/shading/borders, ¶ marks, undo/redo (ribbon and Ctrl+Z), table grid picker, contextual Table tab, cell shading, symbols/date/page break, find & replace (count, formatting kept, single undo step), Layout page setup and indents, saving .docx, opening a PDF with two tables (merged cell, picture) and PDF Studio → Convert to Word. The v3.3 suite (`shoot_combine.py`, 16 checks) covers the title bar (buttons, maximise/restore, edge resize), the paste pop-up (copy order, unsupported files left out, thumbnails, number ordering, drag & drop, remove, Alt+↓), combining 6 mixed files in order, single-file paste, screenshot paste, half-width pictures, one-step undo and saving the result as .docx. The v3.4 suite (`shoot_fonts.py`, 12 checks) covers the font picker (groups, Sinhala marking, own-typeface names, search, Esc, recent fonts) and Sinhala Unicode: text typed through IME composition (the path Helakuru uses, including the zero-width joiner in ශ්‍රී), Unicode whole-word find, opening a Word document typed in Sinhala with its Sinhala size/bold/font, and saving with w:cs / w:szCs / w:bCs / si-LK. The v3.5 suite (`shoot_dictation.py`, 8 checks) runs dictation end to end with a fake microphone and fake speech service in the test server: language menu, Sinhala phrases typed at the cursor, per-phrase undo, switching language while dictating, English spoken punctuation, Esc to stop and unrecognised speech. The v3.7 suite (`shoot_sinhala.py`, 14 checks) types Singlish with real key presses (සිංහල, ශ්‍රී ලංකාව, punctuation, Backspace inside a word, bold, Ctrl+Shift+L, word-by-word undo) and converts a Word document in FM Abhaya + DL-Manel (detection, exact output, formatting kept, one-step undo, saved .docx with Unicode/Iskoola Pota and no old fonts, selection mode). The legacy tables were cross-checked by round trips: DL-Manel 32/32 words, FM Abhaya against the independent Pandukabhaya table 32/32 after correcting three rules. The saved PDFs and .docx files are then checked: object positions, page size, header/footer, styles, runs, tables and images.
