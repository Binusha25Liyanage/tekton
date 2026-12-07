# LAPICIDA — Logo & UI prompts for Stitch

**Name:** LAPICIDA (Latin for *stone-cutter / stonemason*), with the subtitle *Batch Print*.
**Idea:** a medieval mason's workshop. Every file is a stone block, and the app carves each one to its own size (paper, orientation, copies) before it goes out.

---

## 1. Logo prompt

> Design a logo emblem for a desktop application called **"LAPICIDA"** (Latin for stone-cutter). Style: medieval stonemason / lapidary, engraved line art like a carved mason's mark or a wood-engraving seal. Centre: a rough-hewn square stone block with a large Roman inscriptional capital **"L"** chiselled into its face (V-cut letter with visible chisel bevels). Crossing behind the block diagonally: a **mason's chisel** and a round **wooden mallet**. A few small stone chips flying from the chisel point. Enclose everything in a **circular border** like a carved stone medallion, with the word **LAPICIDA** in Roman square capitals (Trajan/Cinzel style) running along the top arc, and two small mason's-mark symbols (a simple compass mark and a set-square mark) on the bottom arc. Colours: warm limestone/cream background **#F2EBDD**, engraved lines in deep slate **#2F2C29**, chisel blade highlights in bronze **#A8702A**. Flat, no gradients or 3D, crisp lines, must still read clearly at 32×32 px as a taskbar icon. Square 1024×1024 canvas, transparent or cream background. Visually consistent with a family of engraved emblem logos (Chimera, Hydra, Cerberus).

**Icon variant (small sizes):**
> Simplified version of the LAPICIDA emblem for a 16–48 px app icon: only the stone block with the chiselled Roman "L" and the chisel crossing it, no lettering and no border text, thick slate lines on a cream rounded square, bronze accent on the chisel blade.

> After exporting, save the logo as `assets/logo.png` (1024×1024). The app converts it to the taskbar/shortcut icon automatically.

---

## 2. Global style (paste this before each screen prompt)

> **Design system — LAPICIDA (Windows desktop app, 1440×900, light theme).**
> Mood: a medieval stonemason's workshop that has been made modern and calm. Palette: limestone background **#E9E2D4**, parchment panels **#F5F0E6**, basalt/slate top bar and log console **#2F2C29**, weathered-granite borders and secondary text **#6E675E**, primary text **#1F1C1A**, bronze chisel accent for primary buttons and selected states **#A8702A** (hover **#8C5B1F**), verdigris success **#5E7F5A**, ochre warning **#C48A1A**, terracotta error **#A4442F**. Typography: headings and the app title in **Cinzel** (Roman inscription capitals); UI text in **Inter** 13 px; numbers and logs in **JetBrains Mono**. Shapes: 6 px corner radius, 1 px granite borders, subtle chiselled inset shadow on cards (looks carved into stone, not floating). Icons: thin line icons (Lucide style). Dense, data-heavy desktop layout, no mobile patterns, no stock photos.

---

## 3. Screen prompts

### 3.1 Main window
> Main window of LAPICIDA, a batch printing desktop tool. **Top bar** (slate #2F2C29): the LAPICIDA emblem at the left, the title "LAPICIDA" in Cinzel with a small "Batch Print" subtitle, and on the right the printer name chip "iR2224 · Ready" with a green dot. **Toolbar** below: Add Files, Add Folder, Remove, Clear, move up/down arrows, Sort A–Z | Edit Selected…, Reset Selected, Rules…, plus a hint "Select rows → Edit Selected". **Centre-left: file table** (most of the width) with columns: #, File, Type, Pages, Paper, Orientation, Scaling, Copies, Color, /sheet, Set by. Show 12 rows of route PDFs (e.g. "Active_Outlet_List_Madawala_ulpatha_to_Nalanda_ROU0000719.pdf"), one Excel file and one JPG. Values look like "Auto → A4", "Auto → Landscape", "Legal". Rows with manual settings have a soft ochre tint and a small "Manual" pill; rows set by a rule have a soft blue-grey tint and a "Rule: Legal files" pill. **Below the table: Activity Log** card with a dark slate console, coloured monospace lines (grey time, cyan STEP, green OK, ochre WARN, terracotta ERROR) and small buttons: Check Printer, Open Print Queue, Copy Log, Save Log, Log Folder, Clear. **Right side panel** (340 px, scrollable, parchment) with sections in small Cinzel caps: PRINTER (dropdown, "Printer Properties…" button, refresh icon, caption "Using printer defaults"); DEFAULTS FOR ALL FILES (Copies stepper, Pages field "All", Paper size, Orientation, Sides, Color, Scaling, Custom %, Pages per sheet); PRINT RUN (checkboxes: Collate copies, Reverse page order, Excel: fit all columns on one page width, Group files by paper size, Pause to load paper between groups; Extra margin mm, Quality DPI), then "Save as Default" and "Reset" buttons, and a "Create Desktop Shortcut" link. **Bottom action bar:** a progress bar showing 5 of 12 with the label "Printing 5/12: …ROU0000721.pdf", and buttons "Preview" (outline), "Stop" (outline, terracotta), "Print" (large bronze primary with a printer icon). Status bar: "14 files · 2 with own settings · 3 set by rules".

### 3.2 File print settings dialog
> Modal dialog "File print settings" over the LAPICIDA main window (dimmed). Header: "3 files selected" in Cinzel, sub-caption "(Default) = use the main settings panel / rules". When one file is selected, show a "Detected: 2 pages · Legal · Portrait" chip. Form rows with a label on the left and a dropdown on the right: Pages, Copies, Paper size (Legal selected), Orientation, Sides, Color, Scaling, Custom %, Pages per sheet; unset fields show a muted "(Default)". Footer: "Clear all overrides" (text button, left), "Cancel", "Apply to 3 file(s)" (bronze primary). Width 460 px, parchment card with a chiselled inset border.

### 3.3 Rules manager
> Dialog "Rules — automatic settings by file name". Caption: "Rules run when files are added. If several match, the lower rule wins. Manual settings always win." Table: On (toggle), Name, Matches, Applies. Example rows: "Legal files | legal | paper = Legal"; "Outlet lists | Active_Outlet_List | paper = A4, color = Black & white"; "Excel tables | .xlsx | orientation = Landscape, scaling = Fit to page". Left button row: Add, Edit, Delete, up/down arrows, Examples. Right: Cancel, "Save & Apply" (bronze). 820×420.

### 3.4 Rule editor
> Small dialog "Rule": fields Rule name, "File name matches" with the helper line "Text = name contains · .xlsx = extension · *Legal*.pdf = wildcard", an Enabled toggle, a divider labelled "Settings this rule applies", the same setting rows as the file dialog where unset fields show "(Not set)", and the buttons Cancel and OK.

### 3.5 Print preview
> Window "Print Preview" for LAPICIDA. Top: "◀ File" / "File ▶" buttons around a dropdown "6. Active_Outlet_List_Palapathwela_to_Madawala….pdf" and a Refresh icon button. Info line: "3 pages · A4 · Portrait → A4 · Portrait · Fit to page · Black & white · 1 copy · set by: Rule: Outlet lists". Centre: a large warm-grey stone-textured canvas (#5A5650) showing one white A4 sheet with a soft drop shadow and a faint dashed printable-area line; the sheet shows a table document. Bottom: "◀ Sheet", "Sheet 1 of 3", "Sheet ▶", and a muted note "Shown with a 4 mm printer edge. Copies are not repeated in preview." Optional: a vertical strip of sheet thumbnails on the left.

### 3.6 Paper change pause dialog
> Small alert dialog in the LAPICIDA style: an icon of a paper tray with a Legal-size sheet; title "Load Legal paper"; text "Next: 4 file(s) on Legal paper. Load that paper, then press OK. Cancel stops printing."; buttons "Cancel" and "OK, continue" (bronze).

### 3.7 About / splash
> Splash window 560×340: cream limestone background with a subtle stone texture, the LAPICIDA emblem centred, "LAPICIDA" in large Cinzel, the tagline "Every page cut to measure" beneath, version "v2.0.0" and "Lakmee Holdings · IT" in small text, and a thin bronze loading bar with the caption "Checking printers…".
