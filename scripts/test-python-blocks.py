"""Checks when a block runs after the earlier ones and when alone, without a browser:
    python3 -I scripts/test-python-blocks.py
"""

import pathlib
import sys
import types

# prelude.py runs inside Pyodide, but this check needs none of it.
code_module = types.ModuleType("pyodide.code")
code_module.eval_code_async = None
sys.modules.update({"pyodide": types.ModuleType("pyodide"), "pyodide.code": code_module})
root = pathlib.Path(__file__).resolve().parent.parent
source = root / "apps/client/app/utils/python/prelude.py"
prelude = {"__name__": "prelude"}
exec(compile(source.read_text(), str(source), "exec"), prelude)

# (what it checks, the block, the blocks before it, whether they run first)
CASES = [
    ('needs def', 'print(total(df))', ['import json\ndf=[1]', 'def total(x):\n    return sum(x)'], True),
    ('option 2 alone', 'import json\ndf=[2]\nprint(df)', ['import json\ndf=[1]\nprint(df)'], False),
    ('reassign', 'print(df)', ['df=[1]', 'df=df+[2]', 'df=[3]'], True),
    ('chain', 'print(df)', ['df=[1]', 'df=df+[2]'], True),
    ('self use before bind', 'df=df+[1]', ['df=[1]'], True),
    ('aug', 'n+=1', ['n=1'], True),
    ('mutate item', 'print(d)', ['d={}', "d['a']=1", 'print(d)', 'd.update(b=2)'], True),
    ('loop append', 'print(rows)', ['rows=[]', 'for i in range(3):\n    rows.append(i)'], True),
    ('user func mutates', 'print(rows)', ['rows=[]\ndef add(r): r.append(1)', 'add(rows)'], True),
    ('comp local', 'print([x for x in range(3)])', ['x=1'], False),
    ('comp free', 'print([x*k for x in range(3)])', ['k=1'], True),
    ('comp source same name', 'print([x for x in x])', ['x=[1]'], True),
    ('nested comp', 'y=[1]\nprint([[a*b*k for a in y] for b in y])', ['k=1', 'a=b=1'], True),
    ('comp before bind', 'z=[k for _ in range(2)]\nk=1', ['k=5'], True),
    ('func free later bound', 'def f():\n    return k\nk=1\nprint(f())', ['k=5'], False),
    ('func free', 'def f(a, *b, c=q, **d):\n    e=a\n    return e+k\nprint(f(1))', ['k=5', 'q=1', 'a=b=e=1'], True),
    ('recursion', 'def f(n):\n    return f(n-1)\n', ['def f(n): return 1'], False),
    ('lambda', 'g=lambda a: a+k', ['a=1', 'k=1'], True),
    ('class', 'class A(Base):\n    x=1\n    def m(self):\n        return self.x+k', ['class Base: pass', 'k=1', 'x=self=1'], True),
    ('with/except/match', "with open('f') as h:\n    print(h)\ntry:\n    pass\nexcept Exception as e:\n    print(e)", ['h=e=1'], False),
    ('fstring', "print(f'{total:.2f}')", ['total=1.5'], True),
    ('global', 'def f():\n    global n\n    n+=1\nf()', ['n=1'], True),
    ('method not a name', 'print(total)', ['total=1', 'class A:\n    def total(self): pass'], True),
    ('global binds', 'print(n)', ['n=0', 'def f():\n    global n\n    n=1\nf()'], True),
    ('await', 'await f()', ['async def f(): pass'], True),
    ('top await assign', 'print(r)', ['async def f(): return 1', 'r=await f()'], True),
    ('import only', 'print(np.pi)', ['import numpy as np'], True),
    ('dotted', 'print(os.path.sep)', ['import os.path'], True),
    ('matplotlib skipped', 'print(df)', ['df=[1]', 'import missing_library.pyplot as plt\nplt.plot(df)\nplt.show()'], True),
    ('syntax err earlier', 'print(a)', ['a=1', '>>> a\n1'], True),
    ('syntax err self', 'print(a', ['a=1'], False),
    ('same output file', "open('/output/r.csv','w').write('x')", ["open('/output/r.csv','w').write('y')"], False),
    ('file', "print(open('c.txt').read())", ["with open('c.txt','w') as f:\n    f.write('1')"], True),
    ('file kw mode', "print(open('c.txt').read())", ["open('c.txt', mode='w').write('1')"], True),
    ('read-only both', "open('n.csv')", ["open('n.csv')"], False),
    ('del', 'del a', ['a=1'], True),
    ('walrus', 'if (n:=3)>2: print(n)', ['n=1'], False),
    ('try fallback', 'for i in xs: print(i)', ['xs=[1]', 'i=1'], True),
    ('drop inplace', 'print(df)', ['df=1', 'df.dropna(inplace=True)', 'df.columns=[1]', "df.loc[0,'a']=2"], True),
    ('unrelated', "print('hi')", ['import time\ntime.sleep(100)'], False),
    ('func arg mutate stdlib', 'print(xs)', ['import random\nxs=[1]', 'random.shuffle(xs)'], True),
    ('nested func shares name', 'def outer():\n    def f(): return k\n    return f()', ['def f(): pass', 'k=1'], True),
    ('item changed in a loop', "print(sum(r['p'] for r in rows))", ["rows=[{'p':1}]", "for r in rows: r['p']*=2"], True),
    ('changed by a function', 'print(tasks)', ['tasks=[]\ndef add(t): tasks.append(t)', "add('milk')"], True),
    ('changed by a method in a print', 'print(acct.b)', ['class A: b=1\nacct=A()', 'print(acct.withdraw(30))'], True),
    ('changed through another name', "wb.save('r.xlsx')", ['wb=Workbook()\nws=wb.active', 'ws.append([1])'], True),
    ('changed for a function', 'print(price(1))', ['rate=1\ndef price(x): return x*rate', 'rate=2'], True),
    ('set after a function', 'print(f())', ['def f(): return K', 'K=5'], True),
    ('popped', 'print(stack)', ['stack=[1]', 'top=stack.pop()'], True),
    ('second name', 'print(a)', ['a=[1]', 'b=a\nb.append(4)'], True),
    ('appended file', "print(open('n.txt').read())", ["open('n.txt','w').write('1')", "open('n.txt','a').write('2')"], True),
    ('path object', "print(open('n.txt').read())", ["Path('n.txt').write_text('1')"], True),
    ('database', "sqlite3.connect('s.db')", ["sqlite3.connect('s.db')"], True),
    ('builtin as a variable', "print('Total:', sum)", ['sum=0'], True),
    ('builtin called', 'print(sum([1]))', ['sum=0'], False),
    ('maybe set', 'print(total)', ['total=0', 'if x: total=5'], True),
    ('set either way', 'print(total)', ['total=0', 'if 1: total=5\nelse: total=6'], True),
    ('loop name shared', 'print(df)', ['df=[1]\nfor i in df: print(i)', 'for i in range(3): print(i)'], True),
    ('shared import only', 'print(pd.DataFrame())', ["import pandas as pd\ndf=pd.read_csv('a.csv')", 'df.head()'], True),
    ('both read a file', "import pandas as pd\ndf=pd.read_csv('a.csv')\nprint(df)", ["import pandas as pd\ndf=pd.read_csv('a.csv')\nprint(df)"], False),
    ('import hidden in a function', 'print(df)', ['df=[1]', 'def plot(d):\n    import matplotlib'], True),
    ('own function named like a builtin', 'print(round(2.5))', ['def round(x): return 3'], True),
    ('name in a query', "print(len(df.query('p > @limit')))", ['df=1\nlimit=100', 'limit=50'], True),
    ('file named in a variable', "print(open('clean.csv').read())", ["OUT='clean.csv'\nopen(OUT,'w').write('1')"], True),
    ('attached file rewritten', "print(open('sales.csv').read())", ["path='./sales.csv'\nd.to_csv(path)"], True),
    ('try may not finish', 'try:\n    config=load()\nexcept OSError:\n    pass\nprint(config)', ['config={}'], True),
    ('method and function share a name', 'class Model:\n    def predict(self,x): return predict(x)', ['def predict(x): return x'], True),
    ('name hidden in another method', 'class A:\n    def a(self): limit=1\n    def b(self): return limit', ['limit=5'], True),
    ('class attribute from a global', 'class Config:\n    rate=rate', ['rate=1'], True),
    ('comprehension name reused', 'def f():\n    ys=[x for x in range(2)]\n    return x', ['x=1'], True),
    ('star import', 'print(sqrt(4))', ['from math import *'], True),
    ('chart after star import', "show_chart({'a':1})", ['from math import *'], False),
    ('mapping rest and walrus', "match d:\n    case {'a': a, **rest}: print(rest)\n    case _: pass", ['rest=1'], False),
    ('walrus in a comprehension', 'ys=[y:=x for x in range(2)]\nprint(y)', ['y=1'], False),
    ('option with its own import', 'import pandas as pd\ndf=pd.DataFrame()\ntry:\n    n=1\nexcept ValueError:\n    n=2\nprint(n)', ['import pandas as pd\ndf=pd.DataFrame()\nn=1'], False),
    ('folder made earlier', "open('reports/a.txt','w').write('1')", ["import os\nos.makedirs('reports')"], True),
    ('names looked up by text', "print('{name}'.format(**globals()))", ["name='x'"], True),
    ('pdf made earlier', "from pypdf import PdfReader\nprint(len(PdfReader('/output/a.pdf').pages))", ["from fpdf import FPDF\npdf=FPDF()\npdf.output('/output/a.pdf')"], True),
    ('same pdf made again', "from fpdf import FPDF\npdf=FPDF()\npdf.output('/output/a.pdf')", ["from fpdf import FPDF\npdf=FPDF()\npdf.output('/output/a.pdf')"], False),
    ('word file made earlier', "from docx import Document\nd=Document('a.docx')", ["from docx import Document\nd=Document()\nd.save('a.docx')"], True),
    ('picture of a chart', "img=chart_image({'a':1})", ['print(1)'], False),
    ("star import over a builtin", "print(pow(2, 3))", ["from math import *"], True),
]

failures = 0
for name, code, earlier, expected in CASES:
    if prelude["_needs_earlier"](code, earlier) != expected:
        failures += 1
        print(f"FAILED {name}: expected {'the earlier blocks to run' if expected else 'to run alone'}")
print(f"{len(CASES) - failures} of {len(CASES)} passed")
sys.exit(bool(failures))
