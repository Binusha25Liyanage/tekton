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
#  DOCX -> HTML
# =====================================================================
class DocxReader:
    HEADING_STYLES = {"heading 1": "h1", "heading 2": "h2", "heading 3": "h3", "heading 4": "h4",
                      "title": "h1", "subtitle": "h2", "quote": "blockquote", "intense quote": "blockquote"}

    def __init__(self, path):
        self.path = path
        self.doc = Document(path)
        self._numfmt_cache = {}

    # ---------- public ----------
    def to_html(self):
        out = []
        list_stack = []                     # [(tag, level)]
        for el in self._body_blocks(self.doc.element.body):
            tag = el.tag.split("}")[1]
            if tag == "p":
                p = Paragraph(el, self.doc._body)
                info = self._list_info(p)
                if info:
                    ltag, lvl = info
                    while list_stack and (list_stack[-1][1] > lvl or (list_stack[-1][1] == lvl and list_stack[-1][0] != ltag)):
                        out.append(f"</{list_stack.pop()[0]}>")
                    if not list_stack or list_stack[-1][1] < lvl:
                        out.append(f"<{ltag}>")
                        list_stack.append((ltag, lvl))
                    out.append(f"<li>{self._inline(p) or '<br>'}</li>")
                    continue
                while list_stack:
                    out.append(f"</{list_stack.pop()[0]}>")
                out.append(self._paragraph(p))
            elif tag == "tbl":
                while list_stack:
                    out.append(f"</{list_stack.pop()[0]}>")
                out.append(self._table(Table(el, self.doc._body)))
        while list_stack:
            out.append(f"</{list_stack.pop()[0]}>")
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

    def _list_info(self, p):
        pPr = p._p.pPr
        num_pr = pPr.numPr if pPr is not None else None
        style = (p.style.name if p.style is not None else "").lower()
        if num_pr is None or num_pr.numId is None:
            if "list bullet" in style:
                return "ul", self._style_level(style)
            if "list number" in style:
                return "ol", self._style_level(style)
            return None
        num_id = num_pr.numId.val
        lvl = num_pr.ilvl.val if num_pr.ilvl is not None else 0
        if num_id == 0:
            return None
        fmt = self._numfmt(num_id, lvl)
        return ("ul" if fmt in ("bullet", "none", None) else "ol"), lvl

    @staticmethod
    def _style_level(style):
        m = re.search(r"(\d)$", style)
        return int(m.group(1)) - 1 if m else 0

    def _numfmt(self, num_id, lvl):
        key = (num_id, lvl)
        if key in self._numfmt_cache:
            return self._numfmt_cache[key]
        fmt = None
        try:
            numbering = self.doc.part.numbering_part.element
            num = numbering.find(f".//{qn('w:num')}[@{qn('w:numId')}='{num_id}']")
            abs_id = num.find(qn("w:abstractNumId")).get(qn("w:val"))
            absn = numbering.find(f".//{qn('w:abstractNum')}[@{qn('w:abstractNumId')}='{abs_id}']")
            lv = absn.find(f"{qn('w:lvl')}[@{qn('w:ilvl')}='{lvl}']")
            fmt = lv.find(qn("w:numFmt")).get(qn("w:val"))
        except Exception:
            pass
        self._numfmt_cache[key] = fmt
        return fmt

    def _paragraph(self, p):
        style = (p.style.name if p.style is not None else "").lower()
        tag = self.HEADING_STYLES.get(style, "p")
        css = []
        align = p.alignment if p.alignment is not None else (p.style.paragraph_format.alignment if p.style is not None else None)
        if align in ALIGN_TO_CSS:
            css.append(f"text-align:{ALIGN_TO_CSS[align]}")
        ind = p.paragraph_format.left_indent
        if ind:
            css.append(f"margin-left:{round(ind / EMU_PER_PX)}px")
        inner, page_break = self._inline(p, with_breaks=True)
        attr = f' style="{";".join(css)}"' if css else ""
        html = f"<{tag}{attr}>{inner or '<br>'}</{tag}>"
        if page_break:
            html += '<hr class="page-break">'
        return html

    def _table(self, t):
        rows = []
        for row in t.rows:
            cells = []
            seen = set()
            for cell in row.cells:
                if id(cell._tc) in seen:            # merged cells repeat
                    continue
                seen.add(id(cell._tc))
                body = "".join(self._paragraph(p) for p in cell.paragraphs)
                cells.append(f"<td>{body}</td>")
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
        try:
            if f.size:
                css.append(f"font-size:{f.size.pt:g}pt")
        except Exception:
            pass
        try:
            if f.color is not None and f.color.type is not None and f.color.rgb is not None:
                css.append(f"color:#{f.color.rgb}")
        except Exception:
            pass
        if f.name:
            css.append(f"font-family:'{f.name}'")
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
        if run.bold:
            text = f"<b>{text}</b>"
        if run.italic:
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
#  HTML -> DOCX
# =====================================================================
class DocxWriter:
    BLOCK = {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li",
             "table", "hr", "pre", "section", "article", "header", "footer"}
    HEADINGS = {"h1": "Heading 1", "h2": "Heading 2", "h3": "Heading 3", "h4": "Heading 4",
                "h5": "Heading 4", "h6": "Heading 4"}
    HEADING_FALLBACK_PT = {"h1": 20, "h2": 16, "h3": 13, "h4": 12, "h5": 11, "h6": 11}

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

    def _apply_page(self, page):
        sec = self.doc.sections[0]
        if page.get("width_mm"):
            sec.page_width, sec.page_height = Mm(page["width_mm"]), Mm(page["height_mm"])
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

    def _blocks(self, node, level, list_kind=None):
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
                self._block(ch, level, list_kind)
            elif isinstance(ch, HtmlNode) and ch.tag == "br" and not pending:
                self.doc.add_paragraph()
            else:
                pending.append(ch)
        flush()

    def _block(self, n, level, list_kind):
        t = n.tag
        if t in ("ul", "ol"):
            for li in n.children:
                if isinstance(li, HtmlNode) and li.tag == "li":
                    self._list_item(li, t, level)
                elif isinstance(li, HtmlNode) and li.tag in ("ul", "ol"):
                    self._block(li, level + 1, t)
        elif t == "li":
            self._list_item(n, list_kind or "ul", level)
        elif t == "table":
            self._table(n)
        elif t == "hr":
            if "page-break" in n.classes:
                self.doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
            else:
                self._rule()
        elif any(self._is_block(c) for c in n.children) and t not in self.HEADINGS:
            self._blocks(n, level, list_kind)          # div wrapping paragraphs
        else:
            self._paragraph(n, n)

    def _style(self, name):
        try:
            return self.doc.styles[name]
        except KeyError:
            return None

    def _paragraph(self, n, style_src, style_name=None, prefix=None):
        tag = n.tag
        # a <blockquote> with inline style comes from "increase indent" → indent, not the Quote style
        is_quote = tag == "blockquote" and not n.attrs.get("style") and self._style("Quote") is not None
        style_name = style_name or self.HEADINGS.get(tag) or ("Quote" if is_quote else None)
        para = self.doc.add_paragraph()
        heading_fallback = False
        if style_name and self._style(style_name) is not None:
            para.style = self._style(style_name)
        elif tag in self.HEADINGS:
            heading_fallback = True
        css = {**style_src.style, **n.style} if style_src is not n else n.style
        align = css.get("text-align") or n.attrs.get("align")
        if align in CSS_TO_ALIGN:
            para.alignment = CSS_TO_ALIGN[align]
        ml = parse_length_px(css.get("margin-left") or css.get("padding-left") or self._margin_left(css.get("margin")))
        if tag == "blockquote" and not ml:
            ml = 40
        if ml:
            para.paragraph_format.left_indent = Emu(int(ml * EMU_PER_PX))
        fmt = {}
        if heading_fallback:
            fmt = {"bold": True, "size": self.HEADING_FALLBACK_PT[tag]}
        if prefix:
            para.add_run(prefix)
        self._inline(n, para, fmt)
        return para

    @staticmethod
    def _margin_left(shorthand):
        parts = (shorthand or "").split()
        return {1: parts[0], 2: parts[1], 3: parts[1], 4: parts[3]}.get(len(parts)) if parts else None

    def _list_item(self, li, kind, level):
        base = "List Bullet" if kind == "ul" else "List Number"
        name = base if level == 0 else f"{base} {min(level + 1, 3)}"
        holder = HtmlNode("p", li.attrs, li.parent)
        nested = []
        for c in li.children:
            if isinstance(c, HtmlNode) and c.tag in ("ul", "ol"):
                nested.append(c)
            elif isinstance(c, HtmlNode) and c.tag in ("p", "div"):
                holder.children.extend(c.children)
            else:
                holder.children.append(c)
        if self._style(name) is not None:
            self._paragraph(holder, holder, style_name=name)
        else:
            para = self._paragraph(holder, holder, prefix="• " if kind == "ul" else "– ")
            para.paragraph_format.left_indent = Inches(0.25 * (level + 1))
        for sub in nested:
            self._block(sub, level + 1, sub.tag)

    def _rule(self):
        para = self.doc.add_paragraph()
        pPr = para._p.get_or_add_pPr()
        bdr = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        for k, v in (("w:val", "single"), ("w:sz", "6"), ("w:space", "1"), ("w:color", "999999")):
            bottom.set(qn(k), v)
        bdr.append(bottom)
        pPr.append(bdr)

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
        cols = max(len(r) for r in rows)
        table = self.doc.add_table(rows=len(rows), cols=cols)
        if self._style("Table Grid") is not None:
            table.style = self._style("Table Grid")
        for i, r in enumerate(rows):
            for j, cell_node in enumerate(r):
                cell = table.cell(i, j)
                first = cell.paragraphs[0]
                blocks = [c for c in cell_node.children if self._is_block(c)]
                if not blocks:
                    self._inline(cell_node, first, {"bold": True} if cell_node.tag == "th" else {})
                    continue
                used_first = False
                for b in blocks:
                    para = first if not used_first else cell.add_paragraph()
                    used_first = True
                    align = b.style.get("text-align")
                    if align in CSS_TO_ALIGN:
                        para.alignment = CSS_TO_ALIGN[align]
                    self._inline(b, para, {"bold": True} if cell_node.tag == "th" else {})
        self.doc.add_paragraph()                         # Word needs a paragraph after a table

    # ---------- inline ----------
    BLOCKISH = {"p", "div", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"}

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
            elif t == "a":
                f["underline"] = True
                f.setdefault("color", "0563C1")
            elif t == "br":
                para.add_run().add_break()
                continue
            elif t == "img":
                self._picture(ch, para)
                continue
            elif t == "font":
                if ch.attrs.get("color"):
                    f["color"] = parse_color(ch.attrs["color"]) or f.get("color")
                if ch.attrs.get("face"):
                    f["font"] = ch.attrs["face"].split(",")[0].strip("'\" ")
                if ch.attrs.get("size") in FONT_TAG_SIZES:
                    f["size"] = FONT_TAG_SIZES[ch.attrs["size"]]
            elif t in ("ul", "ol", "table"):
                continue                                  # not allowed inline
            self._css_fmt(ch.style, f)
            self._inline(ch, para, f)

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
            f["font"] = css["font-family"].split(",")[0].strip("'\" ")
        if css.get("vertical-align") == "super":
            f["sup"] = True
        if css.get("vertical-align") == "sub":
            f["sub"] = True

    @staticmethod
    def _apply(run, f):
        if f.get("bold"):
            run.bold = True
        if f.get("italic"):
            run.italic = True
        if f.get("underline"):
            run.underline = True
        if f.get("strike"):
            run.font.strike = True
        if f.get("sup"):
            run.font.superscript = True
        if f.get("sub"):
            run.font.subscript = True
        if f.get("color"):
            run.font.color.rgb = RGBColor.from_string(f["color"])
        if f.get("size"):
            run.font.size = Pt(round(f["size"] * 2) / 2)
        if f.get("font"):
            run.font.name = f["font"]
            rpr = run._r.get_or_add_rPr()
            fonts = rpr.find(qn("w:rFonts"))
            if fonts is None:
                fonts = OxmlElement("w:rFonts")
                rpr.append(fonts)
            for k in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):     # cs = Sinhala / Tamil
                fonts.set(qn(k), f["font"])
        if f.get("bg"):
            shd = OxmlElement("w:shd")
            shd.set(qn("w:val"), "clear")
            shd.set(qn("w:color"), "auto")
            shd.set(qn("w:fill"), f["bg"])
            run._r.get_or_add_rPr().append(shd)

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
