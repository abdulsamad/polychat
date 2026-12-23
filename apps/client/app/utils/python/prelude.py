# Runs inside the sandbox, ahead of the model's code. worker.js calls reset() once a reply and
# run() for each piece of code. It also sets AVAILABLE and LIBRARY_MODULES, from libraries.ts.
import ast
import builtins
import datetime
import importlib.util
import io
import json
import os
import re
import shutil
import symtable
import sys
import traceback

from pyodide.code import eval_code_async

MAX_OUTPUT = 20_000
MAX_ERROR = 4_000
MAX_POINTS = 1_000
MAX_SERIES = 6
MAX_SCATTER_SERIES = 3
MAX_CHARTS = 6
MAX_FAILURES = 20
KINDS = ("bar", "line", "area", "scatter")
NETWORK_MODULES = re.compile(r"/(http/client|urllib/request|socket|ssl)\.py$|/pyodide/http")
WORK = "/work"
OUTPUT = "/output"

_KNOWN = {*dir(builtins), "show_chart", "__name__"}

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


PLOTTING_MODULES = {"matplotlib", "seaborn", "plotly", "altair", "bokeh"}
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
            "This code can't use the internet. Attach the data as a CSV, Excel or JSON file, "
            "or put it in the code instead."
        )
    _own_frames(summary)
    text = "".join(summary.format()).strip()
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
        if re.match(r"to_|save", getattr(node.func, "attr", "")) and node.args:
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
    r"\.to_\w+\(|\b(?:write|save|dump|connect|rename|replace|copy|move|extract)\w*\("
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


def import_libraries(code):
    """Does a block's imports of the big libraries ahead of its run, so its time limit doesn't count them."""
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
    failures = []
    for at, block in enumerate(blocks):
        _, error = await _execute(block)
        if error:
            failures.append({"at": at, "error": error})
    before = _output_files()
    output, error = await _execute(code)
    files = [
        {"path": path, "name": os.path.relpath(path, OUTPUT).replace("/", "-"), "size": stat[1]}
        for path, stat in _output_files().items()
        if before.get(path) != stat
    ]
    return json.dumps(
        {
            "output": output.text(),
            "error": error,
            "charts": list(_charts),
            "files": files,
            "earlier": len(blocks),
            "earlierFailures": failures[:MAX_FAILURES],
        }
    )
