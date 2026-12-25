# Runs in the sandbox after prelude.py, in the same namespace: what Word, PowerPoint and PDF files
# need beyond their libraries. worker.js sets draw_chart, from chart-image.js.
import struct
import unicodedata
import warnings
import zlib

FONTS = "/fonts"
PICTURE_KINDS = ("bar", "barh", "stacked", "stacked100", "line", "area", "scatter", "histogram", "pie")
INSTEAD = {
    "box": 'kind "bar" with the medians',
    "bubble": 'kind "scatter" without size',
    "combo": 'two pictures, a "bar" and a "line"',
    "heatmap": "a table",
    "sankey": "a table",
    "treemap": 'kind "barh"',
    "waterfall": 'kind "bar" with the changes',
}
# How wide a picture is unless the code says so: what fits on a page.
INCHES = 6


def chart_image(data, kind="bar", x=None, y=None, title=None, **options):
    """The chart show_chart would show, as a PNG for a Word or PDF file."""
    is_bubble = kind == "bubble" or options.get("size") is not None
    name = "bubble" if is_bubble else KIND_ALIASES.get(str(kind), str(kind))
    if name in INSTEAD:
        raise ValueError(
            f"chart_image: a {name} chart can't be put in a file. Use {INSTEAD[name]} instead, "
            f"or show it in the reply with show_chart. The kinds are {', '.join(PICTURE_KINDS)}"
        )
    try:
        chart = _chart(data, kind, x, y, title, **options)
        if not any(isinstance(value, (int, float)) for row in chart["rows"] for value in row[1:]):
            raise ValueError("show_chart: there are no values to draw")
    except ValueError as error:
        raise ValueError(str(error).replace("show_chart:", "chart_image:", 1)) from None
    try:
        drawn = draw_chart(json.dumps(chart))
    except Exception as error:
        raise ValueError(
            f"chart_image: this browser can't draw charts for files ({str(error)[:200]}). Put a table "
            "in the file instead, and show the chart in the reply with show_chart"
        ) from None
    if drawn is None:
        raise ValueError(
            "chart_image: this is too tall for a page. Show fewer bars, such as the 30 largest, or "
            "the 10 largest with several series"
        )
    return io.BytesIO(_png(drawn.width, drawn.height, drawn.data.to_bytes()))


def _png(width, height, pixels):
    solid = bytearray(width * height * 3)
    for at in range(3):
        solid[at::3] = pixels[at::4]
    rows = b"".join(b"\0" + solid[at : at + width * 3] for at in range(0, len(solid), width * 3))
    per_meter = round(width / (INCHES * 0.0254))
    parts = [
        (b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)),
        (b"pHYs", struct.pack(">IIB", per_meter, per_meter, 1)),
        (b"IDAT", zlib.compress(rows, 6)),
        (b"IEND", b""),
    ]
    return b"\x89PNG\r\n\x1a\n" + b"".join(
        struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
        for name, data in parts
    )


_pdf_is_ready = False


def set_up_pdf():
    """
    Lets fpdf2's Helvetica write every letter the hosted fonts have. The built-in one has only those
    of Western Europe, without even a dash or a bullet, and fpdf2 leaves out others with a warning.
    """
    global _pdf_is_ready
    if _pdf_is_ready or "fpdf" not in sys.modules:
        return
    _pdf_is_ready = True
    from fpdf import FPDF, FPDFException
    from fpdf.fonts import TTFFont

    # Models know its older names for things, which work. A warning for each would fill the reply.
    warnings.simplefilter("ignore", DeprecationWarning)
    set_font, add_font, normalize_text, draw_text, draw_picture, draw_table = (
        FPDF.set_font, FPDF.add_font, FPDF.normalize_text, FPDF.text, FPDF._raster_image, FPDF.table
    )
    draw_line = FPDF._render_styled_text_line

    measure, widths = TTFFont.shaped_text_width, {}

    def add_noto(pdf, family, style):
        weight = "Bold" if "B" in style else "Regular"
        path = f"{FONTS}/NotoSans-{weight}.ttf"
        font = pdf.fonts[family + style] = TTFFont(pdf, path, family + style, style)
        if "I" in style:
            _slant_when_saved(font.ttfont)

    def set_font_here(self, family=None, style="", size=0):
        family = (family or self.font_family).lower()
        if family == "arial" and family not in self.fonts:
            family = "helvetica"
        letters = "".join(sorted({*str(getattr(style, "style", style)).upper()} & {*"BI"}))
        if family + letters not in self.fonts and (
            family == "helvetica" or getattr(self.fonts.get(family), "ttffile", None)
        ):
            add_noto(self, family, letters)
        set_font(self, family, style, size)

    def add_font_here(self, family=None, style="", fname=None, *_, uni=None, **options):
        hosted = f"{FONTS}/{os.path.basename(str(fname))}"
        if fname and not os.path.exists(fname) and os.path.exists(hosted):
            fname = hosted
        elif fname and not os.path.exists(fname):
            family = (family or os.path.splitext(os.path.basename(fname))[0]).lower()
            letters = "".join(sorted({*style.upper()} & {*"BI"}))
            if family + letters not in self.fonts:
                add_noto(self, family, letters)
                print(f"[There is no font file {fname}, so {family} is Noto Sans.]")
            return
        add_font(self, family, style, fname, **options)

    def normalize_text_here(self, text):
        font = self.current_font
        if not self.is_ttf_font:
            try:
                return normalize_text(self, text)
            except FPDFException as error:
                raise ValueError(f'{error} Or use set_font("Helvetica"), which has more letters.') from None
        lacking = {char for char in text if ord(char) not in font.cmap and not _is_invisible(char)}
        for name in ("NotoSans", "NotoSansDevanagari", "NotoSansArabic"):
            family = f"fallback{name.lower()}"
            if lacking and family not in self._fallback_font_ids:
                if family not in self.fonts:
                    self.fonts[family] = TTFFont(self, f"{FONTS}/{name}-Regular.ttf", family, "")
                self.set_fallback_fonts([*self._fallback_font_ids, family], exact_match=False)
            if lacking:
                lacking = {char for char in lacking if ord(char) not in self.fonts[family].cmap}
        if lacking:
            shown = " ".join(sorted(lacking)[:10])
            raise ValueError(
                f"PDF: no font here has {shown}. PDFs can have European languages, Hindi and Arabic. Write "
                "other symbols in plain characters everywhere in the file, such as ->, >= and •, and leave "
                "out emoji. For Chinese, Japanese, Korean or another script, make a Word file with "
                "python-docx instead"
            )
        if _needs_shaping(text):
            self.set_text_shaping(True)
        return text.replace("\t", "    ")

    def text_here(self, x, y, text="", txt=None):
        text = text if txt is None else txt
        self.normalize_text(text)
        if self.is_ttf_font and (
            _needs_shaping(text) or any(ord(char) not in self.current_font.cmap for char in text)
        ):
            raise ValueError("PDF: text() can't write Hindi or Arabic. Use set_xy() and cell() instead")
        return draw_text(self, x, y, text)

    def draw_line_here(self, line, *args, **options):
        is_page_break = draw_line(self, line, *args, **options)
        if line.fragments and line.fragments[0].font.fontkey in self._fallback_font_ids:
            # fpdf2 takes the page's own font as set, but undoes that at the end of such a line, and
            # the next one would come out as other letters or none.
            self.current_font_is_set_on_page = False
        return is_page_break

    def draw_picture_here(self, name, img, info, x=None, y=None, w=0, h=0, *args, **options):
        if not w and not h:
            # A picture is a dot to the point then, which puts most of a big one beyond the page.
            w = min(info["w"] / self.k, self.epw)
        w, h = info.size_in_document_units(w, h, scale=self.k)
        if y is None and h > self.eph:
            # The end of one taller than a page would be cut off.
            w, h = w * self.eph / h, self.eph
        return draw_picture(self, name, img, info, x, y, w, h, *args, **options)

    def measure_here(self, text, size, shaping):
        # fpdf2 measures the words of a line again for each letter. Five pages of Hindi took a minute.
        key = self, text, size, str(shaping)
        if key not in widths:
            widths[key] = measure(self, text, size, shaping)
        return widths[key]

    def draw_table_here(self, *args, **options):
        # Justified, as fpdf2 has it, two words in a cell end up at its two sides.
        return draw_table(self, *args, **{"text_align": "LEFT", **options})

    FPDF.set_font, FPDF.add_font, FPDF.normalize_text, FPDF.text, FPDF._raster_image, FPDF.table = (
        set_font_here, add_font_here, normalize_text_here, text_here, draw_picture_here, draw_table_here
    )
    FPDF._render_styled_text_line = draw_line_here
    TTFFont.shaped_text_width = measure_here


_slides_are_ready = False


def set_up_slides():
    """
    Moves the title and text boxes of the layouts along when slides change size, as PowerPoint does.
    python-pptx leaves them where they fit its own 4:3 slides, so on wide ones all sits to the left.
    """
    global _slides_are_ready
    if _slides_are_ready or "pptx" not in sys.modules:
        return
    _slides_are_ready = True
    from pptx.presentation import Presentation

    def resized(size, sides):
        def resize(deck, value):
            before = size.fget(deck)
            size.fset(deck, value)
            if not before:
                return
            for master in deck.slide_masters:
                for part in (master, *master.slide_layouts):
                    for box in part.element.xpath("p:cSld/p:spTree/p:sp[p:nvSpPr/p:nvPr/p:ph]/p:spPr/a:xfrm/*"):
                        for side in sides:
                            if side in box.attrib:
                                box.set(side, str(round(int(box.get(side)) * size.fget(deck) / before)))

        return property(size.fget, resize)

    Presentation.slide_width = resized(Presentation.slide_width, {"x", "cx"})
    Presentation.slide_height = resized(Presentation.slide_height, {"y", "cy"})


def _is_invisible(char):
    return unicodedata.category(char) in ("Cc", "Cf") or "\ufe00" <= char <= "\ufe0f"


def _needs_shaping(text):
    """Whether letters change with those beside them, as in Hindi and Arabic."""
    return any(
        unicodedata.category(char)[0] == "M" or unicodedata.bidirectional(char) in ("R", "AL")
        for char in text
    )


def _slant_when_saved(font):
    """Noto Sans has no italic here, so the few letters a file uses are slanted when it is written."""
    save = font.save

    def slant_and_save(*args, **options):
        glyphs, widths = font["glyf"], font["hmtx"]
        for name in glyphs.keys():
            glyph = glyphs[name]
            glyph.removeHinting()
            if glyph.isComposite():
                for part in glyph.components:
                    part.x += round(part.y * 0.2)
            elif glyph.numberOfContours > 0:
                glyph.coordinates.transform(((1, 0), (0.2, 1)))
                glyph.coordinates.toInt()
        for name in glyphs.keys():
            glyph = glyphs[name]
            if glyph.numberOfContours:
                # A letter whose left edge isn't where the font says is moved there.
                glyph.recalcBounds(glyphs)
                widths[name] = widths[name][0], glyph.xMin
        save(*args, **options)

    font.save = slant_and_save
