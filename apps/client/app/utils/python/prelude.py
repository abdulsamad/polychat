# Runs inside the sandbox, ahead of the model's code. worker.js calls reset() once a reply and
# run() for each piece of code.
import ast
import builtins
import datetime
import importlib.util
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
            "numpy, pandas and openpyxl are available. For charts, use show_chart(data, kind, x, y, title), "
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


class _Uses(ast.NodeVisitor):
    """What a block needs from outside it, and what it leaves for later: names, and files."""

    def __init__(self, tree):
        self.binds = set()
        # Bound only on some paths, so an earlier value may still count.
        self.may_bind = set()
        self.needs = set()
        # Read inside functions, so when they are called.
        self.later = set()
        self.reads = set()
        self.writes = set()
        # The import statement behind each imported name, to repeat without the rest of its block.
        self.imports = {}
        self.star_imports = []
        self.modules = set()
        self._assigned = set()
        self._scopes = []
        self.visit(tree)
        # A function's body runs when it is called, by when the whole block may have run.
        self.needs |= self.later - self.binds
        self.binds -= self.imports.keys() - self._assigned
        self.may_bind -= self.binds | (self.imports.keys() - self._assigned)

    def _is_local(self, name):
        return any(name in scope for scope in self._scopes)

    def _bind(self, name, is_import=False):
        if not name or self._is_local(name):
            return
        if not is_import:
            self._assigned.add(name)
        # In a function it got here by `global`, and only a call would set it.
        (self.may_bind if self._scopes else self.binds).add(name)

    def visit_Name(self, node):
        name = node.id
        if isinstance(node.ctx, ast.Store):
            self._bind(name)
        elif self._is_local(name):
            return
        elif self._scopes:
            self.later.add(name)
        elif name not in self.binds:
            self.needs.add(name)

    def _visit_all(self, *parts):
        for part in parts:
            for node in part if isinstance(part, list) else [part]:
                if node is not None:
                    self.visit(node)

    def _visit_branches(self, *branches):
        """Visits code of which one branch runs. Only what they all bind is sure to be bound."""
        before = self.binds
        ends = []
        for branch in branches:
            self.binds = set(before)
            self._visit_all(*branch)
            ends.append(self.binds)
        self.binds = set.intersection(*ends)
        self.may_bind |= set.union(*ends) - self.binds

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
        self._visit_all(node.body)
        self._visit_branches(*([handler] for handler in node.handlers), [node.orelse])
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

    def _visit_comprehension(self, node):
        # The first source is read outside the comprehension: [x for x in x].
        self.visit(node.generators[0].iter)
        is_outermost = not self._scopes
        later, self.later = self.later, set()
        self._scopes.append(_stored_names(*(part.target for part in node.generators)))
        self.generic_visit(node)
        self._scopes.pop()
        if is_outermost:
            self.needs |= self.later - self.binds
            self.later = later
        else:
            self.later |= later

    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = _visit_comprehension

    def _visit_function(self, node):
        arguments = node.args
        self._visit_all(
            getattr(node, "decorator_list", []), arguments.defaults, arguments.kw_defaults
        )
        self._bind(getattr(node, "name", None))
        body = node.body if isinstance(node.body, list) else [node.body]
        names = _stored_names(*body) | {
            part.arg for part in ast.walk(arguments) if isinstance(part, ast.arg)
        }
        shared = {
            name
            for statement in body
            for part in ast.walk(statement)
            if isinstance(part, ast.Global)
            for name in part.names
        }
        self._scopes.append(names - shared)
        self._visit_all(body)
        self._scopes.pop()

    visit_FunctionDef = visit_AsyncFunctionDef = visit_Lambda = _visit_function

    def visit_ClassDef(self, node):
        self._visit_all(node.decorator_list, node.bases, node.keywords)
        self._bind(node.name)
        self._scopes.append(_stored_names(*node.body))
        self._visit_all(node.body)
        self._scopes.pop()

    def visit_ExceptHandler(self, node):
        self._bind(node.name)
        self.generic_visit(node)

    visit_MatchAs = visit_MatchStar = visit_ExceptHandler

    def _visit_import(self, node):
        for alias in node.names:
            if isinstance(node, ast.ImportFrom):
                statement = ast.ImportFrom(node.module, [alias], node.level)
                self.modules.add((node.module or "").split(".")[0])
            else:
                statement = ast.Import([alias])
                self.modules.add(alias.name.split(".")[0])
            if alias.name == "*":
                self.star_imports.append(ast.unparse(statement))
                continue
            name = (alias.asname or alias.name).split(".")[0]
            if not self._is_local(name):
                self.imports[name] = ast.unparse(statement)
            self._bind(name, is_import=True)

    visit_Import = visit_ImportFrom = _visit_import

    def visit_Call(self, node):
        name = getattr(node.func, "attr", getattr(node.func, "id", ""))
        values = [*node.args, *(keyword.value for keyword in node.keywords)]
        owner = getattr(node.func, "value", None)
        if isinstance(owner, ast.Call) and getattr(owner.func, "id", "") == "Path":
            values += owner.args
        texts = [
            value.value
            for value in values
            if isinstance(value, ast.Constant) and isinstance(value.value, str)
        ]
        paths = {os.path.join(WORK, text) for text in texts if re.search(r"\.\w{1,7}$", text)}
        modes = [text for text in texts if re.fullmatch(r"[rwaxbt+]{1,4}", text)]
        if name == "connect" or any(re.search(r"[a+]", mode) for mode in modes):
            self.reads |= paths
            self.writes |= paths
        elif any(re.search(r"[wx]", mode) for mode in modes) or re.match(
            r"to_|save|dump|write|ExcelWriter$", name
        ):
            self.writes |= paths
        else:
            self.reads |= paths
        # A name such as sum is the builtin when called, and maybe a variable otherwise.
        if isinstance(node.func, ast.Name) and hasattr(builtins, node.func.id):
            self._visit_all(node.args, node.keywords)
        else:
            self.generic_visit(node)


def _stored_names(*nodes):
    """Every name these bind, in functions inside them too."""
    names = set()
    for node in nodes:
        for part in ast.walk(node):
            if isinstance(part, ast.Name) and isinstance(part.ctx, ast.Store):
                names.add(part.id)
            elif isinstance(part, ast.alias):
                names.add((part.asname or part.name).split(".")[0])
            elif isinstance(getattr(part, "name", None), str):
                names.add(part.name)
    return names


def _find_uses(code):
    try:
        flags = ast.PyCF_ONLY_AST | ast.PyCF_ALLOW_TOP_LEVEL_AWAIT
        return _Uses(compile(code, "block", "exec", flags))
    except (SyntaxError, ValueError, RecursionError):
        return None


def _can_import(name):
    try:
        return name in sys.modules or importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def _pick_earlier(code, earlier):
    """
    Which earlier blocks this code needs, and import statements to repeat for it. A block that
    stands alone gets none. Once one is needed, so is every block after it that touches what it
    made: Python has too many ways to change a value to tell which of them only read it, and
    leaving one out would give a wrong answer without an error.
    """
    target = _find_uses(code)
    if not target:
        return [], []
    blocks = [_find_uses(block) for block in earlier]
    picked = set()
    imports = {}
    waiting = [(len(blocks), target)]

    def pick(at):
        if at not in picked:
            picked.add(at)
            waiting.append((at, blocks[at]))

    def find_name(name, before):
        for at in reversed(range(before)):
            block = blocks[at]
            if not block:
                continue
            if name in block.binds or name in block.may_bind:
                pick(at)
                if name in block.binds:
                    return
            elif name in block.imports:
                imports[block.imports[name]] = at
                return
        if not hasattr(builtins, name):
            for at in range(before):
                for statement in blocks[at].star_imports if blocks[at] else []:
                    imports[statement] = at

    def is_touched(at):
        block = blocks[at]
        others = [blocks[other] for other in picked if other < at]
        return (
            block
            and any(
                block.needs & (other.binds | other.may_bind)
                or (block.binds | block.may_bind) & other.later
                for other in others
            )
            # Left out if it can't run anyway, such as one that only plots with matplotlib.
            and all(map(_can_import, block.modules))
        )

    while waiting:
        while waiting:
            before, uses = waiting.pop()
            for name in uses.needs:
                find_name(name, before)
            for at in range(before):
                if blocks[at] and blocks[at].writes & uses.reads:
                    pick(at)
        for at in range(len(blocks)):
            if at not in picked and is_touched(at):
                pick(at)
                break
    return sorted(picked), sorted(imports, key=imports.get)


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
    """Runs code after the earlier blocks it needs, whose own output, charts and files are dropped."""
    blocks = json.loads(earlier)
    picked, imports = _pick_earlier(code, blocks) if blocks else ([], [])
    ran = []
    failed = {"output": "", "charts": [], "files": []}
    for statement in imports:
        try:
            exec(statement, _namespace)
        except BaseException as thrown:
            return json.dumps({**failed, "error": _describe(thrown), "earlier": []})
    for at in picked:
        ran.append(at)
        _, error = await _execute(blocks[at])
        if error:
            return json.dumps({**failed, "error": error, "earlier": ran, "earlierFailed": True})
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
            "earlier": ran,
        }
    )
