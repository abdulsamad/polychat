# Which of a reply's runs that ended in an error have to run again in a saved report: those that
# changed something a later run uses before they stopped. Leaving one out gives a wrong number
# without an error, and keeping a try that only read the data makes a report that shows an error for
# nothing. RUNS has each run's code and whether it failed. `_Needs` is how Run decides what a block
# builds on (prelude.py).
import ast
import json

app = show_chart.__globals__
parse, Needs = app["_parse"], app["_Needs"]
SHOWS = {"print", "show_chart", "display"}


def get_root(node):
    while isinstance(node, (ast.Attribute, ast.Subscript, ast.Call)):
        node = node.func if isinstance(node, ast.Call) else node.value
    return node.id if isinstance(node, ast.Name) else None


def find_changed(tree):
    """Names that get a new value, or may hold something else afterwards."""
    nodes = list(ast.walk(tree))
    if any(isinstance(node, ast.keyword) and node.arg == "inplace" for node in nodes):
        return {node.id for node in nodes if isinstance(node, ast.Name)}
    changed = {node.name for node in nodes if isinstance(node, (ast.FunctionDef, ast.ClassDef))}
    for node in nodes:
        # rows.append(1) and np.random.seed(1): a call for what it does, not for what it gives.
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
            if get_root(node.value.func) not in SHOWS:
                changed |= {part.id for part in ast.walk(node) if isinstance(part, ast.Name)}
        elif isinstance(getattr(node, "ctx", None), (ast.Store, ast.Del)):
            changed.add(get_root(node))
    return changed - {None}


def is_needed(failed, later, modules):
    tree, rest = parse(failed), parse(later)
    if not tree or not rest:
        return bool(tree)
    changed, needs = find_changed(tree), Needs(rest)
    return bool(
        # A setting of a library reaches later code without a name of its own.
        (changed if "*" in modules else changed & modules)
        or changed & (needs.names | needs.called)
        or needs.called & app["READS_ANY_NAME"]
        or (app["MAKES_FILES"].search(failed) and needs.uses_files)
    )


def pick(runs):
    modules = {
        (alias.asname or alias.name).split(".")[0]
        for code, _ in runs
        for node in ast.walk(parse(code) or ast.Module([], []))
        if isinstance(node, (ast.Import, ast.ImportFrom))
        for alias in node.names
    }
    kept = []
    for at in reversed(range(len(runs))):
        code, failed = runs[at]
        if not failed or is_needed(code, "\n".join(runs[later][0] for later in kept), modules):
            kept.insert(0, at)
    return kept


print(json.dumps(pick(RUNS)))
