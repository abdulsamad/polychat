"""Checks which earlier code blocks the runner picks for a block, without a browser:
    python3 -I scripts/test-python-blocks.py
"""

import pathlib
import sys
import types

# prelude.py runs inside Pyodide, but choosing blocks needs none of it.
code_module = types.ModuleType("pyodide.code")
code_module.eval_code_async = None
sys.modules.update({"pyodide": types.ModuleType("pyodide"), "pyodide.code": code_module})
root = pathlib.Path(__file__).resolve().parent.parent
source = root / "apps/client/app/utils/python/prelude.py"
prelude = {"__name__": "prelude"}
exec(compile(source.read_text(), str(source), "exec"), prelude)

# (what it checks, the block, the blocks before it, which of them it needs)
CASES = [
 ('needs def', "print(total(df))", ["import json\ndf=[1]", "def total(x):\n    return sum(x)"], [0,1]),
 ('option 2 alone', "import json\ndf=[2]\nprint(df)", ["import json\ndf=[1]\nprint(df)"], []),
 ('reassign', "print(df)", ["df=[1]","df=df+[2]","df=[3]"], [2]),
 ('chain', "print(df)", ["df=[1]","df=df+[2]"], [0,1]),
 ('self use before bind', "df=df+[1]", ["df=[1]"], [0]),
 ('aug', "n+=1", ["n=1"], [0]),
 ('mutate item', "print(d)", ["d={}","d['a']=1","print(d)","d.update(b=2)"], [0,1,2,3]),
 ('loop append', "print(rows)", ["rows=[]","for i in range(3):\n    rows.append(i)"], [0,1]),
 ('user func mutates', "print(rows)", ["rows=[]\ndef add(r): r.append(1)","add(rows)"], [0,1]),
 ('comp local', "print([x for x in range(3)])", ["x=1"], []),
 ('comp free', "print([x*k for x in range(3)])", ["k=1"], [0]),
 ('comp source same name', "print([x for x in x])", ["x=[1]"], [0]),
 ('nested comp', "y=[1]\nprint([[a*b*k for a in y] for b in y])", ["k=1","a=b=1"], [0]),
 ('comp before bind', "z=[k for _ in range(2)]\nk=1", ["k=5"], [0]),
 ('func free later bound', "def f():\n    return k\nk=1\nprint(f())", ["k=5"], []),
 ('func free', "def f(a, *b, c=q, **d):\n    e=a\n    return e+k\nprint(f(1))", ["k=5","q=1","a=b=e=1"], [0,1]),
 ('recursion', "def f(n):\n    return f(n-1)\n", ["def f(n): return 1"], []),
 ('lambda', "g=lambda a: a+k", ["a=1","k=1"], [1]),
 ('class', "class A(Base):\n    x=1\n    def m(self):\n        return self.x+k", ["class Base: pass","k=1","x=self=1"], [0,1]),
 ('with/except/match', "with open('f') as h:\n    print(h)\ntry:\n    pass\nexcept Exception as e:\n    print(e)", ["h=e=1"], []),
 ('fstring', "print(f'{total:.2f}')", ["total=1.5"], [0]),
 ('global', "def f():\n    global n\n    n+=1\nf()", ["n=1"], [0]),
 ('method not a name', "print(total)", ["total=1","class A:\n    def total(self): pass"], [0]),
 ('global binds', "print(n)", ["n=0","def f():\n    global n\n    n=1\nf()"], [0,1]),
 ('await', "await f()", ["async def f(): pass"], [0]),
 ('top await assign', "print(r)", ["async def f(): return 1","r=await f()"], [0,1]),
 ('import only', "print(np.pi)", ["import numpy as np"], []),
 ('dotted', "print(os.path.sep)", ["import os.path"], []),
 ('matplotlib skipped', "print(df)", ["df=[1]","import missing_library.pyplot as plt\nplt.plot(df)\nplt.show()"], [0]),
 ('syntax err earlier', "print(a)", ["a=1",">>> a\n1"], [0]),
 ('syntax err self', "print(a", ["a=1"], []),
 ('same output file', "open('/output/r.csv','w').write('x')", ["open('/output/r.csv','w').write('y')"], []),
 ('file', "print(open('c.txt').read())", ["with open('c.txt','w') as f:\n    f.write('1')"], [0]),
 ('file kw mode', "print(open('c.txt').read())", ["open('c.txt', mode='w').write('1')"], [0]),
 ('read-only both', "open('n.csv')", ["open('n.csv')"], []),
 ('del', "del a", ["a=1"], [0]),
 ('walrus', "if (n:=3)>2: print(n)", ["n=1"], []),
 ('try fallback', "for i in xs: print(i)", ["xs=[1]","i=1"], [0]),
 ('drop inplace', "print(df)", ["df=1","df.dropna(inplace=True)","df.columns=[1]","df.loc[0,'a']=2"], [0,1,2,3]),
 ('unrelated', "print('hi')", ["import time\ntime.sleep(100)"], []),
 ('func arg mutate stdlib', "print(xs)", ["import random\nxs=[1]","random.shuffle(xs)"], [0,1]),
 ('nested func shares name', "def outer():\n    def f(): return k\n    return f()", ["def f(): pass","k=1"], [1]),
 ("item changed in a loop", "print(sum(r['p'] for r in rows))", ["rows=[{'p':1}]","for r in rows: r['p']*=2"], [0,1]),
 ("changed by a function", "print(tasks)", ["tasks=[]\ndef add(t): tasks.append(t)","add('milk')"], [0,1]),
 ("changed by a method in a print", "print(acct.b)", ["class A: b=1\nacct=A()","print(acct.withdraw(30))"], [0,1]),
 ("changed through another name", "wb.save('r.xlsx')", ["wb=Workbook()\nws=wb.active","ws.append([1])"], [0,1]),
 ("changed for a function", "print(price(1))", ["rate=1\ndef price(x): return x*rate","rate=2"], [0,1]),
 ("set after a function", "print(f())", ["def f(): return K","K=5"], [0,1]),
 ("popped", "print(stack)", ["stack=[1]","top=stack.pop()"], [0,1]),
 ("second name", "print(a)", ["a=[1]","b=a\nb.append(4)"], [0,1]),
 ("appended file", "print(open('n.txt').read())", ["open('n.txt','w').write('1')","open('n.txt','a').write('2')"], [0,1]),
 ("path object", "print(open('n.txt').read())", ["Path('n.txt').write_text('1')"], [0]),
 ("database", "sqlite3.connect('s.db')", ["sqlite3.connect('s.db')"], [0]),
 ("builtin as a variable", "print('Total:', sum)", ["sum=0"], [0]),
 ("builtin called", "print(sum([1]))", ["sum=0"], []),
 ("maybe set", "print(total)", ["total=0","if x: total=5"], [0,1]),
 ("set either way", "print(total)", ["total=0","if 1: total=5\nelse: total=6"], [1]),
 ("loop name shared", "print(df)", ["df=[1]\nfor i in df: print(i)","for i in range(3): print(i)"], [0]),
 ("shared import only", "print(pd.DataFrame())", ["import pandas as pd\ndf=pd.read_csv('a.csv')","df.head()"], []),
 ("both read a file", "df=pd.read_csv('a.csv')\nprint(df)", ["import pandas as pd\ndf=pd.read_csv('a.csv')\nprint(df)"], []),
]

# (the block, the blocks before it, the imports repeated for it)
IMPORTS = [
 ("print(pd.x)", ["import os, pandas as pd"], ["import pandas as pd"]),
 ("print(sqrt(4))", ["from math import *"], ["from math import *"]),
 ("print(p.sep)", ["from os import path as p"], ["from os import path as p"]),
]

failures = 0
for code, earlier, expected in IMPORTS:
    _, imports = prelude["_pick_earlier"](code, earlier)
    if imports != expected:
        failures += 1
        print(f"FAILED {code}: repeated {imports}, expected {expected}")
for name, code, earlier, expected in CASES:
    picked, _ = prelude["_pick_earlier"](code, earlier)
    if picked != expected:
        failures += 1
        print(f"FAILED {name}: picked {picked}, expected {expected}")
total = len(CASES) + len(IMPORTS)
print(f"{total - failures} of {total} passed")
sys.exit(bool(failures))
