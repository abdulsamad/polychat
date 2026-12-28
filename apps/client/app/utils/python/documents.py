# Runs in the sandbox after prelude.py, in the same namespace: what Word, PowerPoint and PDF files
# need beyond their libraries. worker.js sets draw_chart, from chart-image.js, and ask_font, which has
# the app download a font. FONT_LABELS, from libraries.ts, names those it can.
import collections
import logging
import struct
import unicodedata
import warnings
import zipfile
import zlib

from pyodide.ffi import can_run_sync, run_sync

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
MB = 1024 * 1024
# python-docx and python-pptx take about nine times the size of a file's XML in memory. Sheets hold
# more of it, but are read a piece at a time.
MAX_XML = 50 * MB
MAX_UNPACKED = 200 * MB


def _check_unpacked(book):
    """A small Office file can unpack to gigabytes. zipfile never reads past the sizes it names."""
    sizes = {part.filename: part.file_size for part in book.filelist}
    if "[Content_Types].xml" not in sizes:
        return
    xml = sum(size for name, size in sizes.items() if name.lower().endswith((".xml", ".rels", ".vml")))
    size = sum(sizes.values())
    if size > MAX_UNPACKED or (xml > MAX_XML and "xl/workbook.xml" not in sizes):
        raise ValueError(
            f"This file unpacks to {size // MB} MB, too much to open here. Tell the user to split it or to "
            "save a smaller copy"
        )


_open_zip = zipfile.ZipFile.__init__


def _open_checked(book, *args, **options):
    _open_zip(book, *args, **options)
    try:
        _check_unpacked(book)
    except ValueError:
        book.close()
        raise


zipfile.ZipFile.__init__ = _open_checked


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


HANGUL = re.compile("[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]")
KANA = re.compile("[\u3041-\u30ff\u31f0-\u31ff\uff66-\uff9f]")
# Chinese characters, which Japanese and Korean use too, and the punctuation of all three.
HAN = re.compile(
    "[\u2e80-\u3040\u3100-\u312f\u3190-\u31ef\u3200-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f"
    "\uff00-\uff65\uffe0-\uffee\U00020000-\U0003ffff]"
)
# The older ones among them are those the symbols font lacks.
EMOJI = re.compile(
    "[\u231a\u231b\u23e9-\u23f3\u23f8-\u23fa\u24c2\u26bd\u26be\u26c4\u26c5\u26c8\u26ce\u26cf\u26d1\u26d3"
    "\u26d4\u26e9\u26ea\u26f0-\u26f5\u26f7-\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757"
    "\u2795-\u2797\u2934\u2935\u27b0\u27bf\u2b1b\u2b1c\u2b50\u2b55\U0001f000-\U0001faff]"
)
# Without color, a skin tone would be a box of its own, and so would the frame of a keycap.
EMOJI_PARTS = re.compile("[\u20e3\U0001f3fb-\U0001f3ff]")
JAPANESE, KOREAN = "NotoSansJP_400Regular.ttf", "NotoSansKR_400Regular.ttf"
CHINESE, TRADITIONAL_CHINESE = "NotoSansSC_400Regular.ttf", "NotoSansTC_400Regular.ttf"
SYMBOLS, EMOJIS = "DejaVuSans.ttf", "NotoEmoji_400Regular.ttf"
UNREAD = "\ufffd"
# The codes of characters that are never seen, such as a zero-width space.
UNSEEN = [*range(0x200B, 0x2010), *range(0x202A, 0x202F), *range(0x2060, 0x2065), *range(0x2066, 0x2070)]
Shaped = collections.namedtuple("Shaped", "codepoint cluster")

_run_blocks = []
_run_text_is_read = False
# What the PDFs of a run lack, by the font it would take.
_unwritten = {}
_failed_fonts = set()
# Those that this browser couldn't wait for, so they were never asked for.
_missed_fonts = set()
_letters_seen = set()
_scripts = set()


async def start_fonts(blocks):
    """
    Called before each run. A PDF gets a font when its text first needs one: Python then waits, in
    the middle of the run, while the app downloads it. Browsers from before 2026 can't make it wait,
    so there, fonts for what the code and the person's files hold are fetched ahead.
    """
    global _run_blocks, _run_text_is_read
    _run_blocks, _run_text_is_read = blocks, False
    _failed_fonts.clear()
    if can_run_sync() or not _pdf_is_ready or not any(re.search("pdf", block, re.I) for block in blocks):
        return
    found = _run_text()
    _see(found)
    for char in sorted(found):
        for name in _more_fonts(char, _han_font(char))[:1]:
            if not os.path.exists(f"{FONTS}/{name}") and name not in _failed_fonts:
                if not await ask_font(name):
                    _failed_fonts.add(name)


def _get_font(name):
    """Whether a font is there, after downloading it if need be."""
    if os.path.exists(f"{FONTS}/{name}"):
        return True
    if name in _failed_fonts:
        return False
    # It can't wait in a function that the browser itself calls, either.
    if not can_run_sync():
        _missed_fonts.add(name)
        return False
    is_here = run_sync(ask_font(name))
    if not is_here:
        _failed_fonts.add(name)
    return is_here


def pdf_note():
    """For the person, when a file came out without some of its characters."""
    if not _unwritten:
        return None
    chars = [char for lost in _unwritten.values() for char in lost]
    shown = " ".join(chars[:10]) + (f" and {len(chars) - 10} more" if len(chars) > 10 else "")
    *names, last = (FONT_LABELS[name].removeprefix("the ").removesuffix(" font") for name in _unwritten)
    fonts = f"the {', '.join(names)} and {last} fonts" if names else f"the {last} font"
    # It is read again later, in the chat or an export, so it says what happened and how to fix that.
    if _unwritten.keys() <= _missed_fonts:
        why = f"this browser couldn't get {fonts} while Python ran. A newer version of it can."
    else:
        why = (
            f"{fonts} couldn't be downloaded. To fix it, make the PDF again once you're online. "
            "If that doesn't help, reload the page first."
        )
    return f"The PDF shows a {UNREAD} mark in place of {shown}, because {why}"


def _run_text():
    """The characters in the strings of the code that runs and in the person's files."""
    found = set()
    for block in _run_blocks:
        tree = _parse(block)
        for node in ast.walk(tree) if tree else []:
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                found.update(node.value)
            elif isinstance(node, ast.Call) and getattr(node.func, "id", None) == "chr" and node.args:
                code = getattr(node.args[0], "value", None)
                if isinstance(code, int) and 0 <= code < 0x110000:
                    found.add(chr(code))
    for name in os.listdir(WORK):
        if name.lower().endswith(".pdf"):
            continue
        # Opened here and not by zipfile: a saved report's watch knows this function by its name.
        try:
            with open(f"{WORK}/{name}", "rb") as file:
                parts = [file.read()]
            if name.lower().endswith((".xlsx", ".docx", ".pptx")):
                with zipfile.ZipFile(io.BytesIO(parts[0])) as book:
                    parts = [book.read(part) for part in book.namelist() if part.endswith(".xml")]
            texts = [part.decode() for part in parts]
        except Exception:
            # Such as a picture, whose bytes would read as letters of any language.
            continue
        for text in texts:
            found.update(text)
            found.update(chr(int(code, 16)) for code in re.findall(r"\\u([0-9a-fA-F]{4})", text))
    return {char for char in found if char > "\x7f" and not "\ud800" <= char <= "\udfff"}


def _encodes(char, codec):
    try:
        char.encode(codec)
    except UnicodeEncodeError:
        return False
    return True


def _see(letters):
    """Notes which languages the text of a reply is in: a Chinese character alone doesn't tell."""
    for char in set(letters) - _letters_seen:
        _letters_seen.add(char)
        if KANA.match(char):
            _scripts.add("kana")
        elif HANGUL.match(char):
            _scripts.add("hangul")
        elif HAN.match(char):
            is_simplified, is_traditional = _encodes(char, "gb2312"), _encodes(char, "big5")
            if is_simplified and not is_traditional and not _encodes(char, "euc_jp"):
                _scripts.add("simplified")
            elif is_traditional and not is_simplified:
                _scripts.add("traditional")


def _han_font(text):
    """The same character is drawn differently in Japan, Korea, Taiwan and mainland China."""
    fits = lambda codec: all(_encodes(char, codec) for char in text if HAN.match(char))
    if KANA.search(text):
        return JAPANESE
    if HANGUL.search(text):
        return KOREAN
    if "simplified" in _scripts:
        return CHINESE
    if "kana" in _scripts and fits("euc_jp"):
        return JAPANESE
    if "hangul" in _scripts and fits("euc_kr"):
        return KOREAN
    return TRADITIONAL_CHINESE if "traditional" in _scripts else CHINESE


def _more_fonts(char, han):
    """The fonts to download for a character Noto Sans lacks, in the order to try them."""
    if HANGUL.match(char):
        return [KOREAN]
    if KANA.match(char):
        return [JAPANESE]
    if HAN.match(char):
        return [han] if han == CHINESE else [han, CHINESE]
    if EMOJI.match(char):
        return [EMOJIS, SYMBOLS]
    is_symbol = "\u2000" <= char <= "\u2bff" and unicodedata.category(char)[0] in "NPS"
    return [SYMBOLS] if is_symbol or char == "\u0e3f" else []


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
    from fpdf.fonts import SubsetMap, TTFFont
    from fpdf.line_break import CurrentLine, Fragment, SpaceHint
    from fpdf.text_region import Paragraph

    # Models know its older names for things, which work. A warning for each would fill the reply.
    warnings.simplefilter("ignore", DeprecationWarning)
    set_font, add_font, normalize_text, draw_text, draw_picture, draw_table = (
        FPDF.set_font, FPDF.add_font, FPDF.normalize_text, FPDF.text, FPDF._raster_image, FPDF.table
    )
    get_fallback_font, split_text, add_character, draw_line = (
        FPDF.get_fallback_font, FPDF._parse_chars, CurrentLine.add_character, FPDF._render_styled_text_line
    )

    output, write_part, measure = FPDF.output, Paragraph.write, TTFFont.shaped_text_width
    shape, pick_glyph = TTFFont.perform_harfbuzz_shaping, SubsetMap.pick_glyph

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

    def family_of(name):
        return f"fallback{re.split('[-_.]', name)[0].lower()}"

    def normalize_text_here(self, text):
        global _run_text_is_read
        font = self.current_font
        if not self.is_ttf_font:
            try:
                return normalize_text(self, text)
            except FPDFException as error:
                raise ValueError(f'{error} Or use set_font("Helvetica"), which has more letters.') from None
        text = EMOJI_PARTS.sub("", text)
        lacking = {char for char in text if ord(char) not in font.cmap and not _is_invisible(char)}
        for name in ("NotoSans-Regular.ttf", "NotoSansDevanagari-Regular.ttf", "NotoSansArabic-Regular.ttf"):
            if lacking:
                letters = letters_in(self, name)
                lacking = {char for char in lacking if ord(char) not in letters}
        if not lacking:
            return finish(self, text)

        if any(HAN.match(char) for char in lacking):
            if not _run_text_is_read:
                _run_text_is_read = True
                _see(_run_text())
            _see(text)
            self._han_font = _han_font(text)
        unknown, lost = set(), set()
        for char in dict.fromkeys(char for char in text if char in lacking):
            for name in _more_fonts(char, getattr(self, "_han_font", CHINESE)):
                if not _get_font(name):
                    self._unwritten = getattr(self, "_unwritten", {})
                    self._unwritten.setdefault(name, {})[char] = True
                    lost.add(char)
                    break
                if ord(char) in letters_in(self, name):
                    break
            else:
                unknown.add(char)
        if unknown:
            shown = " ".join(sorted(unknown)[:10])
            raise ValueError(
                f"PDF: no font here has {shown}. PDFs can have European languages, Hindi, Arabic, Chinese, "
                "Japanese, Korean, symbols and emoji. Leave out other characters everywhere in the file, "
                "or for another script, make a Word file with python-docx instead"
            )
        return finish(self, "".join(UNREAD if char in lost else char for char in text))

    def letters_in(self, name):
        """The codes of a hosted font's characters, which this PDF can use from then on."""
        family = family_of(name)
        if family not in self._fallback_font_ids:
            if family not in self.fonts:
                self.fonts[family] = TTFFont(self, f"{FONTS}/{name}", family, "")
            # Given a family, it adds the bold and italic ones too.
            families = [key.rstrip("BI") for key in self._fallback_font_ids]
            self.set_fallback_fonts([*families, family], exact_match=False)
        return self.fonts[family].cmap

    def finish(self, text):
        if _needs_shaping(text):
            self.set_text_shaping(True)
        elif self.text_shaping:
            # The number of a list item in HTML would keep the last text's direction, as ".2".
            self.text_shaping.update(fragment_direction=None, paragraph_direction=None)
        return text.replace("\t", "    ")

    def output_here(self, *args, **options):
        made = output(self, *args, **options)
        # Only now is there a file that lacks them, maybe runs after the text was added.
        for name, chars in getattr(self, "_unwritten", {}).items():
            _unwritten.setdefault(name, {}).update(chars)
        return made

    def write_part_here(self, text, link=None):
        # HTML and columns skip fpdf2's step for direction: Arabic words came out in the wrong order,
        # and English after them backwards.
        if not self.pdf.font_family:
            return write_part(self, text, link)
        for part in self.pdf._preload_bidirectional_text(self.pdf.normalize_text(text).replace("\r", ""), False):
            part.link = link or part.link
            self._text_fragments.append(part)

    def text_here(self, x, y, text="", txt=None):
        text = text if txt is None else txt
        if self.is_ttf_font and (
            _needs_shaping(text)
            or any(ord(char) not in self.current_font.cmap and not _is_invisible(char) for char in text)
        ):
            raise ValueError(
                "PDF: text() writes only European languages. Use set_xy() and cell() for other scripts and symbols"
            )
        return draw_text(self, x, y, text)

    def get_fallback_font_here(self, char, style=""):
        han = family_of(getattr(self, "_han_font", CHINESE))
        if HAN.match(char) and han in self._fallback_font_ids and ord(char) in self.fonts[han].cmap:
            family = han
        else:
            family = get_fallback_font(self, char, style)
        self._is_bold_fallback = "B" in style
        if not family or family.endswith("B") or "B" not in style:
            return family
        name = {
            "fallbacknotosans": "NotoSans-Bold.ttf",
            "fallbacknotosansdevanagari": "NotoSansDevanagari-Bold.ttf",
            "fallbacknotosansarabic": "NotoSansArabic-Bold.ttf",
        }.get(family)
        if not name or not _get_font(name):
            return family
        if family + "B" not in self.fonts:
            self.fonts[family + "B"] = TTFFont(self, f"{FONTS}/{name}", family + "B", "B")
        if family + "B" not in self._fallback_font_ids:
            self._fallback_font_ids.append(family + "B")
        return family + "B"

    class Thickened(Fragment):
        """Bold text in a font without a bold of its own, whose outlines are drawn as well."""

        def render_pdf_text(self, *args, **options):
            text = super().render_pdf_text(*args, **options)
            ink, line = (color.serialize().upper() for color in (self.text_color, self.draw_color))
            return (
                f"2 Tr {self.font_size_pt * 0.03:.2f} w {ink} {text} "
                f"0 Tr {self.line_width * self.k:.2f} w {line}"
            )

    def split_text_here(self, *args, **options):
        for part in split_text(self, *args, **options):
            family = getattr(part.font, "fontkey", "")
            if (
                family.startswith("fallback")
                and not family.endswith("B")
                and family != family_of(EMOJIS)  # The lines of a small picture would run together.
                and self._is_bold_fallback
            ):
                part = Thickened(part.characters, part.graphics_state, part.k, part.link)
            yield part

    def draw_line_here(self, line, *args, **options):
        is_page_break = draw_line(self, line, *args, **options)
        if line.fragments and line.fragments[0].font.fontkey in self._fallback_font_ids:
            # fpdf2 takes the page's own font as set, but undoes that at the end of such a line, and
            # the next one would come out as other letters.
            self.current_font_is_set_on_page = False
        return is_page_break

    def add_character_here(self, char, width, part, part_index, index, *args, **options):
        # Chinese and Japanese have no spaces, so fpdf2 finds no place to end a line but the last space.
        before = self.fragments[-1].characters[-1:] if self.fragments else []
        if (
            before
            and before[0] not in " \u3000([{\u3008\u300a\u300c\u300e\u3010\u3014\uff08\u201c\u2018"
            and (HAN.match(char) or KANA.match(char) or HAN.match(before[0]) or KANA.match(before[0]))
            and char not in " \u3000\u30fc\u2026" and unicodedata.category(char) not in ("Pe", "Pf", "Po")
        ):
            last = self.fragments[-1]
            # The width only decides between this and a soft hyphen.
            width_here = self.width if self.hyphen_break_hint else 0
            self.space_break_hint = SpaceHint(
                part_index, index - 1, len(self.fragments), len(last.characters), width_here, self.number_of_spaces
            )
        add_character(self, char, width, part, part_index, index, *args, **options)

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
        # They are kept with the font, so both go when its PDF does.
        widths = vars(self.ttfont).setdefault("_widths", {})
        key = text, size, str(shaping)
        if key not in widths:
            widths[key] = measure(self, text, size, shaping)
        return widths[key]

    def shape_here(self, text, *args, **options):
        # One letter can take several glyphs, such as an Arabic letter and its dots. fpdf2 gives its text
        # to the first, often a dot, and then words are copied with gaps and searches miss them. Here the
        # wide ones share it in reading order, and dots and marks leave theirs to the letter before.
        # A glyph gets the text from its cluster up to the next one there is, so none beyond the end.
        glyphs, places = shape(self, text, *args, **options)
        starts = sorted({glyph.cluster for glyph in glyphs})
        ends, following = dict(zip(starts, [*starts[1:], len(text)])), {}
        clusters = [len(text) + at for at in range(len(glyphs))]
        in_order = range(len(glyphs))
        if glyphs and glyphs[0].cluster > glyphs[-1].cluster:
            in_order = reversed(in_order)
        for at in in_order:
            start = glyphs[at].cluster
            letter = following.get(start, start)
            if places[at].x_advance and letter < ends[start]:
                clusters[at], following[start] = letter, letter + 1
        return [Shaped(glyph.codepoint, cluster) for glyph, cluster in zip(glyphs, clusters)], places

    def pick_glyph_here(self, glyph):
        # pdf.js, as in Firefox, takes the code of a glyph without text for a character. It skips these.
        codes = self._char_id_per_glyph
        if glyph and not glyph.unicode and glyph not in codes:
            free = {*UNSEEN} - {*codes.values()}
            if free:
                codes[glyph] = min(free)
        return pick_glyph(self, glyph)

    def draw_table_here(self, *args, **options):
        # Justified, as fpdf2 has it, two words in a cell end up at its two sides.
        return draw_table(self, *args, **{"text_align": "LEFT", **options})

    FPDF.set_font, FPDF.add_font, FPDF.normalize_text, FPDF.text, FPDF._raster_image, FPDF.table = (
        set_font_here, add_font_here, normalize_text_here, text_here, draw_picture_here, draw_table_here
    )
    FPDF.get_fallback_font, FPDF._parse_chars, CurrentLine.add_character, FPDF._render_styled_text_line = (
        get_fallback_font_here, split_text_here, add_character_here, draw_line_here
    )
    FPDF.output, Paragraph.write, TTFFont.shaped_text_width = output_here, write_part_here, measure_here
    TTFFont.perform_harfbuzz_shaping, SubsetMap.pick_glyph = shape_here, pick_glyph_here


def set_up_pypdf():
    """pypdf logs each fault it works around, which for some files would push the answer out of the output."""
    if "pypdf" in sys.modules:
        logging.getLogger("pypdf").setLevel(logging.ERROR)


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
