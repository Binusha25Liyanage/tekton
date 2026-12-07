# TEKTON — Print & PDF Studio

*Tekton* (Greek τέκτων): master builder.
TEKTON is a Windows desktop app for Lakmee Holdings that **prints many files at once**, with each file's own settings, a preview and a full activity log. It also includes a **PDF Studio** for editing PDFs before printing.

Version **3.0.0** covers the OOP restructure and Phase 1 (TEKTON rename and PDF Studio).

## Features
**Print Queue**
- Add files or whole folders: PDF, images, Word, Excel, PowerPoint, txt and csv.
- Each file can have its own settings: pages, copies, paper, orientation, sides, colour, scaling and pages per sheet.
- Auto-detection: PDF page size, landscape pages and wide tables. Excel sheets are fitted to one page width.
- Filename rules (for example `legal` → Legal paper). Grouping by paper size, with an optional pause to load paper.
- A preview that shows exactly what will print, a printer check, a live job tracker and a daily log file.

**PDF Studio**
- Open a PDF, start a new blank PDF, or make a PDF from an image. Open any print-queue file in the Studio.
- Add text (font, size, colour, bold/italic, alignment), images and logos, drawn signatures (can be saved for reuse), highlights, rectangles, pen drawing, and white-out to cover existing text.
- Page tools: rotate, reorder (drag thumbnails), delete, duplicate, insert blank pages, merge other PDFs.
- Search text with highlighted matches. Undo/redo. Zoom and fit-to-width.
- Save, Save As, or **Send to Print Queue**.

## Setup (Python 3.12)
```
cd "D:\projects\Project T E K T O N\tekton"
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python tekton.py
```
- `tekton.py --debug` opens the WebView dev tools.
- On first start the app offers to create desktop and Start Menu shortcuts and removes the old LAPICIDA ones. It also carries your LAPICIDA settings and rules over automatically.
- To pin it to the taskbar: right-click the desktop icon → *Show more options* → *Pin to taskbar*.

## Changing the logo
```
.venv\Scripts\python tools\set_logo.py  path\to\new_logo.png
```
This rebuilds every logo file: the window and taskbar icon (small sizes use a close-up of the mason figure), and the splash and top-bar emblems. Afterwards, run `create_shortcut.py` again.

## Rebuilding the UI CSS (only after adding new Tailwind classes)
```
cd web\src
npm install
npm run build
```

## Project structure
```
tekton.py                 entry point (TektonApp: window + bridge)
core/                     domain layer (no UI code)
  config.py               app identity, paths, choices, defaults, helpers
  documents.py            BaseDocument hierarchy + DocumentFactory
  settings.py             PrintSettings (value object) + SettingsStore (settings.json)
  layout.py               SheetComposer (shared by preview + printing)
  printer.py              Printer, PrintJob, JobMonitor
  rules.py                Rule, RuleSet
  events.py               EventBus (Observer)
  shell.py                Branding (logo → icons), DesktopIntegration (shortcuts, taskbar)
app/                      application layer
  bridge.py               Bridge — Facade exposed to JavaScript
  print_queue.py          QueueItem, FileQueue
  print_run.py            PrintRun (one batch)
  preview.py              PreviewService
  studio.py               StudioSession, PdfWriterJob (PDF Studio engine)
web/                      UI (pywebview + HTML/Tailwind, offline)
  index.html
  js/core/                util (TK namespace, Toast), ApiClient
  js/ui/                  Dialog hierarchy, ActivityLog
  js/views/               QueueView (+FileTable, SettingsPanel), PreviewWindow
  js/views/studio/        Annotation hierarchy, StudioDocument/Page/History, PdfStudioView
  js/app.js               App (navigation, splash, events, shortcuts)
tools/set_logo.py         logo pipeline
docs/                     architecture, design system, Stitch prompts
```
See **docs/ARCHITECTURE.md** for the class design and the OOP concepts used.

## Data
Settings, rules, the saved signature and daily logs are stored in `%APPDATA%\Tekton\`. Edited PDFs that are sent to the print queue go to `%APPDATA%\Tekton\work\`.
