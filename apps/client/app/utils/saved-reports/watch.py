# Notes what a saved report's code did with its files: which it opened, which columns it used, and
# the cells and rows that went missing on the way without an error. Runs before the code, in the
# same Python (see watch.ts). It only looks: each note is taken after the work is done, and one that
# can't be taken is left out.
import functools
import json
import os
import sys
import types

import numpy as np

pd = sys.modules["pandas"]

WORK = "/work/"
MAX_NAMES = 300
MAX_NOTES = 100
# What is printed of a run is cut at 20,000 characters.
MAX_CHARS = 18_000

opened, made, used, picked = set(), set(), set(), set()
notes, sources = {}, {}
state = types.SimpleNamespace(source=None, picks=False, depth=0)


def watch(owner, name, look):
    original = getattr(owner, name)

    @functools.wraps(original)
    def watched(*args, **kwargs):
        state.depth += 1
        try:
            result = original(*args, **kwargs)
        finally:
            state.depth -= 1
        try:
            look(result, *args, **kwargs)
        except Exception:
            pass
        return result

    setattr(owner, name, watched)


def add_names(found, names):
    for name in names:
        if isinstance(name, str) and len(found) < MAX_NAMES:
            found.add(name[:300])


def note(kind, names, rows, lost, more=0):
    key = (kind, *(str(name)[:300] for name in names[:5] if isinstance(name, str)))
    if key not in notes and len(notes) >= MAX_NOTES:
        return
    before = notes.get(key, ([0, 0], [0, 0], 0))
    notes[key] = (
        [a + int(b) for a, b in zip(before[0], rows)],
        [a + int(b) for a, b in zip(before[1], lost)],
        before[2] + int(more),
    )


def on_event(event, args):
    if event != "open":
        return
    try:
        # The app reads the files too, to choose a PDF's fonts (documents.py).
        if sys._getframe(1).f_code.co_name == "_run_text":
            return
        path, mode = args[0], args[1]
        path = os.path.abspath(path) if isinstance(path, str) else ""
        if not path.startswith(WORK):
            return
        name = path[len(WORK) :]
        # The libraries are in folders there.
        if "/" in name:
            return
        if set(mode or "r") & set("wax"):
            made.add(name)
        elif name not in made:
            add_names(opened, [name])
            state.source = (name, "")
    except Exception:
        pass


def on_read(result, reader, *_, **__):
    if not hasattr(reader, "_source"):
        reader._source, reader._rows = state.source, 0
    reader._rows += len(result)
    if reader._source:
        found = sources.setdefault(reader._source, {})
        found["rows"] = max(found.get("rows", 0), reader._rows)


def on_cells(kind):
    def look(result, cells, *_, **__):
        if isinstance(cells, pd.Series) and isinstance(result, pd.Series):
            filled = cells.notna().to_numpy()
            lost = (result.isna().to_numpy() & filled).sum()
            note(kind, [cells.name], [filled.sum(), 0], [lost, 0])

    return look


def on_map(result, cells, found=None, *_, **__):
    # Dates that repeat are read with a map of pandas' own.
    if not state.depth and found is not None and not callable(found):
        on_cells("map")(result, cells)


def on_merge(result, join):
    sizes = len(join.left), len(join.right)
    sides = [np.arange(size) if at is None else at for at, size in zip(result[1:], sizes)]
    both = (sides[0] >= 0) & (sides[1] >= 0)
    matched = [np.count_nonzero(np.bincount(side[both], minlength=1)) for side in sides]
    lost = [size - found for size, found in zip(sizes, matched)]
    # A row counted for several on both sides comes back more often than either side has it.
    more = both.sum() - max(matched)
    names = [name for name in join.join_names if isinstance(name, str)]
    add_names(used, names)
    note(f"merge-{join.how}", names, sizes, lost, more)


def on_reduce(_, data, *__, **___):
    # d.isna().sum() only asks what is blank, of every column there is.
    if not (data.dtypes == bool).all():
        add_names(used, data.columns)


def on_drop(result, data, *, axis=0, subset=None, **_):
    if result is None or axis not in (0, "index"):
        return
    names = [subset] if isinstance(subset, str) else list(subset if subset is not None else [])
    # A row without anything in it is no loss.
    filled = data.notna().any(axis=1).sum()
    note("dropna", names, [filled, 0], [max(0, filled - len(result)), 0])


def on_get(_, __, key):
    add_names(used, [key] if isinstance(key, str) else key if isinstance(key, list) else [])


def on_pick(columns):
    state.picks = True
    add_names(picked, columns)
    add_names(used, columns)


def on_group(result, groups, *, numeric_only=False, **_):
    if numeric_only:
        on_pick(result.items)
    else:
        add_names(used, groups._obj_with_exclusions.columns)


def read():
    report = {
        "opened": sorted(opened),
        "used": sorted(used),
        "picked": sorted(picked) if state.picks else None,
        "notes": [
            {"kind": kind, "names": names, "rows": rows, "lost": lost, "more": more}
            for (kind, *names), (rows, lost, more) in notes.items()
        ],
        "sources": [
            {"file": file, "sheet": sheet, **found} for (file, sheet), found in sources.items()
        ],
    }
    text = json.dumps(report)
    if len(text) > MAX_CHARS:
        text = json.dumps({**report, "used": [], "picked": None, "notes": []})
    return text


sys.addaudithook(on_event)

from pandas.core.groupby.generic import DataFrameGroupBy
from pandas.core.reshape.merge import _MergeOperation
from pandas.io.parsers.readers import TextFileReader

watch(TextFileReader, "read", on_read)
watch(pd, "to_numeric", on_cells("number"))
watch(pd, "to_datetime", on_cells("date"))
watch(pd.Series, "map", on_map)
watch(_MergeOperation, "_get_join_info", on_merge)
watch(pd.DataFrame, "__getitem__", on_get)
watch(DataFrameGroupBy, "__getitem__", on_get)
watch(DataFrameGroupBy, "_get_data_to_aggregate", on_group)
watch(pd.DataFrame, "_reduce", on_reduce)
watch(pd.DataFrame, "dropna", on_drop)
watch(pd.DataFrame, "_get_numeric_data", lambda result, *_: on_pick(result.columns))
watch(pd.DataFrame, "select_dtypes", lambda result, *_, **__: on_pick(result.columns))
sys.modules["_report_watch"] = types.SimpleNamespace(read=read)
