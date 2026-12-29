// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifest from './files.json';
import {
  AVAILABLE_PYTHON,
  describeLibraries,
  findPythonLibraries,
  pythonFonts,
  pythonLibraries,
} from './libraries';

test('libraries are found by their imports', () => {
  const cases: [string, string[]][] = [
    ['import scipy', ['scipy']],
    ['import numpy as np, scipy.stats as st', ['scipy']],
    ['from scipy.optimize import minimize', ['scipy']],
    ['def f():\n    from sklearn.svm import SVC', ['scikit-learn']],
    ['import statsmodels.api as sm\nimport statsmodels.formula.api as smf', ['statsmodels']],
    ['from statsmodels.tsa.holtwinters import ExponentialSmoothing', ['statsmodels']],
    ['from patsy import dmatrices', ['statsmodels']],
    ['try: import sympy\nexcept ImportError: pass', ['sympy']],
    ['import math; import mpmath', ['sympy']],
    ['import importlib\nimportlib.import_module("scipy.signal")', ['scipy']],
    ['import joblib\r\nimport scipy\r\n', ['scipy', 'scikit-learn']],
    ['df.to_excel("a.xlsx")', ['openpyxl']],
    ['df = pd.read_parquet(name)', ['pyarrow']],
    ['import pyarrow as pa', ['pyarrow']],
    ['import numpy as np, \\\n    scipy', ['scipy']],
    ['from scipy \\\r\n  import stats', ['scipy']],
    ['"""Fit it."""\nimport sklearn  # "model', ['scikit-learn']],
    ["x = 'it\\'s'; import sympy", ['sympy']],
    ['importlib.import_module(name="scipy")', ['scipy']],
    ['# Data in C:\\data\\\nimport scipy', ['scipy']],
    ['x = """a \\""" b"""\nimport scipy\ny = """c"""', ['scipy']],
    ['importlib.import_module(\\\n    "scipy")', ['scipy']],
    ['from docx import Document\nfrom docx.shared import Pt', ['python-docx']],
    ['import pptx.util', ['python-pptx']],
    ['from fpdf import FPDF\nimport pypdf', ['fpdf2', 'pypdf']],
  ];
  for (const [code, expected] of cases) assert.deepEqual(findPythonLibraries(code), expected, code);
});

test('code that only mentions a library downloads nothing', () => {
  const cases = [
    'import pandas as pd',
    '# import scipy',
    'import math  # not scipy',
    'ols = 1  # statsmodels or patsy',
    'print("sklearn and sympy")',
    'scipy = 1',
    'import my_scipy, scipyx',
    'from tools import scipy_like',
    '# Step 1: import scipy',
    '# Requires: from sklearn import svm',
    '# note; import sympy',
    '"""\nimport sklearn\n"""',
    'print("next: import scipy")',
    '# __import__("scipy")',
    'doc = open("notes.docx")  # python-docx',
    'print("a pdf, fpdf or pptx")',
  ];
  for (const code of cases) assert.deepEqual(findPythonLibraries(code), [], code);
});

test('unclosed strings do not freeze the page', () => {
  const startedAt = performance.now();
  for (const start of ['"', '"""', "'", "'''", 'f("']) {
    findPythonLibraries(start + `\\${start.at(-1)}`.repeat(50_000));
  }
  for (const quotes of ["'''", '"""']) {
    findPythonLibraries(`${quotes}\n${`\\${quotes}\n`.repeat(20_000)}\\`);
  }
  assert.ok(performance.now() - startedAt < 1_000);
});

test('every library names files the app hosts, and each fits what the host allows', () => {
  const hosted = new Map(manifest.libraryFiles.map((file) => [file.name, file]));
  for (const { name } of pythonLibraries) {
    assert.ok(manifest.libraries[name].length);
    for (const file of manifest.libraries[name]) assert.ok(hosted.has(file), file);
  }
  for (const { name, size } of [...manifest.files, ...manifest.libraryFiles]) {
    assert.ok(size <= 25 * 1024 * 1024, name);
  }
});

test('a download names what it is for', () => {
  assert.equal(describeLibraries(['sympy', 'scipy']), 'SciPy and SymPy');
  assert.equal(
    describeLibraries(['sympy', 'scipy', 'scikit-learn']),
    'SciPy, scikit-learn, and SymPy'
  );
});

test('charts in files have the colors of the light theme', () => {
  const read = (path: string) => readFileSync(`apps/client/app/${path}`, 'utf8');
  const colors = [...read('app.css').matchAll(/--plot-[1-6]:\s*([^;]+);/g)].map(
    ([, color]) => color
  );
  const [, drawn] = /PLOT_COLORS = \[([^\]]+)\]/.exec(read('utils/python/chart-image.js'))!;
  assert.deepEqual(drawn.match(/#\w+/g), colors.slice(0, 6));
});

test('every font a PDF can ask for is hosted and has a name, and English needs none', () => {
  const documents = readFileSync('apps/client/app/utils/python/documents.py', 'utf8');
  const hosted = new Set(manifest.libraryFiles.map(({ name }) => name));
  const named = Object.keys(pythonFonts);
  const brought = manifest.libraries.fpdf2.filter((name) => name.endsWith('.ttf'));
  for (const name of named) {
    assert.ok(hosted.has(name), name);
    assert.ok(!brought.includes(name), name);
    assert.ok(documents.includes(`"${name}"`), name);
  }
  for (const [name] of documents.matchAll(/(?<=")[\w-]+\.ttf(?=")/g)) {
    assert.ok(named.includes(name) || brought.includes(name), name);
  }
});

test('models are told the version of pandas that is hosted', () => {
  const [, told] = /\bpandas (\d+)/.exec(AVAILABLE_PYTHON)!;
  const [, hosted] = /"pandas-(\d+)\./.exec(JSON.stringify(manifest))!;
  assert.equal(told, hosted);
});
