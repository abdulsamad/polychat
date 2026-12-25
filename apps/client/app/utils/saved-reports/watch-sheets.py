# The part of watch.py for workbooks, run in the same names. Apart from it, since the library this
# imports is only downloaded for code that opens one.
from openpyxl.reader.excel import ExcelReader
from openpyxl.workbook import Workbook
from openpyxl.worksheet._read_only import ReadOnlyWorksheet
from openpyxl.worksheet.worksheet import Worksheet
from pandas.io.excel._openpyxl import OpenpyxlReader


def on_load(_, reader):
    reader.wb._source = os.path.basename(reader.archive.filename)


def see(sheet):
    file = getattr(sheet.parent, "_source", None)
    if not file:
        return {}
    state.source = (file, sheet.title)
    return sources.setdefault(state.source, {})


def on_rows(_, sheet, min_row=None, max_row=None, *__, **___):
    found = see(sheet)
    # The last row asked for, or 0 for all of them.
    is_all = max_row is None or found.get("last") == 0
    found["last"] = 0 if is_all else max(max_row, found.get("last", 0))


watch(ExcelReader, "read", on_load)
watch(Workbook, "__getitem__", lambda sheet, *_: see(sheet))
watch(Worksheet, "iter_rows", on_rows)
watch(ReadOnlyWorksheet, "iter_rows", on_rows)
watch(OpenpyxlReader, "get_sheet_by_index", lambda sheet, *_: see(sheet))

active = Workbook.active


def get_active(book):
    sheet = active.fget(book)
    try:
        see(sheet)
    except Exception:
        pass
    return sheet


Workbook.active = property(get_active, active.fset)
