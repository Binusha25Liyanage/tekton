"""
Documents (Word editor) engine.

    HtmlTree / HtmlNode   tiny HTML parser (stdlib html.parser) for the editor's HTML
    DocxReader            .docx  -> editor HTML   (fonts, sizes, colours, alignment, lists, tables, images, page breaks)
    DocxWriter            editor HTML -> .docx    (re-uses the original file as a base: page setup, headers, footers, styles)
    WordAutomation        Microsoft Word via COM: .doc/.rtf -> .docx, .docx -> .pdf, open in Word
    TemplateLibrary       built-in + user templates (HTML files)
"""
import base64
import html as html_lib
import io
import os
import re
import tempfile
import uuid
from html.parser import HTMLParser

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, Inches, Mm, RGBColor, Emu
from docx.table import Table
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from docx.text.hyperlink import Hyperlink

PX_PER_INCH = 96
EMU_PER_PX = 9525
MAX_IMAGE_WIDTH_PX = 6.5 * PX_PER_INCH

# =====================================================================
#  CSS helpers
# =====================================================================
NAMED_COLORS = {
    "black": "000000", "white": "FFFFFF", "red": "FF0000", "green": "008000", "blue": "0000FF",
    "yellow": "FFFF00", "orange": "FFA500", "gray": "808080", "grey": "808080", "purple": "800080",
    "navy": "000080", "teal": "008080", "maroon": "800000", "lime": "00FF00", "aqua": "00FFFF",
    "fuchsia": "FF00FF", "silver": "C0C0C0", "olive": "808000",
}
CSS_SIZES = {"xx-small": 7.5, "x-small": 7.5, "small": 10, "medium": 12, "large": 13.5,
             "x-large": 18, "xx-large": 24, "xxx-large": 36}
FONT_TAG_SIZES = {"1": 8, "2": 10, "3": 12, "4": 14, "5": 18, "6": 24, "7": 36}
HIGHLIGHT_CSS = {
    WD_COLOR_INDEX.YELLOW: "#FFFF00", WD_COLOR_INDEX.BRIGHT_GREEN: "#00FF00", WD_COLOR_INDEX.TURQUOISE: "#00FFFF",
    WD_COLOR_INDEX.PINK: "#FF00FF", WD_COLOR_INDEX.BLUE: "#0000FF", WD_COLOR_INDEX.RED: "#FF0000",
    WD_COLOR_INDEX.DARK_BLUE: "#000080", WD_COLOR_INDEX.TEAL: "#008080", WD_COLOR_INDEX.GREEN: "#008000",
    WD_COLOR_INDEX.VIOLET: "#800080", WD_COLOR_INDEX.DARK_RED: "#800000", WD_COLOR_INDEX.DARK_YELLOW: "#808000",
    WD_COLOR_INDEX.GRAY_25: "#C0C0C0", WD_COLOR_INDEX.GRAY_50: "#808080", WD_COLOR_INDEX.BLACK: "#000000",
}
CSS_TO_HIGHLIGHT = {v.lstrip("#"): k for k, v in HIGHLIGHT_CSS.items()}   # ribbon highlight palette -> real Word highlight
ALIGN_TO_CSS = {WD_ALIGN_PARAGRAPH.CENTER: "center", WD_ALIGN_PARAGRAPH.RIGHT: "right",
                WD_ALIGN_PARAGRAPH.JUSTIFY: "justify"}
CSS_TO_ALIGN = {"center": WD_ALIGN_PARAGRAPH.CENTER, "right": WD_ALIGN_PARAGRAPH.RIGHT,
                "justify": WD_ALIGN_PARAGRAPH.JUSTIFY, "left": WD_ALIGN_PARAGRAPH.LEFT,
                "start": WD_ALIGN_PARAGRAPH.LEFT, "end": WD_ALIGN_PARAGRAPH.RIGHT}


def parse_style(s):
    out = {}
    for part in (s or "").split(";"):
        if ":" in part:
            k, v = part.split(":", 1)
            out[k.strip().lower()] = v.strip()
    return out


def parse_color(v):
    """CSS colour -> 'RRGGBB' or None."""
    if not v:
        return None
    v = v.strip().lower()
    if v in ("transparent", "inherit", "initial", "none", "currentcolor"):
        return None
    if v in NAMED_COLORS:
        return NAMED_COLORS[v]
    m = re.match(r"#([0-9a-f]{3}|[0-9a-f]{6})$", v)
    if m:
        h = m.group(1)
        return (h if len(h) == 6 else "".join(c * 2 for c in h)).upper()
    m = re.match(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)", v)
    if m:
        if m.group(4) is not None and float(m.group(4)) == 0:
            return None
        return "".join(f"{min(255, int(x)):02X}" for x in m.groups()[:3])
    return None


def parse_size_pt(v):
    if not v:
        return None
    v = v.strip().lower()
    if v in CSS_SIZES:
        return CSS_SIZES[v]
    m = re.match(r"([\d.]+)\s*(pt|px|em|rem)?$", v)
    if not m:
        return None
    n, unit = float(m.group(1)), m.group(2) or "px"
    return {"pt": n, "px": n * 0.75, "em": n * 11, "rem": n * 12}[unit]


def parse_length_px(v):
    if not v:
        return None
    m = re.match(r"([\d.]+)\s*(px|pt|in|cm|mm)?", str(v).strip().lower())
    if not m:
        return None
    n, unit = float(m.group(1)), m.group(2) or "px"
    return {"px": n, "pt": n / 0.75, "in": n * 96, "cm": n * 96 / 2.54, "mm": n * 96 / 25.4}[unit]


# =====================================================================
#  HTML tree
# =====================================================================
class HtmlNode:
    __slots__ = ("tag", "attrs", "children", "parent")

    def __init__(self, tag, attrs=None, parent=None):
        self.tag = tag
        self.attrs = dict(attrs or {})
        self.children = []
        self.parent = parent

    @property
    def style(self):
        return parse_style(self.attrs.get("style"))

    @property
    def classes(self):
        return (self.attrs.get("class") or "").split()

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)


class HtmlTree(HTMLParser):
    VOID = {"br", "img", "hr", "input", "meta", "link", "col", "wbr"}
    AUTO_CLOSE = {"p": {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote"},
                  "li": {"li"}, "td": {"td", "th", "tr"}, "th": {"td", "th", "tr"}, "tr": {"tr"}}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = HtmlNode("root")
        self.cur = self.root

    @classmethod
    def parse(cls, html):
        t = cls()
        t.feed(html or "")
        t.close()
        return t.root

    def handle_starttag(self, tag, attrs):
        closes = self.AUTO_CLOSE.get(self.cur.tag)
        if closes and tag in closes:
            self.cur = self.cur.parent or self.root
        node = HtmlNode(tag, attrs, self.cur)
        self.cur.children.append(node)
        if tag not in self.VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(HtmlNode(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not None and n.tag != tag:
            n = n.parent
        if n is not None and n.parent is not None:
            self.cur = n.parent

    def handle_data(self, data):
        if data:
            self.cur.children.append(data)


# =====================================================================
#  OOXML element-order helpers (Word rejects files with elements out of schema order)
# =====================================================================
PPR_AFTER_PBDR = ("w:shd", "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct",
                  "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd", "w:snapToGrid",
                  "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
                  "w:textDirection", "w:textAlignment", "w:textboxTightWrap", "w:outlineLvl", "w:divId",
                  "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange")
PPR_AFTER_SHD = PPR_AFTER_PBDR[1:]
RPR_AFTER_SHD = ("w:fitText", "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout",
                 "w:specVanish", "w:oMath")


# Sinhala (and Tamil) are "complex script" in Word: own font slot (w:cs), size (w:szCs),
# bold (w:bCs) and italic (w:iCs). Text in these scripts must use them or Word shows it wrong.
COMPLEX_SCRIPT = re.compile(r"[\u0D80-\u0DFF\u0B80-\u0BFF]")
SINHALA = re.compile(r"[\u0D80-\u0DFF]")
RPR_AFTER_SZCS = ("w:highlight", "w:u", "w:effect", "w:bdr", "w:shd") + RPR_AFTER_SHD
RPR_AFTER_LANG = ("w:eastAsianLayout", "w:specVanish", "w:oMath")


def font_families(css_value):
    """'Calibri, "Iskoola Pota", sans-serif' -> ['Calibri', 'Iskoola Pota', 'sans-serif']"""
    return [f.strip().strip("'\"") for f in (css_value or "").split(",") if f.strip().strip("'\"")]


def _el(tag, **attrs):
    e = OxmlElement(tag)
    for k, v in attrs.items():
        e.set(qn(f"w:{k}"), str(v))
    return e


# =====================================================================
#  DOCX -> HTML
# =====================================================================
class DocxReader:
    BLOCK_STYLES = {"heading 1": ("h1", None), "heading 2": ("h2", None), "heading 3": ("h3", None),
                    "heading 4": ("h4", None), "title": ("p", "doc-title"), "subtitle": ("p", "doc-subtitle"),
                    "no spacing": ("p", "no-spacing"), "quote": ("blockquote", None),
                    "intense quote": ("blockquote", None)}
    NUMFMT_CSS = {"decimal": "decimal", "lowerLetter": "lower-alpha", "upperLetter": "upper-alpha",
                  "lowerRoman": "lower-roman", "upperRoman": "upper-roman"}
    BULLET_CSS = {"o": "circle", "◦": "circle", "▪": "square", "■": "square", "§": "square", "": "square"}

    def __init__(self, path):
        self.path = path
        self.doc = Document(path)
        self._lvl_cache = {}

    # ---------- public ----------
    def to_html(self):
        out, stack = [], []                 # stack of (tag, level, numId)

        def close_to(level, same=None):
            while stack and (stack[-1][1] > level or (stack[-1][1] == level and same and stack[-1][::2] != same)):
                out.append(f"</{stack.pop()[0]}>")

        for el in self._body_blocks(self.doc.element.body):
            tag = el.tag.split("}")[1]
            if tag == "p":
                p = Paragraph(el, self.doc._body)
                info = self._list_info(p)
                if info:
                    ltag, lvl, num_id, css = info
                    close_to(lvl, (ltag, num_id))
                    if not stack or stack[-1][1] < lvl:
                        style = f' style="list-style-type:{css}"' if css not in ("disc", "decimal") else ""
                        out.append(f"<{ltag}{style}>")
                        stack.append((ltag, lvl, num_id))
                    out.append(f"<li>{self._inline(p) or '<br>'}</li>")
                    continue
                close_to(-1)
                out.append(self._paragraph(p))
            elif tag == "tbl":
                close_to(-1)
                out.append(self._table(Table(el, self.doc._body)))
        close_to(-1)
        return "".join(out) or "<p><br></p>"

    def page_setup(self):
        s = self.doc.sections[0]
        mm = lambda v: round(v / 36000, 1) if v is not None else None   # EMU -> mm
        return {"width_mm": mm(s.page_width), "height_mm": mm(s.page_height),
                "margin_left_mm": mm(s.left_margin), "margin_right_mm": mm(s.right_margin),
                "margin_top_mm": mm(s.top_margin), "margin_bottom_mm": mm(s.bottom_margin)}

    # ---------- blocks ----------
    @staticmethod
    def _body_blocks(body):
        for el in body.iterchildren():
            tag = el.tag.split("}")[1]
            if tag in ("p", "tbl"):
                yield el
            elif tag == "sdt":                      # content controls: walk their content
                content = el.find(qn("w:sdtContent"))
                if content is not None:
                    yield from DocxReader._body_blocks(content)

    def _num_pr(self, p):
        pPr = p._p.pPr
        if pPr is not None and pPr.numPr is not None and pPr.numPr.numId is not None:
            return pPr.numPr
        st = p.style
        while st is not None:                       # numbering defined by the paragraph style
            spPr = st.element.pPr
            if spPr is not None and spPr.numPr is not None and spPr.numPr.numId is not None:
                return spPr.numPr
            st = st.base_style
        return None

    def _list_info(self, p):
        num_pr = self._num_pr(p)
        style = (p.style.name if p.style is not None else "").lower()
        if num_pr is None:
            if "list bullet" in style:
                return "ul", self._style_level(style), "style", "disc"
            if "list number" in style:
                return "ol", self._style_level(style), "style", "decimal"
            return None
        num_id = num_pr.numId.val
        lvl = num_pr.ilvl.val if num_pr.ilvl is not None else 0
        if num_id == 0:
            return None
        fmt, text = self._level_def(num_id, lvl)
        if fmt in ("bullet", "none", None):
            return "ul", lvl, num_id, self.BULLET_CSS.get((text or "•")[:1], "disc")
        return "ol", lvl, num_id, self.NUMFMT_CSS.get(fmt, "decimal")

    @staticmethod
    def _style_level(style):
        m = re.search(r"(\d)$", style)
        return int(m.group(1)) - 1 if m else 0

    def _level_def(self, num_id, lvl):
        key = (num_id, lvl)
        if key in self._lvl_cache:
            return self._lvl_cache[key]
        res = (None, None)
        try:
            numbering = self.doc.part.numbering_part.element
            num = numbering.find(f".//{qn('w:num')}[@{qn('w:numId')}='{num_id}']")
            abs_id = num.find(qn("w:abstractNumId")).get(qn("w:val"))
            absn = numbering.find(f".//{qn('w:abstractNum')}[@{qn('w:abstractNumId')}='{abs_id}']")
            lv = absn.find(f"{qn('w:lvl')}[@{qn('w:ilvl')}='{lvl}']")
            fmt = lv.find(qn("w:numFmt")).get(qn("w:val"))
            txt = lv.find(qn("w:lvlText"))
            res = (fmt, txt.get(qn("w:val")) if txt is not None else None)
        except Exception:
            pass
        self._lvl_cache[key] = res
        return res

    def _paragraph_css(self, p):
        css = []
        align = p.alignment if p.alignment is not None else (p.style.paragraph_format.alignment if p.style is not None else None)
        if align in ALIGN_TO_CSS:
            css.append(f"text-align:{ALIGN_TO_CSS[align]}")
        pf = p.paragraph_format
        if pf.left_indent:
            css.append(f"margin-left:{round(pf.left_indent / EMU_PER_PX)}px")
        if pf.right_indent:
            css.append(f"margin-right:{round(pf.right_indent / EMU_PER_PX)}px")
        if pf.first_line_indent:
            css.append(f"text-indent:{round(pf.first_line_indent / EMU_PER_PX)}px")
        ls = pf.line_spacing
        if isinstance(ls, float):
            css.append(f"line-height:{ls:g}")
        elif ls is not None:
            css.append(f"line-height:{ls.pt:g}pt")
        if pf.space_before is not None:
            css.append(f"margin-top:{pf.space_before.pt:g}pt")
        if pf.space_after is not None:
            css.append(f"margin-bottom:{pf.space_after.pt:g}pt")
        pPr = p._p.pPr
        if pPr is not None:
            shd = pPr.find(qn("w:shd"))
            if shd is not None and shd.get(qn("w:fill")) not in (None, "auto", "FFFFFF"):
                css.append(f"background-color:#{shd.get(qn('w:fill'))}")
            bdr = pPr.find(qn("w:pBdr"))
            if bdr is not None:
                for side in ("top", "bottom", "left", "right"):
                    b = bdr.find(qn(f"w:{side}"))
                    if b is not None and b.get(qn("w:val")) not in (None, "none", "nil"):
                        width = max(1, round(int(b.get(qn("w:sz")) or 4) / 6))
                        col = b.get(qn("w:color"))
                        col = "#" + col if col and col != "auto" else "#000"
                        css.append(f"border-{side}:{width}px solid {col}")
        return css

    def _paragraph(self, p):
        style = (p.style.name if p.style is not None else "").lower()
        tag, cls = self.BLOCK_STYLES.get(style, ("p", None))
        css = self._paragraph_css(p)
        inner, page_break = self._inline(p, with_breaks=True)
        attr = (f' class="{cls}"' if cls else "") + (f' style="{";".join(css)}"' if css else "")
        html = f"<{tag}{attr}>{inner or '<br>'}</{tag}>"
        if page_break:
            html += '<hr class="page-break">'
        return html

    def _table(self, t):
        from docx.table import _Cell
        rows = []
        for tr in t._tbl.tr_lst:
            cells = []
            for tc in tr.tc_lst:
                vmerge = tc.tcPr.vMerge if tc.tcPr is not None else None
                if vmerge is not None and vmerge.val != "restart":
                    cells.append('<td><br></td>')          # continued vertical merge: keep the grid
                    continue
                cell = _Cell(tc, t)
                body = "".join(self._paragraph(p) for p in cell.paragraphs)
                span = tc.grid_span
                cs = f' colspan="{span}"' if span and span > 1 else ""
                cells.append(f"<td{cs}>{body}</td>")
            rows.append(f"<tr>{''.join(cells)}</tr>")
        return f'<table class="doc-table"><tbody>{"".join(rows)}</tbody></table>'

    # ---------- inline ----------
    def _inline(self, p, with_breaks=False):
        parts, page_break = [], False
        items = p.iter_inner_content() if hasattr(p, "iter_inner_content") else p.runs
        for item in items:
            if isinstance(item, Hyperlink):
                inner = "".join(self._run(r)[0] for r in item.runs)
                href = html_lib.escape(item.address or "#")
                parts.append(f'<a href="{href}">{inner}</a>')
            elif isinstance(item, Run):
                h, pb = self._run(item)
                parts.append(h)
                page_break = page_break or pb
        html = "".join(parts)
        return (html, page_break) if with_breaks else html

    @staticmethod
    def _complex_script_format(rpr):
        """Sinhala / Tamil formatting of a run: font (w:rFonts w:cs), size (w:szCs), bold (w:bCs), italic (w:iCs)."""
        out = {}
        if rpr is None:
            return out
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is not None and fonts.get(qn("w:cs")):
            out["font"] = fonts.get(qn("w:cs"))
        sz = rpr.find(qn("w:szCs"))
        if sz is not None and sz.get(qn("w:val")):
            try:
                out["size"] = int(sz.get(qn("w:val"))) / 2
            except ValueError:
                pass
        for tag, key in (("w:bCs", "bold"), ("w:iCs", "italic")):
            el = rpr.find(qn(tag))
            if el is not None and el.get(qn("w:val")) not in ("0", "false", "off"):
                out[key] = True
        return out

    def _run(self, run):
        pieces, page_break = [], False
        for child in run._r.iterchildren():
            name = child.tag.split("}")[1]
            if name == "t":
                txt = html_lib.escape(child.text or "")
                pieces.append(re.sub(r"  ", " &nbsp;", txt))
            elif name == "tab":
                pieces.append("&emsp;")
            elif name in ("br", "cr"):
                if child.get(qn("w:type")) == "page":
                    page_break = True
                else:
                    pieces.append("<br>")
            elif name == "drawing":
                pieces.append(self._image(child))
        text = "".join(pieces)
        if not text:
            return "", page_break
        css = []
        f = run.font
        rpr = run._r.rPr
        complex_text = bool(COMPLEX_SCRIPT.search(text))
        cs = self._complex_script_format(rpr) if complex_text else {}
        try:
            if cs.get("size"):
                css.append(f"font-size:{cs['size']:g}pt")          # Sinhala size (w:szCs)
            elif f.size:
                css.append(f"font-size:{f.size.pt:g}pt")
        except Exception:
            pass
        try:
            if f.color is not None and f.color.type is not None and f.color.rgb is not None:
                css.append(f"color:#{f.color.rgb}")
        except Exception:
            pass
        families = [n for n in (f.name, cs.get("font")) if n]
        if families:                                              # Latin font, then the Sinhala one
            css.append("font-family:" + ", ".join(f"'{n}'" for n in dict.fromkeys(families)))
        if f.all_caps:
            css.append("text-transform:uppercase")
        if f.small_caps:
            css.append("font-variant:small-caps")
        hl = None
        try:
            hl = HIGHLIGHT_CSS.get(f.highlight_color)
        except Exception:
            pass
        shd = run._r.rPr.find(qn("w:shd")) if run._r.rPr is not None else None
        if shd is not None and shd.get(qn("w:fill")) not in (None, "auto"):
            hl = "#" + shd.get(qn("w:fill"))
        if hl:
            css.append(f"background-color:{hl}")
        if f.superscript:
            text = f"<sup>{text}</sup>"
        if f.subscript:
            text = f"<sub>{text}</sub>"
        if run.bold or cs.get("bold"):
            text = f"<b>{text}</b>"
        if run.italic or cs.get("italic"):
            text = f"<i>{text}</i>"
        if run.underline:
            text = f"<u>{text}</u>"
        if f.strike:
            text = f"<s>{text}</s>"
        if css:
            text = f'<span style="{";".join(css)}">{text}</span>'
        return text, page_break

    def _image(self, drawing):
        try:
            blip = drawing.find(".//" + qn("a:blip"))
            rid = blip.get(qn("r:embed"))
            part = self.doc.part.related_parts[rid]
            data = base64.b64encode(part.blob).decode()
            ext = drawing.find(".//" + qn("wp:extent"))
            w = round(int(ext.get("cx")) / EMU_PER_PX) if ext is not None else None
            style = f' style="width:{w}px"' if w else ""
            return f'<img src="data:{part.content_type};base64,{data}"{style}>'
        except Exception:
            return ""


# =====================================================================
#  Word numbering (real bullet / number lists, restarting per list)
# =====================================================================
class NumberingBuilder:
    BULLETS = {"disc": ("•", "Arial"), "circle": ("o", "Courier New"), "square": ("▪", "Arial")}
    ORDERED = {"decimal": "decimal", "lower-alpha": "lowerLetter", "upper-alpha": "upperLetter",
               "lower-roman": "lowerRoman", "upper-roman": "upperRoman", "lower-latin": "lowerLetter",
               "upper-latin": "upperLetter"}
    BULLET_CYCLE = ["disc", "circle", "square"]
    ORDER_CYCLE = ["decimal", "lower-alpha", "lower-roman"]

    def __init__(self, doc):
        self.el = doc.part.numbering_part.element
        abs_ids = [int(a.get(qn("w:abstractNumId"))) for a in self.el.findall(qn("w:abstractNum"))]
        num_ids = [int(n.get(qn("w:numId"))) for n in self.el.findall(qn("w:num"))]
        self.next_abs = max(abs_ids, default=0) + 1
        self.next_num = max(num_ids, default=0) + 1

    def _level(self, kind, style, lvl, at):
        """Format for level `lvl`; the chosen `style` applies at level `at` (where the list sits)."""
        if kind == "ul":
            cyc = self.BULLET_CYCLE
            start = cyc.index(style) if style in cyc else at % 3
            char, font = self.BULLETS[cyc[(start + lvl - at) % 3]]
            return "bullet", char, font
        cyc = self.ORDER_CYCLE
        if lvl == at and style in self.ORDERED:
            name = style
        else:
            base = cyc.index(style) if style in cyc else at % 3
            name = cyc[(base + lvl - at) % 3]
        return self.ORDERED[name], f"%{lvl + 1}.", None

    def new_list(self, kind, style=None, at_level=0):
        aid, nid = self.next_abs, self.next_num
        self.next_abs += 1
        self.next_num += 1
        absn = OxmlElement("w:abstractNum")
        absn.set(qn("w:abstractNumId"), str(aid))
        absn.append(_el("w:multiLevelType", val="hybridMultilevel"))
        for lvl in range(9):
            fmt, text, font = self._level(kind, style, lvl, at_level)
            L = OxmlElement("w:lvl")
            L.set(qn("w:ilvl"), str(lvl))
            for e in (_el("w:start", val=1), _el("w:numFmt", val=fmt), _el("w:lvlText", val=text), _el("w:lvlJc", val="left")):
                L.append(e)
            pPr = OxmlElement("w:pPr")
            pPr.append(_el("w:ind", left=720 * (lvl + 1), hanging=360))
            L.append(pPr)
            if font:
                rPr = OxmlElement("w:rPr")
                rPr.append(_el("w:rFonts", ascii=font, hAnsi=font, hint="default"))
                L.append(rPr)
            absn.append(L)
        first_num = self.el.find(qn("w:num"))
        if first_num is not None:
            first_num.addprevious(absn)                # abstractNums must come before nums
        else:
            self.el.append(absn)
        num = OxmlElement("w:num")
        num.set(qn("w:numId"), str(nid))
        num.append(_el("w:abstractNumId", val=aid))
        self.el.append(num)
        return nid


# =====================================================================
#  HTML -> DOCX
# =====================================================================
class DocxWriter:
    BLOCK = {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li",
             "table", "hr", "pre", "section", "article", "header", "footer"}
    HEADINGS = {"h1": "Heading 1", "h2": "Heading 2", "h3": "Heading 3", "h4": "Heading 4",
                "h5": "Heading 4", "h6": "Heading 4"}
    CLASS_STYLES = {"doc-title": "Title", "doc-subtitle": "Subtitle", "no-spacing": "No Spacing"}
    FALLBACK_PT = {"h1": 20, "h2": 16, "h3": 13, "h4": 12, "h5": 11, "h6": 11, "Title": 28, "Subtitle": 13}
    BLOCKISH = {"p", "div", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"}

    def __init__(self, base_path=None, page=None):
        if base_path and base_path.lower().endswith(".docx") and os.path.isfile(base_path):
            self.doc = Document(base_path)
            body = self.doc.element.body
            for el in list(body.iterchildren()):
                if el.tag != qn("w:sectPr"):          # keep page setup, headers & footers
                    body.remove(el)
        else:
            self.doc = Document()
            sec = self.doc.sections[0]
            sec.page_width, sec.page_height = Mm(210), Mm(297)
            for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
                setattr(sec, side, Inches(1))
            normal = self.doc.styles["Normal"]
            normal.font.name = "Calibri"
            normal.font.size = Pt(11)
        if page:
            self._apply_page(page)
        sec = self.doc.sections[0]
        self.max_img_px = max(50, (sec.page_width - sec.left_margin - sec.right_margin) / EMU_PER_PX)
        self.numbering = None

    def _apply_page(self, page):
        sec = self.doc.sections[0]
        if page.get("width_mm"):
            sec.page_width, sec.page_height = Mm(page["width_mm"]), Mm(page["height_mm"])
            from docx.enum.section import WD_ORIENT
            sec.orientation = WD_ORIENT.LANDSCAPE if page["width_mm"] > page["height_mm"] else WD_ORIENT.PORTRAIT
        for k in ("left", "right", "top", "bottom"):
            v = page.get(f"margin_{k}_mm")
            if v is not None:
                setattr(sec, f"{k}_margin", Mm(v))

    # ---------- public ----------
    def write(self, html, out_path):
        root = HtmlTree.parse(html)
        self._blocks(root, level=0)
        if not self.doc.paragraphs and not self.doc.tables:
            self.doc.add_paragraph()
        tmp = out_path + ".tmp"
        self.doc.save(tmp)
        os.replace(tmp, out_path)
        return out_path

    # ---------- blocks ----------
    def _is_block(self, n):
        return isinstance(n, HtmlNode) and n.tag in self.BLOCK

    def _blocks(self, node, level):
        """Walk children of a block container; collect inline runs into paragraphs."""
        pending = []

        def flush():
            if any((isinstance(c, str) and c.strip()) or isinstance(c, HtmlNode) for c in pending):
                holder = HtmlNode("p", parent=node)
                holder.children = list(pending)
                self._paragraph(holder, node)
            pending.clear()

        for ch in node.children:
            if self._is_block(ch):
                flush()
                self._block(ch, level)
            elif isinstance(ch, HtmlNode) and ch.tag == "br" and not pending:
                self.doc.add_paragraph()
            else:
                pending.append(ch)
        flush()

    def _block(self, n, level):
        t = n.tag
        if t in ("ul", "ol"):
            self._list(n, level)
        elif t == "li":
            self._list_item(n, None, level)               # stray <li> outside a list: plain paragraph
        elif t == "table":
            self._table(n)
        elif t == "hr":
            if "page-break" in n.classes:
                self.doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
            else:
                self._rule()
        elif any(self._is_block(c) for c in n.children) and t not in self.HEADINGS:
            self._blocks(n, level)                     # div wrapping paragraphs
        else:
            self._paragraph(n, n)

    def _style(self, name):
        try:
            return self.doc.styles[name]
        except KeyError:
            return None

    def _paragraph(self, n, style_src, style_name=None, prefix=None):
        tag = n.tag
        if not style_name:
            cls_style = next((self.CLASS_STYLES[c] for c in n.classes if c in self.CLASS_STYLES), None)
            # a <blockquote> with inline style comes from "increase indent" → indent, not the Quote style
            is_quote = tag == "blockquote" and not n.attrs.get("style") and self._style("Quote") is not None
            style_name = cls_style or self.HEADINGS.get(tag) or ("Quote" if is_quote else None)
        para = self.doc.add_paragraph()
        fallback = None
        if style_name and self._style(style_name) is not None:
            para.style = self._style(style_name)
        elif style_name in self.FALLBACK_PT or tag in self.HEADINGS:
            fallback = self.FALLBACK_PT.get(style_name) or self.FALLBACK_PT[tag]
        css = {**style_src.style, **n.style} if style_src is not n else n.style
        self._paragraph_format(para, css, n, tag)
        fmt = {"bold": True, "size": fallback} if fallback else {}
        if prefix:
            para.add_run(prefix)
        self._inline(n, para, fmt)
        return para

    def _paragraph_format(self, para, css, n, tag):
        align = css.get("text-align") or n.attrs.get("align")
        if align in CSS_TO_ALIGN:
            para.alignment = CSS_TO_ALIGN[align]
        pf = para.paragraph_format
        ml = parse_length_px(css.get("margin-left") or css.get("padding-left") or self._margin_side(css.get("margin"), 3))
        if tag == "blockquote" and not ml and n.attrs.get("style"):
            ml = 40
        if ml:
            pf.left_indent = Emu(int(ml * EMU_PER_PX))
        mr = parse_length_px(css.get("margin-right"))
        if mr:
            pf.right_indent = Emu(int(mr * EMU_PER_PX))
        ti = css.get("text-indent")
        if ti:
            v = parse_length_px(ti.lstrip("-"))
            if v:
                pf.first_line_indent = Emu(int((-v if ti.strip().startswith("-") else v) * EMU_PER_PX))
        lh = (css.get("line-height") or "").strip()
        if lh:
            try:
                pf.line_spacing = float(lh)
            except ValueError:
                pt = parse_size_pt(lh)
                if pt:
                    pf.line_spacing = Pt(pt)
        for key, attr in (("margin-top", "space_before"), ("margin-bottom", "space_after")):
            v = css.get(key)
            if v is not None:
                pt = parse_size_pt(v) if v.strip() not in ("0", "0px", "0pt") else 0
                if pt is not None:
                    setattr(pf, attr, Pt(pt))
        pPr = para._p.get_or_add_pPr()
        borders = {side: css.get(f"border-{side}") for side in ("top", "bottom", "left", "right")}
        if css.get("border"):
            borders = {side: css["border"] for side in borders}
        borders = {k: v for k, v in borders.items() if v and "none" not in v}
        if borders:
            bdr = OxmlElement("w:pBdr")
            for side in ("top", "left", "bottom", "right"):           # schema order
                if side in borders:
                    m = re.search(r"([\d.]+)px", borders[side])
                    sz = max(4, min(24, int(float(m.group(1)) * 6))) if m else 6
                    col = parse_color(borders[side].split()[-1]) or "000000"
                    bdr.append(_el(f"w:{side}", val="single", sz=sz, space=4, color=col))
            pPr.insert_element_before(bdr, *(("w:shd",) + PPR_AFTER_PBDR[1:]))
        bg = parse_color(css.get("background-color") or css.get("background"))
        if bg and bg != "FFFFFF":
            pPr.insert_element_before(_el("w:shd", val="clear", color="auto", fill=bg), *PPR_AFTER_SHD)

    @staticmethod
    def _margin_side(shorthand, idx):
        """CSS margin shorthand → one side (0 top, 1 right, 2 bottom, 3 left)."""
        parts = (shorthand or "").split()
        if not parts:
            return None
        order = {1: [0, 0, 0, 0], 2: [0, 1, 0, 1], 3: [0, 1, 2, 1], 4: [0, 1, 2, 3]}.get(len(parts))
        return parts[order[idx]] if order else None

    # ---------- lists (real Word numbering) ----------
    def _list(self, n, level):
        if self.numbering is None:
            self.numbering = NumberingBuilder(self.doc)
        style = (n.style.get("list-style-type") or n.attrs.get("type") or "").strip().lower()
        style = {"a": "lower-alpha", "A": "upper-alpha", "i": "lower-roman", "I": "upper-roman", "1": "decimal"}.get(
            n.attrs.get("type", ""), style)
        num_id = self.numbering.new_list(n.tag, style or None, at_level=min(level, 8))
        for li in n.children:
            if isinstance(li, HtmlNode) and li.tag == "li":
                self._list_item(li, num_id, level)
            elif isinstance(li, HtmlNode) and li.tag in ("ul", "ol"):
                self._list(li, level + 1)

    def _list_item(self, li, num_id, level):
        holder = HtmlNode("p", li.attrs, li.parent)
        nested = []
        for c in li.children:
            if isinstance(c, HtmlNode) and c.tag in ("ul", "ol"):
                nested.append(c)
            elif isinstance(c, HtmlNode) and c.tag in ("p", "div"):
                holder.children.extend(c.children)
            else:
                holder.children.append(c)
        style = "List Paragraph" if self._style("List Paragraph") is not None else None
        para = self._paragraph(holder, holder, style_name=style)
        if num_id is not None:
            num_pr = para._p.get_or_add_pPr().get_or_add_numPr()
            num_pr.get_or_add_ilvl().val = min(level, 8)
            num_pr.get_or_add_numId().val = num_id
        for sub in nested:
            self._list(sub, level + 1)

    def _rule(self):
        para = self.doc.add_paragraph()
        bdr = OxmlElement("w:pBdr")
        bdr.append(_el("w:bottom", val="single", sz=6, space=1, color="999999"))
        para._p.get_or_add_pPr().insert_element_before(bdr, *(("w:shd",) + PPR_AFTER_PBDR[1:]))

    # ---------- tables (with merged cells) ----------
    def _table(self, n):
        rows = []

        def collect(node):
            for c in node.children:
                if isinstance(c, HtmlNode):
                    if c.tag == "tr":
                        rows.append([x for x in c.children if isinstance(x, HtmlNode) and x.tag in ("td", "th")])
                    elif c.tag in ("thead", "tbody", "tfoot"):
                        collect(c)
        collect(n)
        rows = [r for r in rows if r]
        if not rows:
            return

        def span(c):
            try:
                return max(1, int(c.attrs.get("colspan", 1)))
            except ValueError:
                return 1
        cols = max(sum(span(c) for c in r) for r in rows)
        table = self.doc.add_table(rows=len(rows), cols=cols)
        if self._style("Table Grid") is not None:
            table.style = self._style("Table Grid")
        for i, r in enumerate(rows):
            col = 0
            for cell_node in r:
                if col >= cols:
                    break
                s = min(span(cell_node), cols - col)
                cell = table.cell(i, col)
                self._fill_cell(cell, cell_node)
                if s > 1:
                    cell.merge(table.cell(i, col + s - 1))
                bg = parse_color(cell_node.style.get("background-color"))
                if bg:
                    tcPr = cell._tc.get_or_add_tcPr()
                    tcPr.append(_el("w:shd", val="clear", color="auto", fill=bg))
                col += s
        self.doc.add_paragraph()                         # Word needs a paragraph after a table

    def _fill_cell(self, cell, cell_node):
        first = cell.paragraphs[0]
        head = {"bold": True} if cell_node.tag == "th" else {}
        blocks = [c for c in cell_node.children if self._is_block(c)]
        if not blocks:
            self._inline(cell_node, first, dict(head))
            return
        used = False
        for b in blocks:
            para = first if not used else cell.add_paragraph()
            used = True
            self._paragraph_format(para, b.style, b, b.tag)
            self._inline(b, para, dict(head))

    # ---------- inline ----------
    @staticmethod
    def _trailing_br(node):
        """The last <br> of a block is only a placeholder (browsers add it to keep empty lines open)."""
        for ch in reversed(node.children):
            if isinstance(ch, str):
                if ch.strip():
                    return None
                continue
            return ch if ch.tag == "br" else None
        return None

    def _inline(self, node, para, fmt):
        skip = self._trailing_br(node) if node.tag in self.BLOCKISH else None
        for ch in node.children:
            if ch is skip:
                continue
            if isinstance(ch, str):
                text = re.sub(r"[ \t\r\n]+", " ", ch).replace("\xa0", " ").replace(" ", "\t")
                if text:
                    self._apply(para.add_run(text), fmt)
                continue
            t = ch.tag
            f = dict(fmt)
            if t in ("b", "strong"):
                f["bold"] = True
            elif t in ("i", "em"):
                f["italic"] = True
            elif t == "u":
                f["underline"] = True
            elif t in ("s", "strike", "del"):
                f["strike"] = True
            elif t == "sup":
                f["sup"] = True
            elif t == "sub":
                f["sub"] = True
            elif t == "br":
                para.add_run().add_break()
                continue
            elif t == "img":
                self._picture(ch, para)
                continue
            elif t == "a" and ch.attrs.get("href"):
                self._css_fmt(ch.style, f)
                self._hyperlink(para, ch, f)
                continue
            elif t == "font":
                if ch.attrs.get("color"):
                    f["color"] = parse_color(ch.attrs["color"]) or f.get("color")
                if ch.attrs.get("face"):
                    fams = font_families(ch.attrs["face"])
                    if fams:
                        f["font"], f["fonts"] = fams[0], fams
                if ch.attrs.get("size") in FONT_TAG_SIZES:
                    f["size"] = FONT_TAG_SIZES[ch.attrs["size"]]
            elif t in ("ul", "ol", "table"):
                continue                                  # not allowed inline
            self._css_fmt(ch.style, f)
            self._inline(ch, para, f)

    def _hyperlink(self, para, node, fmt):
        """A real, clickable Word hyperlink."""
        from docx.opc.constants import RELATIONSHIP_TYPE as RT
        url = node.attrs["href"]
        f = dict(fmt, underline=True)
        f.setdefault("color", "0563C1")
        before = len(para._p)
        self._inline(node, para, f)
        new_runs = list(para._p)[before:]
        if not new_runs:
            return
        rid = para.part.relate_to(url, RT.HYPERLINK, is_external=True)
        link = OxmlElement("w:hyperlink")
        link.set(qn("r:id"), rid)
        for r in new_runs:
            link.append(r)                                # moves the run inside the link
        para._p.append(link)

    @staticmethod
    def _css_fmt(css, f):
        if not css:
            return
        w = css.get("font-weight", "")
        if w in ("bold", "bolder") or (w.isdigit() and int(w) >= 600):
            f["bold"] = True
        elif w in ("normal", "400"):
            f["bold"] = False
        if css.get("font-style") == "italic":
            f["italic"] = True
        deco = css.get("text-decoration", "") + " " + css.get("text-decoration-line", "")
        if "underline" in deco:
            f["underline"] = True
        if "line-through" in deco:
            f["strike"] = True
        c = parse_color(css.get("color"))
        if c:
            f["color"] = c
        bg = parse_color(css.get("background-color") or css.get("background"))
        if bg and bg != "FFFFFF":
            f["bg"] = bg
        size = parse_size_pt(css.get("font-size"))
        if size:
            f["size"] = size
        if css.get("font-family"):
            fams = font_families(css["font-family"])
            if fams:
                f["font"] = fams[0]
                f["fonts"] = fams
        if css.get("vertical-align") == "super":
            f["sup"] = True
        if css.get("vertical-align") == "sub":
            f["sub"] = True
        tt = css.get("text-transform")
        if tt == "uppercase":
            f["caps"] = True
        elif tt == "none":
            f["caps"] = False
        fv = css.get("font-variant") or css.get("font-variant-caps")
        if fv and "small-caps" in fv:
            f["smallcaps"] = True

    # set by the app: FontCatalog (which installed fonts contain Sinhala); None in tests -> name list
    font_catalog = None

    @classmethod
    def _sinhala_font(cls, families):
        """First font of the CSS list that can show Sinhala, else the PC's Sinhala default."""
        cat = cls.font_catalog
        for name in families:
            ok = cat.supports_sinhala(name) if cat else None
            if ok or (ok is None and name in ("Iskoola Pota", "Nirmala UI", "Noto Sans Sinhala", "Abhaya Libre")):
                return name
        return cat.sinhala_default() if cat else "Iskoola Pota"

    @classmethod
    def _apply(cls, run, f):
        if f.get("bold"):
            run.bold = True
        if f.get("italic"):
            run.italic = True
        if f.get("underline"):
            run.underline = True
        if f.get("strike"):
            run.font.strike = True
        if f.get("caps"):
            run.font.all_caps = True
        if f.get("smallcaps"):
            run.font.small_caps = True
        if f.get("sup"):
            run.font.superscript = True
        if f.get("sub"):
            run.font.subscript = True
        if f.get("color"):
            run.font.color.rgb = RGBColor.from_string(f["color"])
        if f.get("size"):
            run.font.size = Pt(round(f["size"] * 2) / 2)
        complex_text = bool(COMPLEX_SCRIPT.search(run.text or ""))
        sinhala = bool(SINHALA.search(run.text or ""))
        if f.get("font") or sinhala:
            rpr = run._r.get_or_add_rPr()
            fonts = rpr.get_or_add_rFonts()                          # schema-correct position
            latin = f.get("font")
            if latin:
                run.font.name = latin
                for k in ("w:ascii", "w:hAnsi", "w:eastAsia"):
                    fonts.set(qn(k), latin)
            # Sinhala text needs a font that really has Sinhala letters (Calibri has none)
            cs_font = cls._sinhala_font(f.get("fonts") or ([latin] if latin else [])) if sinhala else latin
            if cs_font:
                fonts.set(qn("w:cs"), cs_font)
            if sinhala:
                fonts.set(qn("w:hint"), "cs")
        if complex_text:                                             # Word reads these for Sinhala / Tamil
            rpr = run._r.get_or_add_rPr()
            if f.get("bold"):
                rpr.get_or_add_bCs()
            if f.get("italic"):
                rpr.get_or_add_iCs()
            if f.get("size"):
                sz = rpr.find(qn("w:szCs"))
                if sz is None:
                    sz = rpr.insert_element_before(OxmlElement("w:szCs"), *RPR_AFTER_SZCS)
                sz.set(qn("w:val"), str(int(round(f["size"] * 2))))
            if sinhala and rpr.find(qn("w:lang")) is None:
                rpr.insert_element_before(_el("w:lang", bidi="si-LK"), *RPR_AFTER_LANG)
        if f.get("bg") in CSS_TO_HIGHLIGHT:                 # one of Word's 15 highlight colours
            run.font.highlight_color = CSS_TO_HIGHLIGHT[f["bg"]]
        elif f.get("bg"):
            rpr = run._r.get_or_add_rPr()
            rpr.insert_element_before(_el("w:shd", val="clear", color="auto", fill=f["bg"]), *RPR_AFTER_SHD)

    def _picture(self, node, para):
        src = node.attrs.get("src", "")
        if not src.startswith("data:"):
            return
        try:
            data = base64.b64decode(src.split(",", 1)[1])
        except Exception:
            return
        css = node.style
        w = parse_length_px(css.get("width") or node.attrs.get("width"))
        if not w:
            try:
                from PIL import Image
                with Image.open(io.BytesIO(data)) as im:
                    w = im.width
            except Exception:
                w = 300
        w = min(w, self.max_img_px)
        try:
            para.add_run().add_picture(io.BytesIO(data), width=Emu(int(w * EMU_PER_PX)))
        except Exception:
            pass


# =====================================================================
#  Microsoft Word automation
# =====================================================================
class WordAutomation:
    WD_FORMAT_DOCX = 16
    WD_EXPORT_PDF = 17

    @staticmethod
    def _run(fn):
        import pythoncom
        import win32com.client
        pythoncom.CoInitialize()
        try:
            app = win32com.client.DispatchEx("Word.Application")
            app.Visible = False
            app.DisplayAlerts = 0
            try:
                return fn(app)
            finally:
                app.Quit()
        finally:
            pythoncom.CoUninitialize()

    @classmethod
    def to_docx(cls, src, out=None):
        """.doc / .rtf / .odt → .docx (so the editor can read it)."""
        out = out or os.path.join(tempfile.gettempdir(), f"tekton_{uuid.uuid4().hex}.docx")

        def job(app):
            d = app.Documents.Open(os.path.abspath(src), ReadOnly=True, AddToRecentFiles=False, ConfirmConversions=False)
            d.SaveAs2(os.path.abspath(out), FileFormat=cls.WD_FORMAT_DOCX)
            d.Close(False)
        cls._run(job)
        return out

    @classmethod
    def to_pdf(cls, docx, out):
        def job(app):
            d = app.Documents.Open(os.path.abspath(docx), ReadOnly=True, AddToRecentFiles=False)
            d.ExportAsFixedFormat(os.path.abspath(out), cls.WD_EXPORT_PDF)
            d.Close(False)
        cls._run(job)
        return out

    @staticmethod
    def open_in_word(path):
        os.startfile(path)


# =====================================================================
#  Templates
# =====================================================================
class TemplateLibrary:
    """Template = an HTML file whose first line is  <!-- TEKTON template | Name | Description -->"""

    HEADER = re.compile(r"<!--\s*TEKTON template\s*\|\s*(.*?)\s*\|\s*(.*?)\s*-->", re.S)

    def __init__(self, builtin_dir, user_dir):
        self.builtin_dir = builtin_dir
        self.user_dir = user_dir

    def _scan(self, folder, kind):
        out = []
        if not os.path.isdir(folder):
            return out
        for f in sorted(os.listdir(folder)):
            if f.lower().endswith(".html"):
                path = os.path.join(folder, f)
                with open(path, encoding="utf-8") as fh:
                    head = fh.read(600)
                m = self.HEADER.search(head)
                name, desc = (m.group(1), m.group(2)) if m else (os.path.splitext(f)[0].replace("_", " ").title(), "")
                out.append({"id": f"{kind}:{f}", "name": name, "description": desc, "kind": kind})
        return out

    def list(self):
        return self._scan(self.builtin_dir, "builtin") + self._scan(self.user_dir, "user")

    def load(self, tid):
        kind, fname = tid.split(":", 1)
        folder = self.builtin_dir if kind == "builtin" else self.user_dir
        path = os.path.join(folder, os.path.basename(fname))
        with open(path, encoding="utf-8") as fh:
            return self.HEADER.sub("", fh.read(), count=1).strip()

    def save(self, name, html, description="Saved from TEKTON"):
        os.makedirs(self.user_dir, exist_ok=True)
        safe = re.sub(r"[^A-Za-z0-9 _-]+", "", name).strip().replace(" ", "_") or "template"
        path = os.path.join(self.user_dir, f"{safe}.html")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(f"<!-- TEKTON template | {name} | {description} -->\n{html}")
        return path
