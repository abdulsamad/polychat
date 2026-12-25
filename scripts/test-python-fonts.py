"""Checks which font a PDF gets for a character, against the fonts themselves, without a browser:
    node scripts/fetch-python.mjs && python3 -I scripts/test-python-fonts.py
"""

import json
import os
import pathlib
import sys
import tempfile
import types
import unicodedata
import zipfile

for name in ("pyodide", "pyodide.code", "pyodide.ffi"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["pyodide.code"].eval_code_async = None
sys.modules["pyodide.ffi"].can_run_sync = lambda: can_wait
sys.modules["pyodide.ffi"].run_sync = None
can_wait = True

root = pathlib.Path(__file__).resolve().parent.parent / "apps/client"
source = root / "app/utils/python"
manifest = json.loads((source / "files.json").read_text())
files = root / "public/python" / manifest["version"]
labels = {"NotoSansSC_400Regular.ttf": "the Chinese font", "DejaVuSans.ttf": "the symbols font"}
app = {"__name__": "app", "FONT_LABELS": labels}
code = "\n".join((source / name).read_text() for name in ("prelude.py", "documents.py"))
exec(compile(code, "app", "exec"), app)

sys.path.insert(0, str(next(files.glob("fonttools-*.whl"))))
from fontTools.ttLib import TTFont

letters = {path.name: set(TTFont(path, lazy=True).getBestCmap()) for path in files.glob("*.ttf")}
brought = {name for name in letters if name in manifest["libraries"]["fpdf2"]}
base = set().union(*(letters[name] for name in brought))

# Every character that a font is downloaded for should be in the first one tried, or be rare.
wasted = {}
for point in range(0x80, 0x323B0):
    char = chr(point)
    if point in base or unicodedata.category(char) in ("Cn", "Co", "Cs", "Cc", "Cf", "Zs"):
        continue
    names = app["_more_fonts"](char, "NotoSansSC_400Regular.ttf")
    if names and point not in letters[names[0]]:
        wasted.setdefault(names[0], []).append(char)
found = {name: len(chars) for name, chars in wasted.items()}
common = set("←↑→↓↔⇐⇒⇔↗↘➜➔✓✔✗✘✕☐☑☒■□▪●○◆◇▲▼◀▶★☆≥≤≠≈∞√∑∏∫∂∆∈∅∩∪∀∃⊂⊆∴⚠☎✉♠♥♦♣①②③⑩♪☀☁☂⌘♻⚙✂─│┌┐└┘├┤┼═█░")
common |= set("📊📈📉🎉🚀✅❌⭐✨⏰⌛⚡❓❗💡🔥👍📌🟢🔴⬛❤") | set("、。「」・ーあアー한글你好。，（）")
for char in common:
    if ord(char) not in base:
        first = app["_more_fonts"](char, "NotoSansSC_400Regular.ttf")[0]
        assert ord(char) in letters[first], (char, first)
assert not app["_more_fonts"]("ก", "") and not app["_more_fonts"]("א", "") and not app["_more_fonts"]("৫", "")

# The same characters are drawn as in the language around them.
JAPANESE, KOREAN, SIMPLIFIED, TRADITIONAL = (
    app[name] for name in ("JAPANESE", "KOREAN", "CHINESE", "TRADITIONAL_CHINESE")
)
for around, text, font in [
    ("", "東京", TRADITIONAL),
    ("", "中文", SIMPLIFIED),
    ("売上です", "東京", JAPANESE),
    ("売上です", "中文", JAPANESE),
    ("这个 です", "中文", SIMPLIFIED),
    ("这个 です", "売上です", JAPANESE),
    ("这个 這個", "中文", SIMPLIFIED),
    ("這個", "中文", TRADITIONAL),
    ("서울", "漢字", KOREAN),
    ("서울", "谢谢", SIMPLIFIED),
]:
    app["_letters_seen"].clear()
    app["_scripts"].clear()
    app["_see"](around + text)
    chosen = app["_han_font"](text)
    assert chosen == font, (around, text, chosen)
    assert all(ord(char) in letters[chosen] for char in text if not char.isspace())

# What older browsers go by.
with tempfile.TemporaryDirectory() as folder:
    app["WORK"] = folder
    pathlib.Path(folder, "a.json").write_text(json.dumps({"name": "さくら"}))
    pathlib.Path(folder, "b.csv").write_text("n\n한국\n", "utf-8")
    pathlib.Path(folder, "c.xlsx").write_text("not a workbook ☃", "utf-8")
    os.mkdir(os.path.join(folder, "folder"))
    with zipfile.ZipFile(os.path.join(folder, "d.xlsx"), "w") as book:
        book.writestr("xl/sharedStrings.xml", "<si><t>报告</t></si>")
        book.writestr("xl/media/a.png", "★")
    # A picture isn't text, though its bytes can read as some, and a damaged workbook is no reason to stop.
    pathlib.Path(folder, "e.png").write_bytes(b"\x89PNG" + "한글ひら".encode())
    with zipfile.ZipFile(os.path.join(folder, "f.xlsx"), "w", zipfile.ZIP_DEFLATED) as book:
        book.writestr("a.xml", "さくら" * 50)
    damaged = bytearray(pathlib.Path(folder, "f.xlsx").read_bytes())
    damaged[35:45] = b"\xff" * 10
    pathlib.Path(folder, "f.xlsx").write_bytes(damaged)
    app["_run_blocks"] = ["# ♥\nprint('\\u2713', chr(8594), '\\N{WHITE STAR}', 10003)", "not Python ♦"]
    assert app["_run_text"]() == set("✓→☆さくら한국报告")

assert app["pdf_note"]() is None
app["_unwritten"]["NotoSansSC_400Regular.ttf"] = dict.fromkeys(chr(0x4E00 + at) for at in range(12))
assert "一 丁 丂 七 丄 丅 丆 万 丈 三 and 2 more, because the Chinese font couldn't be downloaded" in app["pdf_note"]()
app["_unwritten"]["DejaVuSans.ttf"] = {"✓": True}
assert "and 3 more, because the Chinese and symbols fonts couldn't be downloaded" in app["pdf_note"]()
app["FONTS"], can_wait = "/nowhere", False
assert not app["_get_font"]("NotoSansSC_400Regular.ttf") and not app["_get_font"]("DejaVuSans.ttf")
assert "this browser couldn't get the Chinese and symbols fonts" in app["pdf_note"]()

print("Fonts are right. Rare characters not in the first font tried:", found)
