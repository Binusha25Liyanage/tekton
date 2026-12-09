# TEKTON — Print & Document Studio

*Tekton* (Greek τέκτων): master builder.
TEKTON is a Windows desktop app that **prints many files at once**, with each file's own settings, a preview and a full activity log. It also includes a **PDF Studio** for editing PDFs and a **Documents** word processor for Word files.

Version **3.2.0**: v3.0 was the OOP restructure and Phase 1 (PDF Studio). v3.1 added Phase 2, Documents. v3.2 added Phase 3, **PDF → Word conversion with tables**, and a **Word-style ribbon** in Documents. v3.3 added a **frameless window** and **Combine Files**. v3.4 added the installed-font picker and Sinhala Unicode support. v3.5 added TEKTON Dictate in any language. v3.6 added a separate splash window. v3.7 added Singlish typing and the old Sinhala font converter. v3.8 adds the **Windows installer** — share TEKTON as one setup .exe.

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
- Save, Save As, **Send to Print Queue**, or **Convert to Word** (the pages as arranged, annotations included).

**Documents** (Word editor with a Word-style ribbon)
- Open .docx, .doc, .rtf, .txt and **.pdf** files. The .doc and .rtf files are converted with Word.
- **PDF → Word:** text with fonts, sizes, colours, bold/italic and alignment; headings; **tables** (ruled grids, header rows, merged cells); pictures; page breaks; page size and margins. Scanned PDFs (no text layer) are reported, because OCR is not available.
- New documents from templates: blank, business letter (letterhead), memo, notice and short report. You can also save your own templates.
- **Ribbon:** File · Home · Insert · Layout, plus a **Table** tab that appears inside a table. Quick Save / Undo / Redo sit above the tabs.
  - *Clipboard:* Paste (keep formatting / text only / picture), Cut, Copy, **Format Painter** (double-click to keep it on).
  - *Font:* font, size, grow/shrink, change case, clear formatting, bold, italic, underline, strikethrough, sub/superscript, text effects (ALL CAPS, Small Caps), highlight (Word's 15 colours) and font colour (theme + standard palette + more colours).
  - *Paragraph:* bullets (●/○/▪), numbering (1. a. A. i. I.), multilevel (Tab / Shift+Tab), indent, **sort A→Z / Z→A**, show ¶ marks, alignment, line spacing, space before/after, shading and borders.
  - *Styles:* Normal, No Spacing, Heading 1–3, Title, Subtitle, Quote.
  - *Editing:* **Find & Replace** (match case, whole words; replacements keep formatting and undo in one step), Select All.
  - *Voice:* **Dictate** in any language: Sinhala, Tamil, English and 17 more (TEKTON's own dictation via Google speech recognition; internet needed). The arrow picks the language (remembered); Windows voice typing (Win+H) is also in that menu. *Editor:* spelling check on/off (right-click a red word for suggestions).
  - *Insert:* blank page, page break, table (grid picker or dialog), pictures, line, link, date & time, symbols.
  - *Layout:* margins, orientation, paper size, paragraph indents and spacing, zoom.
- **Combine files:** copy pictures and documents in File Explorer (Ctrl+C), click in a document and press Ctrl+V. The **Arrange pasted items** pop-up lists them with thumbnails: type a number or drag a row to set the order, remove any, choose what goes between items (new page / blank line / nothing), picture size (page width / original / half width, two side by side) and optional file-name headings. **Insert › Combine Files** does the same with a file picker. Supported: pictures, PDF (tables kept), Word (.docx/.doc/.rtf/.odt), Excel (.xlsx/.xlsm as tables, .xls via Excel), CSV, PowerPoint (slides as pictures) and text files. Copied folders are expanded. One Ctrl+Z undoes the whole combine.
- **Fonts:** the font box lists every font installed on the PC, each name in its own typeface, grouped like Word: fonts in this document, recently used, **Sinhala fonts** (with a සිංහල sample) and all fonts. Type to search (`sinhala` or `සිං` lists the Sinhala fonts), ↑ ↓ Enter Esc, or type any font name. Fonts a document uses but this PC lacks are shown in italics. *Refresh list* picks up newly installed fonts.
- **Sinhala Unicode:** type with Helakuru (or any Windows Sinhala keyboard) directly in the document. Word documents typed in Sinhala open with their Sinhala font, size and bold/italic, and are saved the way Word expects (Sinhala font slot, size, bold/italic and si-LK language), so they look the same when opened in Word. A Latin-only font chosen for Sinhala text keeps a Sinhala font behind it (Iskoola Pota by default). Find › Whole words works for Sinhala.
- **Dictation:** click Dictate and speak; pause after each phrase and TEKTON types it at the cursor (each phrase is its own undo step). A bar at the bottom shows the language (change it any time), a microphone level meter and what was typed; Stop or Esc ends it. English understands spoken punctuation: "comma", "full stop", "question mark", "new line". Audio is sent to Google's speech service only while Dictate is on.
- **Singlish typing (Home › Sinhala › Singlish, Ctrl+Shift+L):** type Sinhala phonetically on the normal keyboard, no Helakuru needed: `sinhala` → සිංහල, `shrii lankaava` → ශ්‍රී ලංකාව. Each word is re-written as you type; Backspace removes the last Latin letter of the word. A **සිං Singlish** chip in the status bar shows it is on.
  - Vowels: a අ, aa ආ, ae ඇ, aee ඈ, i ඉ, ii ඊ, u උ, uu ඌ, e එ, ee ඒ, ai ඓ, o ඔ, oo ඕ, au ඖ.
  - Consonants: k ක, kh ඛ, g ග, gh ඝ, ch ච, Ch ඡ, j ජ, t ට, T ඨ, d ඩ, D ඪ, th ත, Th ථ, dh ද, Dh ධ, n න, N ණ, p ප, ph ඵ, b බ, bh භ, m ම, y ය, r ර, l ල, L ළ, w/v ව, s ස, sh ශ, Sh ෂ, h හ, f ෆ, Gn ඥ, Ny ඤ, ^g ඟ, ^d ඬ, ^dh ඳ, ^b ඹ.
  - ං: `x` (n before k, g or h becomes ං automatically: ලංකා, සිංහල); ඃ `H`; ෘ `R` (`kRthi`). Joined letters are automatic: ශ්‍රී, ප්‍ර, ද්‍ය, ධර්‍ම.
- **Old Sinhala fonts (Home › Sinhala › Old Fonts):** finds text typed in non-Unicode fonts — FM Abhaya family (FM Malithi, FM Ganganee…) and DL-Manel family — and converts it to Unicode Sinhala in Iskoola Pota, keeping bold, size and colour (one Ctrl+Z undoes it). Text that lost its font name can be selected and converted by choosing the font family. Converted documents open correctly in Word on any PC.
- One undo history for everything (Ctrl+Z undoes word by word while typing): typing, ribbon commands, picture resizing, table edits and find & replace.
- Pictures anywhere in the text (insert or paste, then drag the corner to resize). Tab moves between table cells.
- Save as .docx (an opened file keeps its own page setup, headers, footers and styles; lists are real Word lists, highlight is real Word highlight), Export PDF (uses Microsoft Word), Send to Print Queue, and **Open in Word** for complex layouts.

**Start-up:** a small loading card appears on its own in the middle of the screen while TEKTON loads settings, printers and fonts; when everything is ready the main window appears and the card closes.

**Window:** TEKTON has no Windows title bar. Drag the dark top bar to move the window, double-click it to maximise/restore, use the buttons at its right end, and drag any edge or corner to resize.

**Keyboard (Documents):** Ctrl+S save · Ctrl+O open · Ctrl+N new · Ctrl+P print queue · Ctrl+Z / Ctrl+Y undo/redo · Ctrl+F find · Ctrl+H replace · Ctrl+B/I/U · Ctrl+L/E/R/J align · Ctrl+] / Ctrl+[ font size · Ctrl+K link · Ctrl+Enter page break.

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
  word.py                 DocxReader, DocxWriter, NumberingBuilder, WordAutomation, TemplateLibrary (Documents engine)
  pdf_convert.py          PdfToWordConverter, LineBuilder (PDF → Word, with tables)
  paste_import.py         ClipboardFiles, ItemImporter (Combine Files / paste from File Explorer)
  window_chrome.py        WindowChrome (frameless window: fit, centre, maximise, resize, rounded corners)
  fonts.py                FontCatalog (installed fonts + which contain Sinhala / Tamil letters)
  dictation.py            Dictation, PhraseSegmenter (any-language dictation)
  splash.py               SplashScreen (loading window shown before the main window)
web/                      UI (pywebview + HTML/Tailwind, offline)
  index.html
  js/core/                util (TK namespace, Toast), ApiClient
  js/ui/                  Dialog hierarchy, ActivityLog
  js/views/               QueueView (+FileTable, SettingsPanel), PreviewWindow
  js/views/studio/        Annotation hierarchy, StudioDocument/Page/History, PdfStudioView
  js/views/docs/          WordEditorView, editor tools (selection, paste, images, tables, page guides),
                          ribbon (RibbonMenu, Palettes, Ribbon), editor_history (EditorHistory),
                          format_tools (TextTools, ParagraphTools, FormatPainter, Structure), find_replace,
                          paste_order (PasteOrderDialog, CombineProgress), font_picker (FontPicker),
                          dictation (DictationBar)
  js/ui/window_chrome.js  WindowChrome (title bar buttons, drag, resize edges)
  js/app.js               App (navigation, splash, events, shortcuts)
assets/templates/         built-in document templates (HTML; add your own here)
tools/set_logo.py         logo pipeline
docs/                     architecture, design system, Stitch prompts
```
See **docs/ARCHITECTURE.md** for the class design and the OOP concepts used.

## Data
Settings, rules, the saved signature and daily logs are stored in `%APPDATA%\Tekton\`. Edited files that are sent to the print queue go to `%APPDATA%\Tekton\work\`, and your own templates to `%APPDATA%\Tekton\templates\`.

## Sharing TEKTON (one setup file)

Build the installer on your PC, then send **`Output\TEKTON_Setup_<version>.exe`** (WhatsApp, email, USB). The other person double-clicks it — no Python or other downloads needed.

**Build it (once per version):**
1. Install Inno Setup 6.3+ once (free): `winget install JRSoftware.InnoSetup` or https://jrsoftware.org/isdl.php
2. Double-click **`build_installer.bat`** in the project folder (uses your `.venv`). It installs PyInstaller, builds `dist\TEKTON\TEKTON.exe`, then the installer in `Output\`.

**What the other person sees:** a TEKTON loading splash with a progress bar → Welcome page → install folder and "Create a desktop shortcut" → Ready page (says whether Microsoft WebView2 and Microsoft Word are on the PC) → download of WebView2 *only if it is missing* (internet needed then) → install progress → Finish with "Launch TEKTON".

- Installs for the current user (no administrator password) in `%LOCALAPPDATA%\Programs\TEKTON`; Start Menu + desktop shortcuts with TEKTON's taskbar identity; uninstall from Settings › Apps (asks whether to keep settings and templates).
- Running the newer setup over an older TEKTON updates it (TEKTON is closed first if it is open).
- Windows SmartScreen may say "Windows protected your PC" because the setup is not code-signed: click **More info → Run anyway**. (A code-signing certificate removes this message.)
- Needs Windows 10/11 64-bit. Printing Word/Excel/PowerPoint files, .doc conversion and Export PDF still need Microsoft Office on that PC.

Files: `build_installer.bat`, `packaging\tekton.spec` (PyInstaller), `packaging\make_version_info.py`, `packaging\installer\tekton.iss` (Inno Setup), `packaging\installer\images\` (splash + wizard images).

## Third-party data

- Old Sinhala font tables (`web/js/views/docs/sinhala_tables.js`): rule tables from **sinhala-unicode-coverter** (MIT, Open-SL / Janaka Chathuranga), based on the UCSC Language Technology Research Laboratory converter; cross-checked with the FM Abhaya mapping of **Pandukabhaya** (MIT, akuruAI). Three FM rules corrected in TEKTON.
