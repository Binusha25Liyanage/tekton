# TEKTON — Architecture & OOP Design (v3.1.0)

## 1. Layers
```
┌──────────────────────────────────────────────────────────────┐
│  UI layer (web/ — HTML + Tailwind + JavaScript classes)      │
│  App · QueueView · PreviewWindow · PdfStudioView · Dialogs   │
└───────────────▲──────────────────────────────┬───────────────┘
   events (EventBus → evaluate_js)     calls (window.pywebview.api)
┌───────────────┴──────────────────────────────▼───────────────┐
│  Application layer (app/)                                     │
│  Bridge (Facade) → FileQueue · PrintRun · PreviewService ·    │
│                    StudioSession                              │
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
TemplatePickerDialog · InsertTableDialog · PromptDialog   (Dialog subclasses)
WordEditorView               Documents screen controller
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
| **Memento** | `History` snapshots for undo/redo in the PDF Studio. |
| **Value object** | `PrintSettings`. |
| **Dependency injection** | `Bridge(printer_cls=…)`, which lets tests run with a fake printer. |

## 5. Key flows
**Print run:** UI `print_precheck` → `Printer.check()` → confirm → `print_start` → `PrintRun` thread → for each item: `PrintSettings.resolve()` → `Printer.copy_devmode()` + `apply_settings()` → `PrintJob.run()` (`SheetComposer.sheets()` → GDI) → `JobMonitor.watch()` → `EventBus` → UI log and progress.

**PDF Studio save:** UI `StudioDocument.toJSON()` → `studio_save` → `PdfWriterJob.write()`. For each page: copy it, apply the extra rotation, `transfer_rotation_to_content()`, draw the objects with reportlab in displayed coordinates, then `merge_transformed_page()`.

**Documents save:** `WordEditorView.html()` (the editor HTML without editor-only markup) → `docs_save` → `DocxWriter(base=original .docx)`. The writer clears the body, keeps the section properties (page setup, headers, footers), then rebuilds the paragraphs, lists, tables and pictures from the HTML. Export PDF and Send to Print Queue write a .docx first. The print queue then converts it with Word (`WordDocument`), so printing uses Word's own layout.

## 6. Testing approach
The real `Bridge` runs behind a small local HTTP server with a fake `Printer` subclass and a fake `PrintJob`, which is possible because of dependency injection. Headless Chromium then drives the real UI: the queue, rules, per-file settings, preview, a print run with paper grouping and pause, and the PDF Studio (text, highlight, rectangle, pen, image, signature, search, page rotate/delete/blank, undo, Save As, Send to Print Queue) and Documents (templates, bold + size, table with Tab navigation and row insert, picture insert and resize, Save, opening a Legal .docx with header/footer/lists/image/Sinhala, editing and re-saving, Send to Print Queue, reopening from the queue). The saved PDFs and .docx files are then checked: object positions, page size, header/footer, styles, runs, tables and images.
