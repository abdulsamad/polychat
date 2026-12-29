# Runs inside the sandbox, ahead of the model's code. worker.js calls reset() once a reply and
# run() for each piece of code. It also sets AVAILABLE and LIBRARY_MODULES, from libraries.ts.
import ast
import bisect
import builtins
import datetime
import functools
import importlib.util
import inspect
import io
import itertools
import json
import math
import os
import re
import shutil
import site
import symtable
import sys
import traceback
import warnings
from decimal import Decimal

from pyodide.code import eval_code_async

MAX_OUTPUT = 20_000
MAX_ERROR = 4_000
MAX_POINTS = 1_000
MAX_SERIES = 6
MAX_SCATTER_SERIES = 3
MAX_CHARTS = 6
MAX_FAILURES = 20
MAX_LYING_BARS = 50
MAX_BINS = 60
MAX_HISTOGRAM_SERIES = 3
MAX_BOXES = 30
MAX_OUTLIERS = 300
MAX_HEATMAP_ROWS = 40
MAX_HEATMAP_COLUMNS = 30
MAX_TARGETS = 3
MAX_COMBO_ROWS = 60
MAX_COMBO_SERIES = 3
MAX_STEPS = 40
MAX_SIZED_DOTS = 200
MAX_TILES = 100
MAX_TILE_GROUPS = 12
MAX_SLICES = 30
MAX_FLOWS = 40
MAX_FLOW_NAMES = 30
MAX_FLOW_COLUMNS = 5
# Leaves room for the edges around the values, which must fit in a chart too.
MAX_MEASURED = 1e290
MAX_NUMBER = 1e300
KINDS = (
    "bar", "barh", "stacked", "stacked100", "line", "area", "scatter", "histogram", "box", "heatmap",
    "combo", "waterfall", "treemap", "sankey", "pie",
)
KIND_ALIASES = {
    "hist": "histogram", "boxplot": "box", "hbar": "barh", "bubble": "scatter", "donut": "pie",
    "doughnut": "pie",
}
OPTION_KINDS = {
    "bins": "histogram", "line": "combo", "line_unit": "combo", "totals": "waterfall",
    "size": "scatter", "group": "treemap", "to": "sankey",
}
NAMES_DOTS = "With size=, the first column of text names the dots. "
NETWORK_MODULES = re.compile(r"/(http/client|urllib/request|socket|ssl)\.py$|/pyodide/http")
WORK = "/work"
OUTPUT = "/output"

_KNOWN = {*dir(builtins), "show_chart", "chart_image", "__name__"}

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
        # Some fits repeat a warning at every step, which would bury the result.
        if self.parts[-1:] == [text] and re.match(r"\S+:\d+: \w*Warning: ", text):
            return len(text)
        kept = text[: max(0, MAX_OUTPUT - self.size)]
        if kept:
            self.parts.append(kept)
            self.size += len(kept)
        self.dropped += len(text) - len(kept)
        return len(text)

    def note(self, text):
        self.parts.append(f"\n{text}" if self.parts and not self.parts[-1].endswith("\n") else text)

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
        if abs(number) > MAX_NUMBER:
            return None
        return int(number) if number.is_integer() else number
    if isinstance(value, datetime.datetime):
        return value.isoformat().removesuffix("T00:00:00")
    return str(value)[:200]


def _label(value):
    """As text where a number would lose digits, such as a long ID, or its place on an axis."""
    number = value.item() if hasattr(value, "item") else value
    if type(number) is int and abs(number) > 2**53 or type(number) is float and abs(number) > MAX_NUMBER:
        return str(number)[:200]
    return _cell(value)


def _number(value, name):
    if _is_missing(value):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"show_chart: '{name}' must hold numbers, but has {value!r}") from None
    return number if abs(number) > MAX_NUMBER else _cell(number)


def _refuse_beyond(numbers, most):
    beyond = [number for number in numbers if number is not None and abs(number) > most]
    if beyond:
        what = "infinite" if any(map(math.isinf, beyond)) else "too large to draw"
        values = "1 value is" if len(beyond) == 1 else f"{len(beyond):,} values are"
        raise ValueError(f"show_chart: {values} {what}. Replace or drop them first")


def _by_name(pairs, what, fix):
    found = {}
    for name, value in pairs:
        if name in found:
            raise ValueError(f"show_chart: two {what} {name[:60]!r}. {fix}")
        found[name] = value
    return found


def _columns(pairs):
    return _by_name(pairs, "columns are named", "Rename or drop one")


def _is_numeric(values):
    kind = getattr(getattr(values, "dtype", None), "kind", "O")
    if kind in "iuf":
        return bool(values.notna().any())
    if kind in "bmM":
        return False
    is_found = False
    for value in values:
        if _is_missing(value):
            continue
        # No cell here is a number beyond what fits.
        if not isinstance(_cell(value), (int, float, type(None))):
            return False
        is_found = True
    return is_found


PLOTTING_MODULES = {"matplotlib", "seaborn", "plotly", "altair", "bokeh"}
SUMMARIES = ("histogram", "box")
PARTS = ("treemap", "sankey", "pie")
# These show their columns' names, so data without any gets plain ones.
NEEDS_NAMES = ("waterfall", *PARTS)
BALANCE = re.compile(
    r"^(?!.*\b(changes?|diff|difference|delta)\b).*\b(balance|closing|cumulative|running total)\b", re.IGNORECASE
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
    """The data's columns by name, and the one that holds the labels."""
    if hasattr(data, "to_frame") and not hasattr(data, "columns"):
        unnamed = "Amount" if kind in NEEDS_NAMES else "value"
        data = data.to_frame(name=data.name if data.name is not None else unnamed)
    if hasattr(data, "columns") and hasattr(data, "index"):
        names = [
            " ".join(str(part) for part in name if str(part))
            if isinstance(name, tuple)
            else str(name)
            for name in data.columns
        ]
        if kind not in SUMMARIES and len(data) > MAX_POINTS:
            raise _too_many_points(len(data))
        # A summary can be made of millions of values, so those stay in pandas.
        keep = (lambda column: column) if kind in SUMMARIES else list
        columns = _columns((name, keep(data.iloc[:, at])) for at, name in enumerate(names))
        if kind in SUMMARIES:
            label = data.index.name
            index = {} if label is None else {str(label): data.index.to_series()}
            return {**index, **columns}, None if label is None else str(label)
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
            columns = _columns((str(name), list(values)) for name, values in data.items())
        else:
            names = ("Name", "Amount") if kind in NEEDS_NAMES else ("label", "value")
            columns = dict(zip(names, (list(data.keys()), list(data.values()))))
        return columns, None if kind in SUMMARIES else next(iter(columns), None)
    rows = list(data)
    if rows and all(isinstance(row, dict) for row in rows):
        names = list(dict.fromkeys(name for row in rows for name in row))
        columns = _columns((str(name), [row.get(name) for row in rows]) for name in names)
        return columns, None if kind in SUMMARIES else str(names[0])
    return {"index": list(range(len(rows))), "value": rows}, "index"


def _too_many_points(count):
    return ValueError(
        f"show_chart: {count:,} points is too many (at most {MAX_POINTS:,}). "
        "Group, resample or sample the data first"
    )


def _sorted_numbers(column, name):
    kind = getattr(getattr(column, "dtype", None), "kind", "O")
    numpy = sys.modules.get("numpy")
    if numpy and kind not in "mM":
        try:
            if hasattr(column, "to_numpy"):
                column = column.to_numpy(dtype=float, na_value=math.nan)
            numbers = numpy.asarray(column, dtype=float)
            return numpy.sort(numbers[~numpy.isnan(numbers)]).tolist()
        except (TypeError, ValueError):
            pass
    numbers = (_number(value, name) for value in column)
    return sorted(number for number in numbers if number is not None)


def _groups(name, labels, values):
    """The values under each label, in the data's order unless the labels have one of their own."""
    if hasattr(labels, "reset_index") and hasattr(values, "reset_index"):
        is_category = str(labels.dtype) == "category"
        grouped = values.reset_index(drop=True).groupby(
            labels.reset_index(drop=True), sort=is_category, observed=True
        )
        found = dict(iter(grouped))
    else:
        is_category = False
        found = {}
        for label, value in zip(labels, values):
            if not _is_missing(label):
                found.setdefault(label, []).append(value)
    if not is_category and all(
        isinstance(label, datetime.date) or isinstance(_cell(label), (int, float)) for label in found
    ):
        try:
            found = dict(sorted(found.items()))
        except TypeError:
            raise ValueError(
                f"show_chart: {name!r} mixes values that have no order, such as dates and numbers. "
                "Give them one type first, such as with .astype(str)"
            ) from None
    return _by_name(
        ((str(_label(label)), group) for label, group in found.items()),
        f"different groups in {name!r} read",
        "Rename one, or make them the same first, such as with .astype(str)",
    )


def _summary_columns(columns, label, kind, x, y):
    """What a histogram or box plot measures: a title for it, and its values by series or group."""
    numeric = [name for name in columns if name != "index" and _is_numeric(columns[name])]
    of_x = x is not None and y is None and kind == "histogram"
    if of_x and x not in numeric:
        raise ValueError(
            f"show_chart: a histogram counts numbers, but {x!r} holds none. "
            'Count text or dates first, such as with value_counts(), and use kind "bar"'
        )
    if kind == "box" and x is not None and y is None:
        others = [name for name in numeric if name != x]
        if len(others) > 1:
            raise ValueError(
                f"show_chart: say which column to measure with y. Columns of numbers: {', '.join(others)}"
            )
        of_x = not others
        y = others or None
    if of_x:
        x, y = None, [x]
    elif kind == "histogram" and x in numeric and y is not None and len(y) == 1:
        # Counted along x, and grouped by y. The other way round works when only y holds numbers.
        x, y = y[0], [x]
    if y is None:
        y = [name for name in numeric if name != label or len(numeric) == 1]
        if kind == "histogram" and len(y) > 1:
            raise ValueError(
                "show_chart: say which column to count with x. "
                f"Columns of numbers: {', '.join(y)}"
            )
    if not y:
        raise ValueError("show_chart: there is no column of numbers to draw")
    if x is None:
        return (y[0] if len(y) == 1 else ""), "", {name: columns[name] for name in y}
    if len(y) > 1:
        raise ValueError(f"show_chart: with x, a {kind} takes one y column, not {len(y)}")
    if len(columns[x]) != len(columns[y[0]]):
        raise ValueError("show_chart: every column must have the same length")
    return y[0], x, _groups(x, columns[x], columns[y[0]])


def _quantile(numbers, share):
    at = (len(numbers) - 1) * share
    below = numbers[math.floor(at)]
    return below + (numbers[math.ceil(at)] - below) * (at % 1)


def _bin_edges(numbers, bins):
    """Edges at round numbers, the last one above every value, so each bin is from A to below B."""
    low, high = numbers[0], numbers[-1]
    span = high - low
    whole = all(number.is_integer() for number in numbers)
    if span <= max(abs(low), abs(high)) * 1e-12 or span < 1e-300:
        # One value alone gets empty bins beside it, so it reads as a bar.
        whole = whole and abs(low) < 1e12
        pad = 2 if whole else abs(low) / 5 or 1
        low, high, span, bins = low - pad, high + pad, pad * 2, 4
    if bins is None:
        spread = _quantile(numbers, 0.75) - _quantile(numbers, 0.25)
        by_spread = span / (2 * spread) * len(numbers) ** (1 / 3) if spread else 0
        bins = min(40, max(math.log2(len(numbers)) + 1, by_spread))
        if whole and span <= 20:
            bins = span
    power = 10 ** math.floor(math.log10(span / bins))
    width = next(step * power for step in (1, 2, 5, 10) if step * power * bins >= span * (1 - 1e-9))
    if whole and width <= 1:
        return [low - 0.5 + at for at in range(int(span) + 2)]
    digits = max(0, 1 - math.floor(math.log10(width)))
    at = math.floor(low / width)
    if round(at * width, digits) > low:
        at -= 1
    edges = [round(at * width, digits)]
    while edges[-1] <= high:
        at += 1
        edges.append(round(at * width, digits))
    return edges


def _histogram(measured, groups, bins):
    bins = _cell(bins)
    if bins is not None and not (isinstance(bins, int) and 1 <= bins <= MAX_BINS):
        raise ValueError(
            f"show_chart: bins must be a whole number from 1 to {MAX_BINS}. "
            'For edges of your own, use pd.cut and kind "bar"'
        )
    if len(groups) > MAX_HISTOGRAM_SERIES:
        raise ValueError(
            f"show_chart: at most {MAX_HISTOGRAM_SERIES} groups fit in a histogram, not {len(groups)}. "
            'Use kind "box" to compare more. For counts made already, use kind "bar"'
        )
    edges = _bin_edges(sorted(number for group in groups.values() for number in group), bins)
    at = [[bisect.bisect_left(group, edge) for edge in edges] for group in groups.values()]
    return {
        "x": measured or "value",
        "series": list(groups) if len(groups) > 1 else ["Count"],
        "rows": [
            [_cell(low), _cell(high), *(places[bin + 1] - places[bin] for places in at)]
            for bin, (low, high) in enumerate(zip(edges, edges[1:]))
        ],
    }


def _box(measured, grouped_by, groups):
    if len(groups) > MAX_BOXES:
        raise ValueError(
            f"show_chart: at most {MAX_BOXES} boxes fit, not {len(groups)}. "
            "Keep the largest groups, or put the rest together"
        )
    rows, outliers = [], []
    for name, numbers in groups.items():
        low, middle, high = (_quantile(numbers, share) for share in (0.25, 0.5, 0.75))
        reach = 1.5 * (high - low)
        start = bisect.bisect_left(numbers, low - reach)
        end = bisect.bisect_right(numbers, high + reach)
        whiskers = min(low, numbers[start]), max(high, numbers[end - 1])
        rows.append(
            [name, len(numbers)]
            + [_cell(value) for value in (numbers[0], whiskers[0], low, middle, high, whiskers[1], numbers[-1])]
        )
        beyond = sorted({*numbers[:start], *numbers[end:]})
        room = MAX_OUTLIERS // len(groups)
        if len(beyond) > room:
            beyond = [beyond[round(at * (len(beyond) - 1) / (room - 1))] for at in range(room)]
        outliers += [[len(rows) - 1, _cell(value)] for value in beyond]
    return {
        "x": grouped_by,
        "series": [measured or "value"],
        "rows": rows,
        **({"outliers": outliers} if outliers else {}),
    }


def _targets(target, kind):
    if target is None:
        return []
    if kind == "sankey":
        raise ValueError("show_chart: in a sankey, name the column each flow goes to with to=, not target=")
    if kind == "heatmap" or kind in PARTS:
        raise ValueError(f"show_chart: a {kind} has no axis of values, so it takes no target")
    named = target if isinstance(target, dict) else {"Target": target}
    if len(named) > MAX_TARGETS:
        raise ValueError(f"show_chart: at most {MAX_TARGETS} target lines fit, not {len(named)}")
    lines = []
    for name, value in named.items():
        value = None if isinstance(value, (list, tuple, dict)) else _number(value, "target")
        if value is None or abs(value) > MAX_NUMBER:
            raise ValueError('show_chart: target must be a number or a dict such as {"Goal": 100}')
        if kind == "stacked100" and (0 < value <= 1 or not 0 <= value <= 100):
            raise ValueError(
                "show_chart: in a stacked100 chart, target is a percentage from 0 to 100, "
                "such as 65 for 65%"
            )
        lines.append({"label": str(name)[:60], "value": value})
    return lines


def _heatmap_name(name):
    return re.sub(r"^(\d{4}-\d\d-\d\d) 00:00:00$", r"\1", name)[:100]


def show_chart(data, kind="bar", x=None, y=None, title=None, **options):
    if len(_charts) >= MAX_CHARTS:
        raise ValueError(f"show_chart: at most {MAX_CHARTS} charts can be shown at once")
    _charts.append(_chart(data, kind, x, y, title, **options))


def _chart(
    data, kind="bar", x=None, y=None, title=None, *, x_title=None, y_title=None, unit=None,
    target=None, low=None, high=None, bins=None, line=None, line_unit=None, totals=None, size=None,
    group=None, to=None, **unknown,
):
    if unknown:
        names_dots = NAMES_DOTS if kind in ("bubble", "scatter") else ""
        raise ValueError(
            f"show_chart: there is no option {next(iter(unknown))!r}. {names_dots}The options are "
            f"x, y, title, x_title, y_title, unit, target, low, high, {', '.join(OPTION_KINDS)}"
        )
    if kind == "bubble" and size is None:
        raise ValueError("show_chart: a bubble chart needs size=, the column that its dots show as area")
    kind = KIND_ALIASES.get(kind, kind) if isinstance(kind, str) else kind
    if kind not in KINDS:
        raise ValueError(f"show_chart: kind must be one of {', '.join(KINDS)}, not {kind!r}")
    own = {"line": line, "line_unit": line_unit, "totals": totals, "size": size, "group": group, "to": to}
    for name, value in {"bins": bins, **own}.items():
        if value is not None and kind != OPTION_KINDS[name]:
            names_dots = f". {NAMES_DOTS}".rstrip() if name == "group" and kind == "scatter" else ""
            raise ValueError(f'show_chart: {name} is only for kind "{OPTION_KINDS[name]}"{names_dots}')
    if (low is None) != (high is None) or (low is not None and kind != "line"):
        raise ValueError(
            'show_chart: low and high go together, as the columns of a range around a line, with kind "line"'
        )
    targets = _targets(target, kind)
    columns, label = _table(data, kind)
    across = getattr(getattr(data, "columns", None), "name", None)
    band = [str(low), str(high)] if low is not None else []
    y = _listed(y)
    own["line"] = _listed(line) or []
    if x is not None:
        x = str(x)
    for name in ("size", "group", "to"):
        own[name] = None if own[name] is None else str(own[name])
    named = [x, *(y or []), *band, *own["line"], own["size"], own["group"], own["to"]]
    missing = [name for name in named if name is not None and name not in columns]
    if missing:
        raise ValueError(f"show_chart: no column {missing[0]!r}. Columns: {', '.join(columns)}")
    if kind in SUMMARIES:
        measured, grouped_by, groups = _summary_columns(columns, label, kind, x, y)
        groups = {name: _sorted_numbers(group, measured or name) for name, group in groups.items()}
        groups = {name: numbers for name, numbers in groups.items() if numbers}
        # Sorted, so their ends tell which ones to go through.
        reaching = [numbers for numbers in groups.values() if max(-numbers[0], numbers[-1]) > MAX_MEASURED]
        _refuse_beyond((number for numbers in reaching for number in numbers), MAX_MEASURED)
        if not groups:
            raise ValueError("show_chart: the data is empty")
        chart = (
            _histogram(measured, groups, bins)
            if kind == "histogram"
            else _box(measured, grouped_by, groups)
        )
        chart["x"] = chart["x"][:100]
        chart["series"] = [name[:100] for name in chart["series"]]
    else:
        chart = _points(columns, label, kind, x, y, band, own, str(unit).strip() if unit else "")
    if targets and "unit" in chart.get("lines", {}):
        raise ValueError(
            "show_chart: a combo chart with two scales takes no target, since it could belong to either"
        )
    axes = {"xTitle": x_title, "yTitle": y_title}
    if kind == "heatmap" and across is not None:
        axes["xTitle"] = x_title or across
    options = {name: str(value)[:100] for name, value in axes.items() if value}
    if unit:
        options["unit"] = str(unit).strip()[:20]
    if targets:
        options["targets"] = targets
    return {"kind": kind, "title": str(title)[:200] if title else "", **chart, **options}


def _listed(names):
    if names is None:
        return None
    is_list = isinstance(names, (list, tuple)) or hasattr(names, "tolist")
    return [str(name) for name in names] if is_list else [str(names)]


def _points(columns, label, kind, x, y, band, own, unit):
    size, text, lines = own["size"], own["group"] or own["to"], own["line"]
    names = [name for name in columns if name != "index" and not _is_numeric(columns[name])]
    if x is None:
        x = next((name for name in names if name != text), label) if text and label == text else label
    if kind == "sankey" and text is None:
        text = next((name for name in names if name != x), None)
        if text is None:
            raise ValueError(
                "show_chart: a sankey needs a row for each flow, with x= the column it comes from, "
                "to= the column it goes to and y= how much"
            )
    if size is not None:
        text = next((name for name in names if name not in (x, size, *(y or []))), None)
    if kind == "combo":
        if not lines:
            raise ValueError("show_chart: a combo chart needs line=, the column to draw as a line over the bars")
        y = y and [name for name in y if name not in lines]
    if y is None:
        # A column of a heatmap can be all gaps, such as the correlations of a constant.
        y = [
            name
            for name in columns
            if name not in (x, "index", size, text, *lines, *band)
            and (
                _is_numeric(columns[name])
                or (kind == "heatmap" and all(map(_is_missing, columns[name])))
            )
        ]
    if not y:
        what = "for the bars, beside those in line" if lines else "to draw"
        raise ValueError(f"show_chart: there is no column of numbers {what}")
    if kind in NEEDS_NAMES and len(y) > 1:
        raise ValueError(f"show_chart: a {kind} draws one column of numbers. Choose it with y: {', '.join(y)}")
    if max(len(y), len(lines)) > MAX_COMBO_SERIES and kind == "combo":
        raise ValueError(
            f"show_chart: at most {MAX_COMBO_SERIES} columns of bars and {MAX_COMBO_SERIES} lines fit in a "
            "combo chart. Choose them with y and line"
        )
    if kind == "heatmap" and len(y) < 2:
        raise ValueError(
            "show_chart: a heatmap needs a table with a column for each step across, such as "
            "df.corr(numeric_only=True) or df.pivot_table(index=..., columns=..., values=...)"
        )
    most = {"scatter": MAX_SCATTER_SERIES, "heatmap": MAX_HEATMAP_COLUMNS}.get(kind, MAX_SERIES)
    if len(y) > most:
        hint = {
            "heatmap": ". Group them first",
            "scatter": "",
            "stacked": ". Add the smallest together as Other",
            "stacked100": ". Add the smallest together as Other",
        }.get(kind, ". Choose them with y")
        word = "columns" if kind == "heatmap" else "series"
        raise ValueError(f"show_chart: at most {most} {word} fit in a {kind} chart, not {len(y)}{hint}")
    y = [*y, *lines]
    beside = [name for name in (*band, size) if name is not None]
    count = len(columns[x])
    if not count:
        raise ValueError("show_chart: the data is empty")
    if any(len(columns[name]) != count for name in [*y, *beside, *([text] if text else [])]):
        raise ValueError("show_chart: every column must have the same length")
    if count > MAX_POINTS:
        raise _too_many_points(count)
    if kind == "barh" and count > MAX_LYING_BARS:
        raise ValueError(
            f"show_chart: at most {MAX_LYING_BARS} rows fit in a barh chart, not {count}. "
            "Show the largest, such as df.nlargest(20, column)"
        )
    if kind == "heatmap" and count > MAX_HEATMAP_ROWS:
        raise ValueError(
            f"show_chart: at most {MAX_HEATMAP_ROWS} rows fit in a heatmap, not {count}. "
            "Use df.corr(numeric_only=True), or group the rows with df.pivot_table first"
        )
    most, hint = {
        "combo": (MAX_COMBO_ROWS, "Group or resample them first"),
        "waterfall": (MAX_STEPS, "Add the smallest changes together"),
        "treemap": (MAX_TILES, "Add the smallest together as Other"),
        "sankey": (MAX_FLOWS, "Add the smallest flows together as Other"),
        "pie": (MAX_SLICES, 'Add the smallest together as Other, or use kind "barh"'),
        "scatter": (MAX_SIZED_DOTS if size else MAX_POINTS, "Group or sample them first"),
    }.get(kind, (MAX_POINTS, ""))
    if count > most:
        name = "scatter chart with size" if size else kind
        raise ValueError(f"show_chart: at most {most} rows fit in a {name}, not {count}. {hint}")
    if kind == "scatter":
        labels = [_number(value, x) for value in columns[x]]
    else:
        labels = [_label(value) for value in columns[x]]
    series = [[_number(value, name) for value in columns[name]] for name in [*y, *beside]]
    placed = [*series, labels] if kind == "scatter" else series
    _refuse_beyond((number for numbers in placed for number in numbers), MAX_NUMBER)
    if kind == "stacked100" and any((value or 0) < 0 for values in series for value in values):
        raise ValueError('show_chart: a stacked100 chart takes no negative numbers. Use kind "stacked"')
    texts = [["" if _is_missing(value) else str(_label(value)).strip() for value in columns[text]]] if text else []
    if kind in PARTS:
        labels = _check_parts(kind, labels, series[0], texts, unit)
    if size and any((value or 0) < 0 for value in series[-1]):
        raise ValueError(f"show_chart: {size!r} has negative numbers, which no dot can show as its size")
    name = _heatmap_name if kind == "heatmap" else lambda name: name[:100]
    chart = {
        "x": "Name" if x == "index" and kind in NEEDS_NAMES else x[:100],
        "series": [name(column) for column in y],
        "rows": [list(row) for row in zip(labels, *series, *texts)],
    }
    if size:
        chart["size"] = size[:100]
    if text:
        chart["text"] = text[:100]
    if kind == "combo":
        chart["lines"] = _combo_lines(series, len(y) - len(lines), lines, own["line_unit"], unit)
    if kind == "waterfall":
        chart["totals"] = _fill_totals(chart["rows"], own["totals"], y[0])
    if band:
        chart["band"] = {
            "of": _banded_series(series[:-2], *series[-2:]),
            "low": band[0][:100],
            "high": band[1][:100],
        }
    return chart


def _combo_lines(series, start, names, line_unit, unit):
    """Where the lines start among the series, and their unit when it gives them a scale of their own."""
    peaks = [max((abs(value) for value in values if value is not None), default=0) for values in series]
    bars = max(peaks[:start])
    if line_unit is None:
        if unit:
            other = "$" if unit == "%" else "%"
            raise ValueError(
                f'show_chart: say what the line is measured in with line_unit, such as line_unit="{other}" '
                f'or line_unit="customers", or line_unit="{unit}" if it is in {unit} too'
            )
        for name, peak in zip(names, peaks[start:]):
            if peak and bars and not 1 / 20 <= peak / bars <= 20:
                raise ValueError(
                    f"show_chart: {name!r} is far {'smaller' if peak < bars else 'larger'} than the bars, so one "
                    'would be flat. Give the line a scale of its own with line_unit, such as line_unit="%", '
                    'or line_unit="" to keep one scale'
                )
        return {"from": start}
    line_unit = str(line_unit).strip()[:20]
    return {"from": start, **({"unit": line_unit} if line_unit != unit[:20] else {})}


def _fill_totals(rows, totals, measured):
    """The places of the rows that are totals. Each must be the sum so far, and a blank one gets it."""
    if totals is None:
        raise ValueError(
            "show_chart: a waterfall needs totals=, the names in x whose rows are totals, "
            'such as totals=["Start", "End"]. The other rows are changes, never the balance after them, '
            "so use .diff() on balances. Use totals=[] if no row is a total"
        )
    names = [str(label).strip() for label, _ in rows]
    is_one = isinstance(totals, str) or not hasattr(totals, "__iter__")
    totals = [str(_label(name)).strip() for name in ([totals] if is_one else totals)]
    unknown = [name for name in totals if name not in names]
    if unknown:
        raise ValueError(f"show_chart: no row is named {unknown[0]!r}, as totals says. Rows: {', '.join(names)}")
    # Balances that no later total would show to be ones, by the name of their column.
    if (
        BALANCE.search(measured.replace("_", " "))
        and not any(name in totals for name in names[1:])
        and all((value or 0) >= 0 for _, value in rows)
    ):
        raise ValueError(
            f"show_chart: a waterfall draws changes, but {measured!r} reads like the balance after each. "
            "Use .diff() for the changes, with the first balance as a total. If they are changes, rename the column"
        )
    places, so_far = [], 0
    largest = max((abs(value) for _, value in rows if value is not None), default=0)
    for at, (row, name) in enumerate(zip(rows, names)):
        value = row[1]
        if name not in totals:
            if value is None:
                raise ValueError(f"show_chart: the change {name!r} has no value. Use 0 if nothing changed, or drop it")
            so_far = _cell(float(Decimal(str(so_far)) + Decimal(str(value))))
        else:
            places.append(at)
            if value is None and not at:
                raise ValueError(f"show_chart: the first total, {name!r}, needs a value to start from")
            if value is None:
                value = row[1] = so_far
            if at and abs(value - so_far) > largest * 1e-9:
                raise ValueError(
                    f"show_chart: the total {name!r} is {value:,.15g}, but the rows before it come to {so_far:,.15g}. "
                    "Rows that are not totals must be changes, negative for a fall. Fix the numbers, or leave "
                    "the total None to have it worked out"
                )
            so_far = value
        _refuse_beyond([so_far], MAX_NUMBER)
    return places


def _check_parts(kind, labels, values, texts, unit):
    """The names of parts of a whole, once their amounts and names can be drawn."""
    if any((value or 0) < 0 for value in values):
        fix = "Swap where it comes from and goes to" if kind == "sankey" else 'Use kind "barh"'
        raise ValueError(f"show_chart: a {kind} takes no negative numbers. {fix}")
    amounts = sorted(filter(None, values), reverse=True)
    if not amounts:
        raise ValueError(f"show_chart: a {kind} needs a number above 0")
    whole = math.fsum(amounts)
    if kind != "sankey" and re.match(r"%|percent", unit, re.IGNORECASE) and not 99 <= round(whole, 6) <= 101:
        if 0.99 <= round(whole, 6) <= 1.01:
            raise ValueError('show_chart: with unit "%", 25 means 25%. Multiply these fractions by 100')
        shares = f"show_chart: these shares add up to {whole:,.4g}%, not 100%, so"
        if whole > 100:
            raise ValueError(f'{shares} they are not parts of one whole. Use kind "barh"')
        # A treemap writes them as they are, which can be part of a whole.
        if kind == "pie":
            raise ValueError(
                f'{shares} a pie would show other numbers. Use kind "barh", or add the missing part, '
                'such as "No answer"'
            )
    # With many rows, a pie draws the five largest and Other.
    if kind == "pie" and sum(amounts[:5]) < sum(amounts) / 2:
        raise ValueError(
            'show_chart: more than half of this pie would be Other. Use kind "barh", or add the rows up into fewer'
        )
    names = ["" if label is None else str(label).strip() for label in labels]
    pairs = [" to ".join(pair) if kind == "sankey" else pair[0] for pair in zip(names, *texts)]
    keys = list(zip(names, *texts))
    twice = next((pair for at, pair in enumerate(pairs) if keys[at] in keys[:at]), None)
    if twice is not None:
        fix = "Add them up first, such as with df.groupby(...).sum()"
        if kind == "treemap" and not texts:
            fix += ", or pass group= if another column tells them apart"
        raise ValueError(f"show_chart: two rows are named {twice[:120]!r}. {fix}")
    if kind == "treemap" and texts and len({*texts[0]}) > MAX_TILE_GROUPS:
        raise ValueError(
            f"show_chart: at most {MAX_TILE_GROUPS} groups fit in a treemap, not {len({*texts[0]})}. "
            "Add the smallest together as Other"
        )
    if kind != "sankey":
        return labels
    names = [name or "(blank)" for name in names]
    texts[0][:] = [name or "(blank)" for name in texts[0]]
    _check_flows(names, texts[0])
    return names


def _check_flows(sources, ends):
    following = {name: [] for name in [*sources, *ends]}
    for source, end in zip(sources, ends):
        following[source].append(end)
    if len(following) > MAX_FLOW_NAMES:
        raise ValueError(
            f"show_chart: at most {MAX_FLOW_NAMES} names fit in a sankey, not {len(following)}. "
            "Add the smallest together as Other"
        )
    depths = {}

    def visit(name, path):
        if name in path:
            loop = " > ".join([*path[path.index(name):], name])
            raise ValueError(
                f"show_chart: a sankey can't go round in a loop, but this one does: {loop[:300]}. Drop a flow, "
                'or name the steps apart, such as "Pro (June)" and "Pro (July)"'
            )
        if name not in depths:
            depths[name] = 1 + max((visit(end, [*path, name]) for end in following[name]), default=0)
        return depths[name]

    if max(visit(name, []) for name in following) > MAX_FLOW_COLUMNS:
        raise ValueError(
            f"show_chart: at most {MAX_FLOW_COLUMNS} steps fit one after another in a sankey, not "
            f"{max(depths.values())}. Leave some out, or draw two"
        )


def _banded_series(series, low, high):
    """The series the range is around, such as the forecast beside what happened."""
    if any(a is not None and b is not None and a > b for a, b in zip(low, high)):
        raise ValueError("show_chart: low must not be above high")
    fits = [
        sum(None not in point and point[1] <= point[0] <= point[2] for point in zip(values, low, high))
        for values in series
    ]
    return max(range(len(fits)), key=lambda at: (fits[at], at))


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


def _missing_module(error):
    while isinstance(error, ImportError):
        if isinstance(error, ModuleNotFoundError) and error.name:
            return error.name
        # pandas raises an ImportError of its own over the one that names the module. One raised by
        # the code itself is the real problem.
        frames = traceback.extract_tb(error.__traceback__)
        if not frames or frames[-1].filename.startswith("run-"):
            return None
        error = error.__cause__ or error.__context__
        # Its traceback starts where it was caught. One the code caught itself is dealt with.
        frames = traceback.extract_tb(error.__traceback__, limit=1) if error else None
        if frames and frames[0].filename.startswith("run-"):
            return None
    return None


def _describe_parquet(error, summary):
    if not any(re.search(r"/pyarrow/(parquet/|dataset)", frame.filename) for frame in summary.stack):
        return None
    said = str(error)
    if "encrypted" in said.lower() or "decrypt" in said.lower():
        return "This Parquet file is encrypted, so it can't be opened here. Attach a copy without encryption."
    if "magic bytes not found" in said or "Parquet file size is" in said:
        return "This isn't a Parquet file, or only part of one. Check the name of the file, or attach a new copy."
    if "Multiple matches for FieldRef" in said:
        return (
            "Two columns in this Parquet file have the same name, which pd.read_parquet can't open. "
            "Use pyarrow.parquet.ParquetFile(name).read().to_pandas() instead."
        )
    if re.search(r"thrift|deserializ|corrupt|Unexpected end of stream|decompress", said, re.IGNORECASE):
        return f"This Parquet file looks damaged. Attach a new copy of it. (pyarrow: {said[:200]})"
    return None


def _pandas_hint(error):
    said = str(error)
    if isinstance(error, AttributeError) and "'DataFrame' object has no attribute 'applymap'" in said:
        return "pandas 3 has no DataFrame.applymap. Use DataFrame.map instead."
    if not isinstance(error, KeyError):
        return None
    for frame, _ in traceback.walk_tb(error.__traceback__):
        grouped = frame.f_locals.get("self")
        if frame.f_code.co_name != "apply" or type(grouped).__name__ != "DataFrameGroupBy":
            continue
        keys = getattr(grouped, "exclusions", ())
        left_out = [
            name for name in keys if re.search(rf"(?<![\w.]){re.escape(repr(name))}(?![\w.])", said)
        ]
        if left_out:
            hint = (
                f"groupby().apply() in pandas 3 leaves the columns it groups by, here {left_out[0]!r}, "
                "out of each group. Read group.name instead, before filtering the group."
            )
            if len(keys) > 1:
                hint += " It is a tuple here, in the order of the columns grouped by."
            return hint
    return None


def _describe(error):
    missing = _missing_module(error)
    if missing:
        # Pyodide's own message suggests installing packages, which can't work here.
        said = f"ModuleNotFoundError: No module named {missing!r}."
        module = missing.split(".")[0]
        if "." in missing and (module in sys.modules or importlib.util.find_spec(module)):
            return said
        if module in LIBRARY_MODULES:
            return f"{said} The code uses {module} without importing it: add \"import {module}\" at the top."
        said += f" Only {AVAILABLE} are available."
        if module not in PLOTTING_MODULES:
            return said
        return (
            f"{said} For charts, use show_chart(data, kind, x, y, title), "
            f"which is already defined, with kind {', '.join(KINDS[:-1])} or {KINDS[-1]}."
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
            "This code can't use the internet. Attach the data as a CSV, Excel, JSON or Parquet file, "
            "or put it in the code instead."
        )
    if type(error).__name__ == "X13NotFoundError":
        return (
            "X-13 is a separate program that can't run here. Use STL or seasonal_decompose from "
            "statsmodels.tsa.seasonal instead."
        )
    kinds = {kind.__name__ for kind in type(error).__mro__ if kind.__module__ == "pypdf.errors"}
    lacks_aes = "DependencyError" in kinds and "AES" in str(error)
    if lacks_aes and any(frame.name == "encrypt" for frame in summary.stack):
        return (
            "AES protection isn't available here. Call encrypt() without algorithm=, which uses RC4, "
            "and tell the user that it is weak and won't keep anyone determined out."
        )
    if lacks_aes or "FileNotDecryptedError" in kinds:
        return (
            "This PDF has a password or other protection, so it can't be opened here. Attach a copy "
            "without protection instead."
        )
    # Calling decrypt() without need is not the file's fault.
    if "PdfReadError" in kinds and "encrypted file" not in str(error):
        return (
            "This PDF looks damaged. Check that it opens, then attach a new copy of it. "
            f"(pypdf: {str(error)[:200]})"
        )
    if "LimitReachedError" in kinds:
        return "This PDF, or a page of it, is too complex to read here. Try other pages or another copy."
    if isinstance(error, TooLargeTable):
        return str(error)
    if "required for ArrowDtype" in str(error):
        return (
            'dtype_backend="pyarrow" and pd.ArrowDtype can\'t be used here. Leave them out: pandas '
            "reads and writes Parquet without them."
        )
    parquet_error = _describe_parquet(error, summary)
    if parquet_error:
        return parquet_error
    _own_frames(summary)
    text = "".join(summary.format()).strip()
    folder = os.path.dirname(str(getattr(error, "filename", None) or ""))
    if isinstance(error, FileNotFoundError) and folder and not os.path.isdir(folder):
        text += (
            f"\nThere is no folder {folder!r}. Attached files are in the current folder, and files "
            f"for the user go in {OUTPUT}."
        )
    hint = _pandas_hint(error)
    if hint:
        text += f"\n{hint}"
    return text if len(text) <= MAX_ERROR else "...\n" + text[-MAX_ERROR:]


def _outside_names(node):
    """Names that a function, class or comprehension reads from outside itself."""
    try:
        code = ast.unparse(node)
        if isinstance(node, ast.expr):
            # Python counts a comprehension's own names among those of the scope around it.
            code = f"lambda: ({code})"
        tables = [symtable.symtable(code, "block", "exec")]
    except (SyntaxError, ValueError):
        return {part.id for part in ast.walk(node) if isinstance(part, ast.Name)}
    names = set()
    while tables:
        table = tables.pop()
        tables += table.get_children()
        # A class body can read a global and then hide it: rate = rate.
        is_open = table.get_type() in ("module", "class")
        names.update(
            symbol.get_name()
            for symbol in table.get_symbols()
            if (symbol.is_referenced() and (is_open or symbol.is_global()))
            or symbol.is_declared_global()
        )
    return names


class _Needs(ast.NodeVisitor):
    """
    The names and files a block uses without making them itself. When unsure it says they are
    needed: that only costs time, and the other way round could give a wrong answer.
    """

    def __init__(self, tree):
        self.names = set()
        self.called = set()
        self.files = set()
        self._made_files = set()
        self._bound = set()
        self._later = set()
        self.visit(tree)
        # A function's body runs when it is called, by when the whole block may have run.
        self.names |= self._later - self._bound
        self.uses_files = bool(self.files)
        self.files -= self._made_files

    def _visit_all(self, *parts):
        for part in parts:
            for node in part if isinstance(part, list) else [part]:
                if node is not None:
                    self.visit(node)

    def visit_Name(self, node):
        if isinstance(node.ctx, ast.Store):
            self._bound.add(node.id)
        elif node.id not in self._bound:
            self.names.add(node.id)

    def _visit_named(self, node):
        if node.name:
            self._bound.add(node.name)
        self.generic_visit(node)

    visit_ExceptHandler = visit_MatchAs = visit_MatchStar = _visit_named

    def visit_MatchMapping(self, node):
        if node.rest:
            self._bound.add(node.rest)
        self.generic_visit(node)

    def visit_alias(self, node):
        self._bound.add((node.asname or node.name).split(".")[0])

    def _visit_function(self, node):
        self._later |= _outside_names(node)
        self._bound.add(getattr(node, "name", None))
        self._find_files(node)

    visit_FunctionDef = visit_AsyncFunctionDef = visit_Lambda = _visit_function

    def visit_ClassDef(self, node):
        self._visit_function(node)
        for part in [*node.bases, *node.decorator_list]:
            self.visit(part)

    def _visit_comprehension(self, node):
        self.names |= _outside_names(node) - self._bound
        self._bound |= {
            part.target.id for part in ast.walk(node) if isinstance(part, ast.NamedExpr)
        }
        self._find_files(node)

    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = _visit_comprehension

    def _visit_branches(self, *branches):
        """Visits code of which one branch runs. Only what they all bind is sure to be bound."""
        before = self._bound
        ends = []
        for branch in branches:
            self._bound = set(before)
            self._visit_all(*branch)
            ends.append(self._bound)
        self._bound = set.intersection(*ends)

    def visit_If(self, node):
        self.visit(node.test)
        self._visit_branches([node.body], [node.orelse])

    def visit_While(self, node):
        self.visit(node.test)
        self._visit_branches([node.body, node.orelse], [])

    def visit_For(self, node):
        self.visit(node.iter)
        self._visit_branches([node.target, node.body, node.orelse], [])

    visit_AsyncFor = visit_For

    def visit_Match(self, node):
        self.visit(node.subject)
        self._visit_branches(*([case] for case in node.cases), [])

    def visit_Try(self, node):
        self._visit_branches(
            [node.body, node.orelse], *([handler] for handler in node.handlers)
        )
        self._visit_all(node.finalbody)

    visit_TryStar = visit_Try

    def visit_Assign(self, node):
        self._visit_all(node.value, node.targets)

    def visit_AnnAssign(self, node):
        if node.value:
            self._visit_all(node.value, node.target)

    def visit_NamedExpr(self, node):
        self._visit_all(node.value, node.target)

    def visit_AugAssign(self, node):
        if isinstance(node.target, ast.Name):
            self.visit_Name(ast.Name(node.target.id, ast.Load()))
        self._visit_all(node.value, node.target)

    def visit_Constant(self, node):
        self.files |= _file_names(node)

    def _find_files(self, node):
        for part in ast.walk(node):
            self.files |= _file_names(part)

    def visit_Call(self, node):
        if re.match(r"to_|save|output$", getattr(node.func, "attr", "")) and node.args:
            self._made_files |= _file_names(node.args[0])
        elif getattr(node.func, "id", "") == "open" and any(
            isinstance(mode, ast.Constant) and mode.value in ("w", "wb", "wt", "x")
            for mode in [*node.args[1:], *(keyword.value for keyword in node.keywords)]
        ):
            self._made_files |= _file_names(node.args[0]) if node.args else set()
        if isinstance(node.func, ast.Name) and hasattr(builtins, node.func.id):
            self.called.add(node.func.id)
            self._visit_all(node.args, node.keywords)
        else:
            self.generic_visit(node)


def _parse(code):
    flags = ast.PyCF_ONLY_AST | ast.PyCF_ALLOW_TOP_LEVEL_AWAIT
    try:
        return compile(code, "block", "exec", flags)
    except (SyntaxError, ValueError, RecursionError):
        return None


def _file_names(node):
    text = getattr(node, "value", None) if isinstance(node, ast.Constant) else None
    if isinstance(text, str) and re.search(r"\.\w{1,7}$", text):
        return {os.path.basename(text)}
    return set()


# These can use any name without spelling it out.
READS_ANY_NAME = {"dir", "eval", "exec", "globals", "locals", "vars"}
# What `import *` from math or numpy puts in a builtin's place.
STAR_BUILTINS = {"abs", "all", "any", "max", "min", "pow", "round", "sum"}
MAKES_FOLDERS = re.compile(r"\b(?:makedirs|mkdir)\(")
MAKES_FILES = re.compile(
    r"\.to_\w+\(|\.output\(|\b(?:write|save|dump|connect|rename|replace|copy|move|extract)\w*\("
    r"|\bopen\([^)]*['\"][rbt]*[wax+]|ExcelWriter|ZipFile"
)


def _needs_earlier(code, earlier):
    """
    Whether a block builds on the ones before it. If so all of them run, as in a notebook. Picking
    only some was tried: Python has too many ways to change a value, and leaving out a block that
    does gives a wrong answer without an error.
    """
    tree = _parse(code)
    if not tree:
        return False
    try:
        needs = _Needs(tree)
    except RecursionError:
        return True
    if needs.called & READS_ANY_NAME:
        return True
    bound, defined = set(), set()
    for block in earlier:
        if needs.uses_files and MAKES_FOLDERS.search(block):
            return True
        block_tree = _parse(block)
        for node in ast.walk(block_tree) if block_tree else []:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                defined.add(node.name)
            elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                bound.add(node.id)
            elif isinstance(node, ast.alias):
                if node.name == "*" and (needs.names - _KNOWN or needs.called & STAR_BUILTINS):
                    return True
                defined.add((node.asname or node.name).split(".")[0])
            elif isinstance(getattr(node, "name", None), str):
                bound.add(node.name)
            elif isinstance(node, ast.MatchMapping) and node.rest:
                bound.add(node.rest)
            elif needs.files & _file_names(node) and MAKES_FILES.search(block):
                return True
    # A name such as sum is the builtin when called, unless a block defines its own.
    return bool(needs.names & (bound | defined) or needs.called & defined)


def needs_earlier(code, earlier):
    blocks = json.loads(earlier)
    return bool(blocks) and _needs_earlier(code, blocks)


# Faults of statsmodels 0.14.6 and patsy 1.0.2, corrected in their files.
_CORRECTIONS = {
    # Holt-Winters forecasts used an old seasonal value for the last step of each season, and a wrong
    # start for a damped multiplicative trend. As fixed in statsmodels after 0.15.0, by
    # https://github.com/statsmodels/statsmodels/pull/10230 and 10294.
    "statsmodels/tsa/holtwinters/model.py": (
        (
            "s[nobs + m - 1 :] = [s[(nobs - 1) + j % m] for j in range(h + 1 + 1)]",
            "s[nobs + m :] = [s[nobs + j % m] for j in range(h + 1)]",
        ),
        ("b[0] = initial_trend\n", "b[0] = initial_trend; initial_b = b[0]\n"),
        ("b[0] / phi if phi > 0 else 0", "initial_b"),
        ("lvls[0], b[0], phi]", "lvls[0], initial_b, phi]"),
    ),
    # Python lists the names in a formula to suggest one for a name it doesn't know, which failed
    # here and took the worker with it.
    "patsy/eval.py": (
        (
            "[key] = value\n\n    def __contains__",
            "[key] = value\n\n    def __iter__(self):\n"
            "        return iter({name for names in self._dicts for name in names})\n\n    def __contains__",
        ),
    ),
}


def correct_statsmodels():
    """Before its import, so it holds however the code imports it."""
    packages = site.getsitepackages()[0]
    if "patsy" in sys.modules or not os.path.isdir(f"{packages}/statsmodels"):
        return
    for name, corrections in _CORRECTIONS.items():
        with open(f"{packages}/{name}", encoding="utf-8") as file:
            source = file.read()
        for wrong, right in corrections:
            source = source.replace(wrong, right)
        with open(f"{packages}/{name}", "w", encoding="utf-8") as file:
            file.write(source)


def set_up_statsmodels():
    """After its import, which sets warning filters of its own."""
    if "statsmodels" not in sys.modules:
        return
    # Said of ordinary fits, and read as a fault.
    for said in ("No frequency information was provided, so inferred", "Non-(stationary|invertible) starting"):
        warnings.filterwarnings("ignore", said)


class TooLargeTable(ValueError):
    pass


def _get_name(source):
    if isinstance(source, (list, tuple)):
        return _get_name(source[0]) if len(source) == 1 else "The data in these files"
    path = source if isinstance(source, (str, os.PathLike)) else getattr(source, "name", "")
    return os.path.basename(str(path).rstrip("/")) or "This file"


def _count_leaves(kind):
    return sum(_count_leaves(kind.field(at).type) for at in range(kind.num_fields)) or 1


def _text_bytes(column):
    """What the text in a column holds once written out, from its dictionaries."""
    import pyarrow.compute as compute
    import pyarrow.types as types

    if types.is_dictionary(column.type):
        lengths = compute.binary_length(column.dictionary)
        return compute.sum(compute.cast(lengths.take(column.indices), "int64")).as_py() or 0
    if types.is_struct(column.type):
        return sum(_text_bytes(column.field(at)) for at in range(column.type.num_fields))
    if types.is_map(column.type):
        return _text_bytes(column.keys) + _text_bytes(column.items)
    return _text_bytes(column.flatten()) if types.is_nested(column.type) else 0


def _value_bytes(kind, leaf, has_blanks):
    """What pandas needs for a value and pyarrow for its copy, by measurements, without its text."""
    import pyarrow.types as types

    if types.is_dictionary(kind):
        return 8
    if types.is_decimal(kind):
        return 100
    if leaf.physical_type == "BYTE_ARRAY":
        return 32
    if leaf.physical_type == "FIXED_LEN_BYTE_ARRAY" and not types.is_float16(kind):
        return 40 + 2 * leaf.length
    if types.is_date(kind) or types.is_time(kind):
        return 32
    width = max(1, kind.bit_width // 8) if types.is_primitive(kind) else 8
    # Whole numbers with blanks among them become 8-byte ones, and True and False objects.
    return width + (8 if has_blanks else width)


def _check_table_size(name, files, columns=None, share=1):
    """
    Refuses to read Parquet files that hold more than this browser tab has room for, before any of
    it is read: one of a few KB can repeat a value millions of times. `files` has functions that
    open one, with the row groups to read of it.
    """
    import pyarrow.types as types

    most = MAX_TABLE_MB * 1_000_000
    needed = 0
    for open_file, groups in files:
        file = open_file()
        groups = [file.metadata.row_group(at) for at in groups]
        rows = sum(group.num_rows for group in groups)
        texts = []
        at = 0
        for field in file.schema_arrow:
            first, at = at, at + _count_leaves(field.type)
            is_read = False
            # A list of plain numbers stays one array. Any other part becomes an object.
            is_list = types.is_nested(field.type) and at - first == 1 and not types.is_struct(field.type)
            inner = field.type.value_type if is_list else field.type
            is_deep = types.is_nested(inner)
            for index in range(first, at):
                leaf = file.schema.column(index)
                steps = itertools.accumulate(leaf.path.split("."), "{}.{}".format)
                if columns is not None and set(columns).isdisjoint(steps):
                    continue
                is_read = True
                parts = [group.column(index) for group in groups]
                values = max(sum(part.num_values for part in parts), rows)
                has_blanks = leaf.max_definition_level > 0 and not all(
                    part.statistics and part.statistics.has_null_count and not part.statistics.null_count
                    for part in parts
                )
                needed += values * (_value_bytes(inner, leaf, has_blanks) + (100 if is_deep else 16 if is_list else 0))
                is_text = leaf.physical_type == "BYTE_ARRAY" and leaf.logical_type.type != "DECIMAL"
                if is_text and not types.is_dictionary(inner):
                    texts.append(leaf.path)
            if is_read and types.is_nested(field.type):
                needed += rows * 100
        if texts and share and needed * share <= most:
            # As a dictionary, a repeated text is there once.
            for batch in open_file(read_dictionary=texts).iter_batches(columns=texts):
                needed += 2 * sum(map(_text_bytes, batch.columns))
                if needed * share > most:
                    break
        if needed * share > most:
            raise TooLargeTable(
                f"{name} is too large to read whole here. Ask for only the columns "
                "you need, or attach a smaller file.\n"
                f"(It would need more than {MAX_TABLE_MB:,} MB of memory. In code, name the columns: "
                "pd.read_parquet(name, columns=[...]), or go through it in parts: "
                "pyarrow.parquet.ParquetFile(name).iter_batches(batch_size=100_000, columns=[...]).)"
            )


class _CheckedDataset:
    """pyarrow's own class takes no changes, so this stands in front of it."""

    def __init__(self, whole, source, unfiltered=None):
        self._whole = whole
        self._source = source
        self._unfiltered = unfiltered or whole

    __class__ = property(lambda self: type(self._whole))

    def __getattr__(self, name):
        return getattr(self._whole, name)

    def filter(self, expression):
        return _CheckedDataset(self._whole.filter(expression), self._source, self._unfiltered)

    def join(self, right_dataset, *args, **options):
        return self._whole.join(getattr(right_dataset, "_whole", right_dataset), *args, **options)

    def to_table(self, columns=None, filter=None, **options):
        import pyarrow.dataset
        import pyarrow.parquet

        parts = list(self._unfiltered.get_fragments(filter))
        is_parquet = all(isinstance(part, pyarrow.dataset.ParquetFileFragment) for part in parts)
        # What new columns worked out from others take can't be told.
        if is_parquet and not isinstance(columns, dict):
            rows = sum(part.metadata.num_rows for part in parts)
            _check_table_size(
                _get_name(self._source),
                [
                    (
                        lambda part=part, **how: pyarrow.parquet.ParquetFile(part.open(), **how),
                        [group.id for group in part.row_groups],
                    )
                    for part in parts
                ],
                columns,
                self._whole.count_rows(filter=filter) / rows if rows else 0,
            )
        return self._whole.to_table(columns=columns, filter=filter, **options)


def _check_parquet_reads():
    """Has pyarrow look at the size first, in each of the ways to read a whole table."""
    import pyarrow
    import pyarrow.dataset
    import pyarrow.parquet as parquet

    open_dataset = pyarrow.dataset.dataset
    start_dataset = parquet.ParquetDataset.__init__
    start_file = parquet.ParquetFile.__init__
    read_table = parquet.read_table

    @functools.wraps(open_dataset)
    def dataset(source, *args, **options):
        if isinstance(source, (list, tuple)):
            source = [getattr(part, "_whole", part) for part in source]
        return _CheckedDataset(open_dataset(source, *args, **options), source)

    @functools.wraps(start_dataset)
    def init_dataset(self, path_or_paths, *args, **options):
        start_dataset(self, path_or_paths, *args, **options)
        if type(self._dataset) is not _CheckedDataset:
            self._dataset = _CheckedDataset(self._dataset, path_or_paths)

    @functools.wraps(start_file)
    def init_file(self, source, **options):
        start_file(self, source, **options)
        self._source = source

    def check_groups(name, get_groups):
        read = getattr(parquet.ParquetFile, name)
        signature = inspect.signature(read)

        @functools.wraps(read)
        def checked(self, *args, **options):
            asked = signature.bind(self, *args, **options).arguments
            files = [(functools.partial(parquet.ParquetFile, self._source), get_groups(asked))]
            _check_table_size(_get_name(self._source), files, asked.get("columns"))
            return read(self, *args, **options)

        setattr(parquet.ParquetFile, name, checked)

    @functools.wraps(read_table)
    def read(source, **options):
        table = read_table(source, **options)
        for at, field in enumerate(table.schema):
            kind = field.type
            # As Polars writes categories, and pandas can't take them.
            if pyarrow.types.is_dictionary(kind) and pyarrow.types.is_unsigned_integer(kind.index_type):
                signed = pyarrow.dictionary(pyarrow.int32(), kind.value_type, kind.ordered)
                table = table.set_column(at, field.name, table.column(at).cast(signed))
        return table

    pyarrow.dataset.dataset = dataset
    parquet.ParquetDataset.__init__ = init_dataset
    parquet.ParquetFile.__init__ = init_file
    check_groups("read", lambda asked: range(asked["self"].metadata.num_row_groups))
    check_groups("read_row_groups", lambda asked: asked["row_groups"])
    check_groups("read_row_group", lambda asked: [asked["i"]])
    parquet.read_table = read
    parquet.is_checked = True


def set_up_parquet():
    """
    worker.js imports pandas before pyarrow is there, so nothing else about a run changes. pandas
    then takes pyarrow for a very old one, which only its Parquet code asks about.
    """
    if not importlib.util.find_spec("pyarrow"):
        return
    import pandas

    for module in (pandas.compat, pandas.compat.pyarrow, pandas.io._util):
        for name in vars(module):
            if name.startswith("pa_version_under"):
                setattr(module, name, False)
    zones = f"{site.getsitepackages()[0]}/pytz/zoneinfo"
    if os.path.isdir(zones) and not os.path.exists("/usr/share/zoneinfo"):
        # Where pyarrow looks for time zones.
        os.makedirs("/usr/share", exist_ok=True)
        os.symlink(zones, "/usr/share/zoneinfo")
    import pyarrow.parquet

    # Once for all runs, or each would look at the size once more.
    if not hasattr(pyarrow.parquet, "is_checked"):
        _check_parquet_reads()


def import_libraries(code):
    """Does a block's imports of the big libraries ahead of its run, so its time limit doesn't count them."""
    correct_statsmodels()
    if re.search("parquet|pyarrow", code, re.IGNORECASE):
        try:
            set_up_parquet()
        except Exception:
            # The run itself will say what is wrong.
            pass
    tree = _parse(code)
    for node in ast.walk(tree) if tree else []:
        if isinstance(node, ast.Import):
            wanted = [(alias.name, []) for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            wanted = [(node.module, [alias.name for alias in node.names if alias.name != "*"])]
        else:
            continue
        for module, names in wanted:
            if module.split(".")[0] in LIBRARY_MODULES:
                try:
                    __import__(module, fromlist=names)
                except Exception:
                    # The run itself will say what is wrong.
                    pass
    for set_up in (set_up_pdf, set_up_pypdf, set_up_slides, set_up_statsmodels):
        try:
            set_up()
        except Exception:
            # The code put something else under the library's name.
            pass


def _files_in(top):
    found = {}
    for folder, _, names in os.walk(top):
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
    _namespace.update({"__name__": "__main__", "show_chart": show_chart, "chart_image": chart_image})
    os.chdir("/")
    for folder in (WORK, OUTPUT):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    os.chdir(WORK)


async def _execute(code):
    global _runs
    _runs += 1
    _charts.clear()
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
    return output, error


async def run(code, earlier="[]"):
    """
    Runs code after the earlier blocks it builds on, if any. Their output, charts and files are
    dropped, and one that fails doesn't stop the rest: replies show errors on purpose too.
    """
    blocks = json.loads(earlier)
    await start_fonts([*blocks, code])
    failures = []
    for at, block in enumerate(blocks):
        _, error = await _execute(block)
        if error:
            failures.append({"at": at, "error": error})
    # The warning is about the files handed over, and theirs are not.
    _unwritten.clear()
    before = _files_in(OUTPUT)
    kept = _files_in(WORK)
    output, error = await _execute(code)
    files = [
        {"path": path, "name": os.path.relpath(path, OUTPUT).replace("/", "-"), "size": stat[1]}
        for path, stat in _files_in(OUTPUT).items()
        if before.get(path) != stat
    ]
    lost = [
        os.path.relpath(path, WORK)[-100:]
        for path, stat in _files_in(WORK).items()
        if kept.get(path) != stat and re.search(r"\.(docx|pptx|pdf)$", path, re.IGNORECASE)
    ]
    # Parts of a file that was handed over, such as pages to merge, need no word.
    if lost and not files:
        more, them = (f" and {len(lost) - 1} more were", "them") if len(lost) > 1 else (" was", "it")
        output.note(f"[{lost[0]}{more} saved outside {OUTPUT}, so the user did not get {them}.]")
    return json.dumps(
        {
            "output": output.text(),
            "note": pdf_note(),
            "error": error,
            "charts": list(_charts),
            "files": files,
            "earlier": len(blocks),
            "earlierFailures": failures[:MAX_FAILURES],
        }
    )
