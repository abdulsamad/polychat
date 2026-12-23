# Runs inside the sandbox, ahead of the model's code. worker.js calls reset() once a reply and
# run() for each piece of code.
import datetime
import io
import json
import os
import re
import shutil
import sys
import traceback

from pyodide.code import eval_code_async

MAX_OUTPUT = 20_000
MAX_ERROR = 4_000
MAX_POINTS = 1_000
MAX_SERIES = 6
MAX_SCATTER_SERIES = 3
MAX_CHARTS = 6
KINDS = ("bar", "line", "area", "scatter")
NETWORK_MODULES = re.compile(r"/(http/client|urllib/request|socket|ssl)\.py$|/pyodide/http")
WORK = "/work"
OUTPUT = "/output"

_namespace = {}
_charts = []
_runs = 0


class _Output(io.TextIOBase):

    def __init__(self):
        self.parts = []
        self.size = 0
        self.dropped = 0

    def writable(self):
        return True

    def write(self, text):
        kept = text[: max(0, MAX_OUTPUT - self.size)]
        if kept:
            self.parts.append(kept)
            self.size += len(kept)
        self.dropped += len(text) - len(kept)
        return len(text)

    def text(self):
        note = f"\n[{self.dropped:,} more characters not shown]" if self.dropped else ""
        return "".join(self.parts) + note


def _is_missing(value):
    if value is None:
        return True
    try:
        return bool(value != value)
    except (TypeError, ValueError):
        # pandas.NA compares to itself as NA, which has no truth value.
        return type(value).__name__ == "NAType"


def _cell(value):
    if _is_missing(value):
        return None
    if isinstance(value, (datetime.datetime, datetime.date)):
        return value.isoformat().removesuffix("T00:00:00")
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        number = float(value)
        # Beyond this an axis can't be drawn, infinity included.
        if abs(number) > 1e300:
            return None
        return int(number) if number.is_integer() else number
    if isinstance(value, datetime.datetime):
        return value.isoformat().removesuffix("T00:00:00")
    return str(value)[:200]


def _number(value, name):
    if _is_missing(value):
        return None
    try:
        number = _cell(float(value))
    except (TypeError, ValueError):
        raise ValueError(f"show_chart: '{name}' must hold numbers, but has {value!r}") from None
    return number


def _is_numeric(values):
    present = [value for value in values if not _is_missing(value)]
    return bool(present) and all(
        isinstance(_cell(value), (int, float)) for value in present
    )


COORDINATE = re.compile(r"\b(year|quarter|month|week|day|date|hour|time)s?\b", re.IGNORECASE)


def _label_column(columns, names, index, kind):
    if not all(isinstance(at, int) for at in map(_cell, index)):
        return None
    text = next((name for name in names if not _is_numeric(columns[name])), None)
    if text is not None:
        return text
    if len(names) < 2:
        return None
    named = next((name for name in names if COORDINATE.search(name.replace("_", " "))), None)
    return named or (names[0] if kind == "scatter" else None)


def _table(data, kind):
    if hasattr(data, "to_frame") and not hasattr(data, "columns"):
        data = data.to_frame(name=data.name if data.name is not None else "value")
    if hasattr(data, "columns") and hasattr(data, "index"):
        names = [
            " ".join(str(part) for part in name if str(part))
            if isinstance(name, tuple)
            else str(name)
            for name in data.columns
        ]
        columns = {name: list(data.iloc[:, at]) for at, name in enumerate(names)}
        index = [
            " ".join(str(part) for part in label) if isinstance(label, tuple) else label
            for label in data.index
        ]
        label = str(data.index.name) if data.index.name is not None else "index"
        if label not in columns:
            column = _label_column(columns, names, index, kind) if data.index.name is None else None
            return {label: index, **columns}, column or label
        return columns, label
    if isinstance(data, dict):
        if all(isinstance(value, (list, tuple)) or hasattr(value, "tolist") for value in data.values()):
            columns = {str(name): list(values) for name, values in data.items()}
        else:
            columns = {"label": list(data.keys()), "value": list(data.values())}
        return columns, next(iter(columns), None)
    rows = list(data)
    if rows and all(isinstance(row, dict) for row in rows):
        names = list(dict.fromkeys(name for row in rows for name in row))
        return {str(name): [row.get(name) for row in rows] for name in names}, str(names[0])
    return {"index": list(range(len(rows))), "value": rows}, "index"


def show_chart(data, kind="bar", x=None, y=None, title=None):
    if kind not in KINDS:
        raise ValueError(f"show_chart: kind must be one of {', '.join(KINDS)}, not {kind!r}")
    if len(_charts) >= MAX_CHARTS:
        raise ValueError(f"show_chart: at most {MAX_CHARTS} charts can be shown at once")
    columns, label = _table(data, kind)
    x = label if x is None else str(x)
    if y is None:
        y = [name for name in columns if name not in (x, "index") and _is_numeric(columns[name])]
    elif isinstance(y, (list, tuple)):
        y = [str(name) for name in y]
    else:
        y = [str(y)]
    missing = [name for name in [x, *y] if name not in columns]
    if missing:
        raise ValueError(f"show_chart: no column {missing[0]!r}. Columns: {', '.join(columns)}")
    if not y:
        raise ValueError("show_chart: there is no column of numbers to draw")
    most = MAX_SCATTER_SERIES if kind == "scatter" else MAX_SERIES
    if len(y) > most:
        raise ValueError(f"show_chart: at most {most} series fit in a {kind} chart, not {len(y)}")
    count = len(columns[x])
    if not count:
        raise ValueError("show_chart: the data is empty")
    if any(len(columns[name]) != count for name in y):
        raise ValueError("show_chart: every column must have the same length")
    if count > MAX_POINTS:
        raise ValueError(
            f"show_chart: {count:,} points is too many (at most {MAX_POINTS:,}). "
            "Group, resample or sample the data first"
        )
    if kind == "scatter":
        labels = [_number(value, x) for value in columns[x]]
    else:
        labels = [_cell(value) for value in columns[x]]
    series = [[_number(value, name) for value in columns[name]] for name in y]
    _charts.append(
        {
            "kind": kind,
            "title": str(title)[:200] if title else "",
            "x": x[:100],
            "series": [name[:100] for name in y],
            "rows": [list(row) for row in zip(labels, *series)],
        }
    )


def _own_frames(error, seen=None):
    seen = seen or set()
    if error is None or id(error) in seen:
        return
    seen.add(id(error))
    error.stack = traceback.StackSummary.from_list(
        [frame for frame in error.stack if frame.filename.startswith("run-")]
    )
    _own_frames(error.__cause__, seen)
    _own_frames(error.__context__, seen)


def _describe(error):
    if isinstance(error, ModuleNotFoundError):
        # Pyodide's own message suggests installing packages, which can't work here.
        return (
            f"ModuleNotFoundError: No module named {error.name!r}. Only the standard library, "
            "numpy and pandas are available. For charts, use show_chart(data, kind, x, y, title), "
            "which is already defined, with kind \"bar\", \"line\", \"area\" or \"scatter\"."
        )
    summary = traceback.TracebackException.from_exception(error)
    if isinstance(error, OSError) and any(
        re.search(r"\binput\s*\(", frame.line or "") for frame in summary.stack
    ):
        return "input() can't be used here. Put the value in the code instead."
    # By where it was raised: the sandbox has no network, and each module fails in its own words.
    if (isinstance(error, (OSError, RuntimeError)) or type(error).__name__ == "JsException") and any(
        NETWORK_MODULES.search(frame.filename) for frame in summary.stack
    ):
        return (
            "This code can't use the internet. Attach the data as a CSV or JSON file, "
            "or put it in the code instead."
        )
    _own_frames(summary)
    text = "".join(summary.format()).strip()
    return text if len(text) <= MAX_ERROR else "...\n" + text[-MAX_ERROR:]


def _output_files():
    found = {}
    for folder, _, names in os.walk(OUTPUT):
        for name in names:
            path = os.path.join(folder, name)
            if os.path.isfile(path):
                stat = os.stat(path)
                found[path] = (stat.st_mtime_ns, stat.st_size)
    return found


def reset():
    global _runs
    _runs = 0
    _namespace.clear()
    _namespace.update({"__name__": "__main__", "show_chart": show_chart})
    os.chdir("/")
    for folder in (WORK, OUTPUT):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    os.chdir(WORK)


async def run(code):
    global _runs
    _runs += 1
    _charts.clear()
    before = _output_files()
    output = _Output()
    error = None
    streams = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = output
    try:
        value = await eval_code_async(code, globals=_namespace, filename=f"run-{_runs}.py")
        if value is not None:
            print(value if isinstance(value, str) else repr(value))
    except SystemExit:
        pass
    except BaseException as thrown:
        error = _describe(thrown)
    finally:
        sys.stdout, sys.stderr = streams
    files = [
        {"path": path, "name": os.path.relpath(path, OUTPUT).replace("/", "-"), "size": stat[1]}
        for path, stat in _output_files().items()
        if before.get(path) != stat
    ]
    return json.dumps(
        {"output": output.text(), "error": error, "charts": list(_charts), "files": files}
    )
