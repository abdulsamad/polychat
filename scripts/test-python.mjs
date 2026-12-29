// Runs the app's real Python runner in Chromium, Firefox and WebKit: checks its answers, and that
// code inside the sandbox can't reach the network, storage or the page. Playwright is not one of
// this repo's dependencies, so point it at a copy whose browsers are installed:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node scripts/test-python.mjs [browser...] [part...]
// The parts are core, loading, kept, fonts, saved-reports, name-matching and the libraries (scipy, scikit-learn,
// statsmodels, sympy, python-docx, python-pptx, fpdf2, pypdf and pyarrow). Without any, all run, one
// after another.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/serverless/package.json'));
const esbuild = require('esbuild');
const playwright = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const chosen = (all) => {
  const named = all.filter((name) => process.argv.includes(name));
  return named.length ? named : all;
};
const browsers = chosen(['chromium', 'firefox', 'webkit']);
const parts = chosen([
  'core',
  'loading',
  'kept',
  'fonts',
  'saved-reports',
  'name-matching',
  'scipy',
  'scikit-learn',
  'statsmodels',
  'sympy',
  'python-docx',
  'python-pptx',
  'fpdf2',
  'pypdf',
  'pyarrow',
]);

const manifest = JSON.parse(
  await readFile(join(root, 'apps/client/app/utils/python/files.json'), 'utf8')
);
const libraryFiles = new Set(manifest.libraryFiles.map(({ name }) => name));
const ownedFiles = new Set(Object.values(manifest.libraries).flat());
/** Those no library brings along. */
const pythonFonts = [...libraryFiles].filter((name) => !ownedFiles.has(name));

const { outputFiles } = await esbuild.build({
  stdin: {
    contents: `import { runPython, endPythonReply, setPythonChat } from './runner';
      import { describeResult } from './results';
      import { readDocument } from './document-text';
      import { readSpreadsheet } from './spreadsheet';
      import * as reportWatch from '../saved-reports/watch';
      Object.assign(window, { reportWatch, readDocument, readSpreadsheet, runPython, endPythonReply, setPythonChat, describeResult });`,
    resolveDir: join(root, 'apps/client/app/utils/python'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  // Only the workers that these checks don't start are found by it.
  logOverride: { 'empty-import-meta': 'silent' },
  tsconfig: join(root, 'apps/client/tsconfig.json'),
  plugins: [
    {
      name: 'raw',
      setup(build) {
        build.onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({
          path: join(resolveDir, path.replace(/\?raw$/, '')),
          namespace: 'raw',
        }));
        build.onLoad({ filter: /.*/, namespace: 'raw' }, async ({ path }) => ({
          contents: await readFile(path, 'utf8'),
          loader: 'text',
        }));
      },
    },
  ],
});

/** A site of its own for each check. `answer` can stand in for a Python file's normal answer. */
const serve = async () => {
  const site = { leaks: [], files: [], answer: undefined };
  const server = createServer(async ({ url }, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (url.startsWith('/leak')) {
      site.leaks.push(url);
      response.end('export default 1');
    } else if (url === '/app.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(outputFiles[0].contents);
    } else if (url.startsWith('/python/')) {
      const name = url.split('/').pop();
      site.files.push(name);
      const file = await readFile(join(root, 'apps/client/public', url)).catch(() => null);
      if (await site.answer?.(name, file, response)) return;
      response.statusCode = file ? 200 : 404;
      response.end(file);
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><script src="/app.js"></script>');
    }
  });
  await new Promise((resolve) => server.listen(0, 'localhost', resolve));
  return Object.assign(site, {
    origin: `http://localhost:${server.address().port}`,
    close: () => server.close(),
  });
};

const getEscapes = (origin) => ({
  fetch: `XMLHttpRequest && realFetch('${origin}/leak-fetch')`,
  xhr: `new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', '${origin}/leak-xhr'); x.onload = ok; x.onerror = no; x.send(); })`,
  import: `import('${origin}/leak-import.js')`,
  socket: `new Promise((ok, no) => { const s = new WebSocket('${origin.replace('http', 'ws')}/leak-socket'); s.onopen = ok; s.onerror = no; })`,
  events: `new Promise((ok, no) => { const s = new EventSource('${origin}/leak-events'); s.onopen = ok; s.onerror = no; })`,
  database: `new Promise((ok, no) => { const r = indexedDB.open('x'); r.onsuccess = ok; r.onerror = no; })`,
  // Safari gives the sandbox a cache of its own. It must hold neither the app's nor another chat's.
  appCache: `caches.has('app').then((has) => has || Promise.reject())`,
  otherChatCache: `caches.has('left-behind').then((has) => has || Promise.reject())`,
  worker: `new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(["fetch('${origin}/leak-worker').then(() => postMessage(1), () => postMessage(0))"]))); w.onmessage = ({ data }) => (data ? ok() : no()); w.onerror = no; })`,
  page: `Promise.resolve(self.parent.document.title)`,
});
const getEscapeCode = (escapes) => `
import json
from pyodide.code import run_js
found = await run_js('''(async () => {
  // The app swaps fetch for its own; the browser's is still on the prototype.
  const realFetch = Object.getPrototypeOf(Object.getPrototypeOf(self)).fetch?.bind(self) ?? WorkerGlobalScope.prototype.fetch.bind(self);
  const tries = { ${Object.entries(escapes)
    .map(([name, code]) => `${name}: async () => ${code}`)
    .join(', ')} };
  const results = await Promise.all(Object.entries(tries).map(async ([name, attempt]) => {
    const late = new Promise((_, no) => setTimeout(() => no('no answer'), 4000));
    return [name, await Promise.race([attempt(), late]).then(() => 'REACHED', () => 'blocked')];
  }));
  return JSON.stringify(Object.fromEntries(results));
})()''')
print(found)
`;

const csv = 'region,sales\nNorth,10\nSouth,5.5\nNorth,2\n';
const file = { name: 'sales.csv', dataUrl: `data:text/csv;base64,${btoa(csv)}` };

const DEADLINE_MS = +(process.env.DEADLINE ?? 150_000);

const testBrowser = async (name, part) => {
  let step = 'launching';
  const site = await serve();
  const browser = await playwright[name].launch();
  let deadline;
  const late = new Promise((_, reject) => {
    deadline = setTimeout(() => reject(new Error(`Still at: ${step}`)), DEADLINE_MS);
  });
  try {
    const startedAt = performance.now();
    const setStep = (next) => (step = next);
    const opened = await openPage(name, browser, site, setStep);
    const note = await Promise.race([checks[part](opened), late]);
    const seconds = Math.round((performance.now() - startedAt) / 1000);
    console.log(`${name} ${part}: passed in ${seconds} s. ${note}`);
  } finally {
    clearTimeout(deadline);
    await browser.close();
    site.close();
  }
};

const openPage = async (name, browser, site, setStep) => {
  const page = await browser.newPage();
  page.on(
    'console',
    (message) =>
      message.type() === 'error' && process.env.DEBUG && console.log(name, message.text())
  );
  await page.goto(site.origin);
  const end = (id) => page.evaluate((id) => window.endPythonReply(id), id);
  await page.evaluate(() => window.setPythonChat('chat'));
  const run = (code, options = {}) => {
    setStep(code.trim().slice(0, 60));
    return page.evaluate(
      async ({ code, options }) => {
        const started = performance.now();
        const phases = [];
        const result = await window.runPython({
          threadId: 'chat',
          files: [],
          ...options,
          code,
          onProgress: ({ phase, library, total }) => {
            const said = [phase, library, total].filter(Boolean).join(' ');
            if (phases.at(-1) !== said) phases.push(said);
          },
        });
        return { ...result, phases, ms: Math.round(performance.now() - started) };
      },
      { code, options: { replyId: 'reply', ...options } }
    );
  };
  const escapes = getEscapes(site.origin);
  const tryEscapes = async (options) => {
    site.leaks.length = 0;
    const found = JSON.parse((await run(getEscapeCode(escapes), options)).output);
    assert.deepEqual(
      found,
      Object.fromEntries(Object.keys(escapes).map((key) => [key, 'blocked']))
    );
    assert.deepEqual(site.leaks, []);
  };
  return { page, site, setStep, end, run, tryEscapes };
};

const checkCore = async ({ page, site, setStep, end, run: runIn, tryEscapes }) => {
  let replyId = 'reply';
  const run = (code, options) => runIn(code, { replyId, ...options });

  // Long enough to be called a download.
  site.answer = (name) =>
    /pandas/.test(name) && new Promise((resolve) => setTimeout(resolve, 1000, false));
  const first = await run(
    `import pandas as pd
d = pd.read_csv('sales.csv')
totals = d.groupby('region')['sales'].sum()
show_chart(totals, 'bar', title='Sales')
totals.to_csv('/output/totals.csv')
print(totals['North'])
totals`,
    { files: [file] }
  );
  assert.equal(first.error, undefined);
  assert.match(first.output, /^12\.0\n/);
  site.answer = undefined;
  assert.deepEqual(first.phases, ['starting', 'downloading 21420284', 'starting', 'running']);
  assert.deepEqual(first.charts, [
    {
      kind: 'bar',
      title: 'Sales',
      x: 'region',
      series: ['sales'],
      rows: [
        ['North', 12],
        ['South', 5.5],
      ],
    },
  ]);
  assert.equal(first.files[0].name, 'totals.csv');
  assert.equal(atob(first.files[0].base64), 'region,sales\nNorth,12.0\nSouth,5.5\n');

  const second = await run('d.shape');
  assert.deepEqual(
    [second.output, second.charts, second.files],
    ['(3, 2)\n', undefined, undefined]
  );
  await run('import builtins; builtins.sum = lambda values: 42');
  await end('reply');
  replyId = 'next';
  const next = await run('print(sum([1, 2])); print(d)');
  assert.equal(next.output, '3\n');
  assert.deepEqual(next.phases, ['starting', 'running']);
  assert.match(next.error, /^Traceback[^]*run-1\.py[^]*NameError/);
  assert.ok(!next.error.includes('_pyodide'), next.error);

  assert.match(
    (await run('import matplotlib')).error,
    /Only the standard library, numpy, pandas 3, .*pypdf and pyarrow .*are available/
  );
  for (const code of [
    'import urllib.request\nurllib.request.urlopen("https://example.com")',
    'import urllib.request\nurllib.request.urlopen("http://example.com")',
    'import pandas\npandas.read_csv("https://example.com/a.csv")',
    'from pyodide.http import open_url\nopen_url("https://example.com")',
  ]) {
    assert.match((await run(code)).error, /^This code can't use the internet/, code);
  }
  // What models write for an older pandas. The hint comes only with the mistake it is about.
  const table = "import pandas as pd\nd = pd.DataFrame({'who': ['a', 'a', 'b'], 'n': [1, 2, 3]})\n";
  const leftOut =
    /KeyError: 'who'\ngroupby\(\)\.apply\(\) in pandas 3 [^]*here 'who'[^]*group\.name instead, before filtering the group\.$/;
  for (const [code, expected] of [
    [
      'd.applymap(str)',
      /'applymap'[^]*\npandas 3 has no DataFrame\.applymap\. Use DataFrame\.map instead\.$/,
    ],
    ["d.groupby('who').apply(lambda g: g['who'].iat[0])", leftOut],
    [
      "d.groupby('who', as_index=False).apply(lambda g: g['who'].iat[0], include_groups=False)",
      leftOut,
    ],
    [
      "d.groupby(['who', 'n']).apply(lambda g: g[['who']])",
      /here 'who'[^]* It is a tuple here, [^]*grouped by\.$/,
    ],
    ["d.groupby('who').apply(lambda g: g['none'])", /KeyError: 'none'$/],
    ["d['none']", /KeyError: 'none'$/],
    // A number is not taken for part of another, and code can have such a class of its own.
    ['pd.DataFrame({0: [1], 1: [2]}).groupby(0).apply(lambda g: g[10])', /KeyError: 10$/],
    ['pd.DataFrame({0: [1], 1: [2]}).groupby(0).apply(lambda g: g[0])', /here 0,/],
    [
      "class DataFrameGroupBy:\n    def apply(self): return {}['who']\nDataFrameGroupBy().apply()",
      /KeyError: 'who'$/,
    ],
    ["{}['who']", /KeyError: 'who'$/],
  ]) {
    assert.match((await run(table + code)).error, expected, code);
  }
  assert.equal(
    (await run(`${table}print(d.groupby('who').apply(lambda g: f'{g.name}{len(g)}').tolist())`))
      .output,
    "['a2', 'b1']\n"
  );
  assert.match((await run('open("none.csv")')).error, /FileNotFoundError/);
  assert.match((await run('show_chart({"a": [1]}, "funnel")')).error, /kind must be one of/);
  assert.match(
    (await run('while True: print("x" * 1000)'.replace('while True', 'for _ in range(200)')))
      .output,
    /more characters not shown/
  );
  const dates = await run(`import pandas as pd
show_chart(pd.DataFrame({'day': pd.date_range('2026-01-01', periods=2), 'n': [1, None]}), 'line', 'day', 'n')`);
  assert.deepEqual(dates.charts[0].rows, [
    ['2026-01-01', 1],
    ['2026-01-02', null],
  ]);
  const excel = await run(`import pandas as pd
with pd.ExcelWriter('/output/book.xlsx') as book:
    pd.DataFrame({'day': pd.to_datetime(['2026-01-05']), 'sold': [3]}).to_excel(book, sheet_name='Q1', index=False)
back = pd.read_excel('/output/book.xlsx', sheet_name=None)
print(list(back), back['Q1']['sold'].sum(), back['Q1']['day'][0].date())`);
  assert.equal(excel.error, undefined);
  assert.equal(excel.output, "['Q1'] 3 2026-01-05\n");
  assert.deepEqual(excel.phases, ['starting', 'running']);
  assert.equal(excel.files[0].name, 'book.xlsx');
  assert.match(excel.files[0].mediaType, /spreadsheetml/);
  const load = `import pandas as pd
d = pd.read_csv('sales.csv')
print('loaded')
show_chart(d, 'bar', 'region')
d.to_csv('/output/copy.csv')`;
  const linked = (code, earlier) => run(code, { earlier });
  await run(`open('sales.csv', 'w').write(${JSON.stringify(csv)})`);
  const total = await linked(`print(d['double'].sum())`, [
    load,
    `d.info()\nother = 1`,
    `print(1 / 0)`,
    `d['double'] = d['sales'] * 2`,
  ]);
  assert.deepEqual(
    [total.output, total.earlier, total.charts, total.files, total.error],
    ['35.0\n', 4, undefined, undefined, undefined]
  );
  const imported = await linked('print(sqrt(16), pd.Series([1]).sum())', [
    'import pandas as pd\nfrom math import *\nprint(1 / 0)',
  ]);
  assert.deepEqual([imported.output, imported.earlier], ['4.0 1\n', 1]);
  assert.match(imported.earlierFailures[0].error, /ZeroDivisionError/);
  const alone = await linked('x = 2\nprint(x)', [load, 'x = 1']);
  assert.deepEqual([alone.output, alone.earlier], ['2\n', undefined]);
  const broken = await linked('print(rate)', ['rate = 1 / 0']);
  assert.match(broken.error, /NameError/);
  assert.match(broken.earlierFailures[0].error, /"run-\d+\.py"[^]*ZeroDivisionError/);
  const saved = await linked(`print(pd.read_excel('clean.xlsx')['n'][0])`, [
    `import pandas as pd\npd.DataFrame({'n': [7]}).to_excel('clean.xlsx')`,
  ]);
  assert.deepEqual([saved.output, saved.earlier], ['7\n', 1]);
  setStep('previewing a workbook');
  const preview = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return window.readSpreadsheet(bytes, 4_000);
  }, excel.files[0].base64);
  assert.match(preview.text, /^Sheet "Q1".*:\nday,sold\n2026-01-05,3$/);
  const big = await run(`open('/output/big.bin', 'wb').write(b'0' * 11_000_000); None`);
  assert.match(
    big.output,
    /\[big\.bin is [\d.]+ MB\. Files made in one reply can total 10 MB, so it wasn't handed over\./
  );
  const many = await run(`print('kept')
for at in range(25): open(f'/output/{at}.txt', 'w').write('x')`);
  assert.match(many.output, /^kept[^]*did not get the other 5/);
  assert.equal(many.files.length, 20);
  const charts = await run(`import pandas as pd
d = pd.DataFrame({'name': ['Tea', 'Milk', 'Rice'], 'sold': [1, 3, 2]})
show_chart(d.sort_values('sold', ascending=False))
show_chart(pd.DataFrame({'year': [2020, 2021], 'revenue': [5, 7]}), 'line')
show_chart(pd.DataFrame({'height': [1.6, 1.7], 'weight': [60, 70]}), 'scatter')
show_chart([3, 4], 'line')
show_chart(pd.DataFrame({'x': [0, 5e-324], 'y': [1, 2]}), 'line', 'x', 'y')`);
  assert.equal(charts.error, undefined);
  assert.deepEqual(
    charts.charts.map(({ x, series, rows }) => [x, ...series, rows[0][0], rows[1][0]]),
    [
      ['name', 'sold', 'Milk', 'Rice'],
      ['year', 'revenue', 2020, 2021],
      ['height', 'weight', 1.6, 1.7],
      ['index', 'value', 0, 1],
      ['x', 'y', 0, 0],
    ]
  );
  setStep('summing data up for charts');
  const summaries = await run(`import numpy as np, pandas as pd
random = np.random.default_rng(1)
d = pd.DataFrame({'price': random.gamma(3, 12, 200_000), 'shop': random.choice(['Web', 'Store'], 200_000)})
show_chart(d, 'histogram', 'price', unit='$', target={'Mean': d['price'].mean()})
show_chart(d, 'histogram', 'price', 'shop', bins=10)
show_chart(d, 'box', 'shop', 'price')
show_chart(pd.DataFrame({'v': [1, 2, 3, 4, 100, None]}), 'box', y='v')
show_chart(pd.DataFrame({'a': [1, 2, 3], 'b': [3, 2, 1], 'c': [5, 5, 5]}).corr(), 'heatmap')
show_chart([1, 1, 2, 5], 'histogram')`);
  assert.equal(summaries.error, undefined);
  const [prices, byShop, boxes, box, heatmap, whole] = summaries.charts;
  const countAll = ({ rows }) => rows.flatMap((row) => row.slice(2)).reduce((a, b) => a + b, 0);
  assert.deepEqual([countAll(prices), countAll(byShop), countAll(whole)], [200_000, 200_000, 4]);
  assert.deepEqual([prices.unit, prices.targets[0].label], ['$', 'Mean']);
  assert.deepEqual(byShop.series.toSorted(), ['Store', 'Web']);
  assert.ok(byShop.rows.length < 30 && boxes.outliers.length <= 300);
  assert.deepEqual(boxes.rows.map(([name]) => name).toSorted(), ['Store', 'Web']);
  assert.deepEqual(box.rows[0].slice(1), [5, 1, 1, 2, 3, 4, 4, 100]);
  assert.deepEqual(box.outliers, [[0, 100]]);
  assert.deepEqual(heatmap.rows, [
    ['a', 1, -1, null],
    ['b', -1, 1, null],
    ['c', null, null, null],
  ]);
  assert.deepEqual(whole.rows[0], [0.5, 1.5, 2]);

  const others = await run(`import pandas as pd
d = pd.DataFrame({'m': ['Jan', 'Feb'], 'a': [1, 3], 'b': [3, 1], 'lo': [0, 2], 'hi': [2, 4]})
for kind in ['barh', 'stacked', 'stacked100']:
    show_chart(d, kind, 'm', ['a', 'b'], x_title='Month', target=2)
show_chart(d, 'line', 'm', ['b', 'a'], low='lo', high='hi')`);
  assert.equal(others.error, undefined);
  assert.deepEqual(
    others.charts.map(({ kind, rows }) => [kind, rows[0].length]),
    [
      ['barh', 3],
      ['stacked', 3],
      ['stacked100', 3],
      ['line', 5],
    ]
  );
  assert.deepEqual(others.charts[3].band, { of: 1, low: 'lo', high: 'hi' });
  assert.equal(others.charts[0].xTitle, 'Month');
  const exact = await run(`import pandas as pd
show_chart(pd.DataFrame({'id': [2**53 + 1, 2**53 + 2], 'v': [1, 2]}), 'bar', 'id', 'v')
show_chart(pd.DataFrame({'g': [1, 1.0, 2], 'v': [1, 3, None]}), 'box', 'g', 'v')
show_chart({'a': 2**70})`);
  assert.equal(exact.error, undefined);
  assert.deepEqual(
    exact.charts.map(({ rows }) => rows.map(([label]) => label)),
    [['9007199254740993', '9007199254740994'], ['1'], ['a']]
  );
  const newer = await run(`import pandas as pd
m = pd.DataFrame({'month': ['Jan', 'Feb'], 'sales': [1200, 1500], 'growth': [None, 25], 'plan': [1000, 1600]})
show_chart(m, 'combo', 'month', 'sales', line='growth', line_unit='%', unit='$')
show_chart(m, 'combo', 'month', 'sales', line=['plan'], unit='$', line_unit='$', target=1300)
show_chart({'Start': 0.1, 'Up': 0.2, 'Half': None, 'Down': -0.05, 'End': 0.25}, 'waterfall', totals=['Start', 'Half', 'End'])
g = pd.DataFrame({'country': ['India', 'Chad'], 'gdp': [7, 1.5], 'life': [69, 54], 'people': [1400, None]})
show_chart(g, 'bubble', 'gdp', 'life', size='people')
show_chart(pd.DataFrame({'area': ['Food', None], 'item': ['Milk', 'Rent'], 'spent': [20, 900]}), 'treemap', 'item', 'spent', group='area')
show_chart(pd.DataFrame({'from': ['Pay', 'Budget'], 'to': ['Budget', 'Rent'], 'n': [100, 60]}), 'sankey', 'from', 'n', to='to')`);
  assert.equal(newer.error, undefined);
  const [combo, oneScale, steps, bubble, tiles, flows] = newer.charts;
  assert.deepEqual(
    [combo.series, combo.rows, combo.lines],
    [
      ['sales', 'growth'],
      [
        ['Jan', 1200, null],
        ['Feb', 1500, 25],
      ],
      { from: 1, unit: '%' },
    ]
  );
  assert.deepEqual([oneScale.lines, oneScale.targets.length], [{ from: 1 }, 1]);
  assert.deepEqual(
    [steps.totals, steps.rows[2]],
    [
      [0, 2, 4],
      ['Half', 0.3],
    ]
  );
  assert.deepEqual(
    [bubble.kind, bubble.size, bubble.text, bubble.rows],
    [
      'scatter',
      'people',
      'country',
      [
        [7, 69, 1400, 'India'],
        [1.5, 54, null, 'Chad'],
      ],
    ]
  );
  assert.deepEqual([tiles.text, tiles.rows[1]], ['area', ['Rent', 900, '']]);
  assert.deepEqual([flows.text, flows.rows[0]], ['to', ['Pay', 100, 'Budget']]);
  const pie = await run(`show_chart({'a': 5, 'b': None, 'c': 0}, 'donut')`);
  assert.deepEqual([pie.error, pie.charts[0].kind], [undefined, 'pie']);
  assert.deepEqual([pie.charts[0].x, pie.charts[0].series], ['Name', ['Amount']]);
  const allowed = await run(`show_chart({'a': 33.3, 'b': 33.3, 'c': 33.3}, 'pie', unit='%')
show_chart({'a': 45, 'b': 30}, 'treemap', unit='%')
show_chart({'m': ['a', 'b'], 'Balance change': [9, 12]}, 'waterfall', totals=[])
show_chart({'m': ['a', 'b'], 'Running costs': [9, 12]}, 'waterfall', totals=[])
show_chart({'Start': 12345678901.23, **{f'd{i}': 0.04 for i in range(10)}, 'End': None}, 'waterfall', totals=['Start', 'End'])
show_chart({'m': ['a', 'b'], 'Balance': [9, -12]}, 'waterfall', totals=['a'])`);
  assert.deepEqual([allowed.error, allowed.charts.length], [undefined, 6]);
  assert.equal(allowed.charts[4].rows.at(-1)[1], 12345678901.63);

  for (const [code, fix] of [
    [`show_chart({'a': 1}, 'combo')`, /needs line=/],
    [
      `show_chart({'m': ['x'], 'a': [5000], 'b': [3]}, 'combo', 'm', 'a', line='b')`,
      /'b' is far smaller than the bars.*line_unit="%"/,
    ],
    [
      `show_chart({'m': ['x'], 'a': [50], 'b': [30]}, 'combo', 'm', 'a', line='b', unit='$')`,
      /say what the line is measured in.*line_unit="%".*or line_unit="\$" if it is in \$ too/,
    ],
    [
      `show_chart({'m': ['x'], 'a': [5], 'b': [3]}, 'combo', 'm', 'a', line='b', line_unit='%', target=2)`,
      /two scales takes no target/,
    ],
    [`show_chart({'a': 1}, 'waterfall')`, /needs totals=/],
    [`show_chart({'a': 1}, 'waterfall', totals='b')`, /no row is named 'b'.*Rows: a/],
    [
      `show_chart({'a': 1000, 'b': 5, 'c': 1006}, 'waterfall', totals=['a', 'c'])`,
      /total 'c' is 1,006, but the rows before it come to 1,005/,
    ],
    [`show_chart({'a': 1, 'b': None}, 'waterfall', totals='a')`, /change 'b' has no value/],
    [
      `show_chart({'m': ['a', 'b'], 'Closing balance': [9, 12]}, 'waterfall', totals=[])`,
      /'Closing balance' reads like the balance after each\. Use \.diff\(\)/,
    ],
    [`show_chart({'x': [1], 'y': [2]}, 'bubble', 'x', 'y')`, /needs size=/],
    [`show_chart([1], 'bubble', size='n', label='a')`, /first column of text names the dots/],
    [`show_chart([1], 'bubble', size='n', group='a')`, /first column of text names the dots/],
    [
      `show_chart({'x': [1], 'y': [2], 'n': [-1]}, 'scatter', 'x', 'y', size='n')`,
      /negative numbers/,
    ],
    [`show_chart({'a': 1, 'b': -1}, 'pie')`, /no negative numbers\. Use kind "barh"/],
    [
      `show_chart({'a': 62, 'b': 48, 'c': 35}, 'pie', unit='%')`,
      /add up to 145%, not 100%, so they are not parts of one whole/,
    ],
    [
      `show_chart({'a': 45, 'b': 30}, 'pie', unit='%')`,
      /add up to 75%, not 100%, so a pie would show other numbers/,
    ],
    [`show_chart({'a': 0.6, 'b': 0.4}, 'treemap', unit='%')`, /Multiply these fractions by 100/],
    [`show_chart({'a': 0}, 'treemap')`, /needs a number above 0/],
    [
      `import pandas as pd
show_chart(pd.Series(1, index=range(30)), 'pie')`,
      /more than half of this pie would be Other/,
    ],
    [`show_chart({str(at): 1 for at in range(31)}, 'pie')`, /at most 30 rows fit in a pie/],
    [`show_chart({'a': ['x', 'x'], 'n': [1, 2]}, 'treemap')`, /two rows are named 'x'/],
    [`show_chart({'a': float('inf')}, 'pie')`, /1 value is infinite/],
    [
      `show_chart({'a': ['x'], 'b': ['y'], 'n': [1]}, 'sankey', 'a', 'n', target='b')`,
      /goes to with to=, not target=/,
    ],
    [
      `show_chart({'a': ['x', 'y'], 'b': ['y', 'x'], 'n': [1, 2]}, 'sankey', 'a', 'n', to='b')`,
      /round in a loop, but this one does: x > y > x/,
    ],
    [`show_chart([1], 'bar', size='a')`, /size is only for kind "scatter"/],
    [`show_chart([1], color='red')`, /no option 'color'\. The options are/],
    [`show_chart(list(range(2000)))`, /at most 1,000\). Group, resample/],
    [`show_chart(list(range(60)), 'barh')`, /nlargest/],
    [`show_chart([1, 2], 'heatmap')`, /df\.corr\(numeric_only=True\) or df\.pivot_table/],
    [`show_chart({'a': [1], 'b': [-1]}, 'stacked100')`, /Use kind "stacked"/],
    [`show_chart({'a': [1], 'b': [2]}, 'stacked100', target=0.65)`, /such as 65 for 65%/],
    [`show_chart({'a': [1], 'b': [2]}, 'stacked100', target=101)`, /percentage from 0 to 100/],
    [`show_chart([1, 2], 'bar', low='a', high='b')`, /with kind "line"/],
    [`show_chart([1, 2], bins=3)`, /bins is only for kind "histogram"/],
    [`show_chart([1, 2], x='nope')`, /no column 'nope'\. Columns:/],
    [
      `show_chart([1, float('inf'), -float('inf')], 'histogram')`,
      /2 values are infinite\. Replace/,
    ],
    [`show_chart({'a': ['p', 'q'], 'b': [1, float('inf')]}, x='a')`, /1 value is infinite/],
    [
      `show_chart({'g': [1, '1', 2], 'v': [1, 100, 5]}, 'box', 'g', 'v')`,
      /two different groups in 'g' read '1'\. .*astype\(str\)/,
    ],
    [
      `import datetime
show_chart({'g': [1, datetime.date(2026, 1, 1)], 'v': [1, 2]}, 'box', 'g', 'v')`,
      /'g' mixes values that have no order, such as dates and numbers/,
    ],
    [
      `import pandas as pd
show_chart(pd.DataFrame([['m', 1, 2]], columns=['m', 'a', 'a']))`,
      /two columns are named 'a'/,
    ],
  ]) {
    assert.match((await run(code)).error, fix, code);
  }

  const js = (code) => `from pyodide.code import run_js\nrun_js('''${code}''')`;
  for (const code of [
    'for (let at = 0; at < 1e5; at += 1) self.postMessage({ type: "running", id: "x" });',
    'self.postMessage({ type: "result", id: "x", json: "x".repeat(5e6), files: [] });',
  ]) {
    assert.match((await run(js(code))).error, /more than a run may/);
    assert.equal(await page.evaluate(() => frames.length), 0);
  }

  await page.evaluate(() => caches.open('app'));
  await tryEscapes({ replyId });
  await run(`from pyodide.code import run_js
await run_js("self.caches?.open('left-behind').then(() => 1, () => 0)")`);

  setStep('stopping a loop');
  const stopped = await page.evaluate(async () => {
    const controller = new AbortController();
    const attempt = window.runPython({
      threadId: 'chat',
      replyId: 'next',
      files: [],
      code: 'while True: pass',
      signal: controller.signal,
      onProgress: ({ phase }) => phase === 'running' && setTimeout(() => controller.abort(), 300),
    });
    return attempt.then(
      () => 'finished',
      ({ name }) => `${name}, frames: ${frames.length}`
    );
  });
  assert.equal(stopped, 'AbortError, frames: 0');
  await end('next');
  const other = await run('1 + 1', { threadId: 'other', replyId: 'other' });
  assert.equal(other.output, '2\n');
  await tryEscapes({ threadId: 'other', replyId: 'other' });
  await end('other');
  assert.equal(await page.evaluate(() => frames.length), 0);

  setStep('replies taking turns');
  const turns = await page.evaluate(async () => {
    const log = [];
    const start = (replyId, code, signal) =>
      window
        .runPython({
          replyId,
          files: [],
          code,
          signal,
          onProgress: ({ phase }) => log.push(`${replyId} ${phase}`),
        })
        .then(
          ({ output, error }) => output ?? error,
          ({ name, message }) => `${name}: ${message}`
        );
    const [a, b] = [start('a', 'mine = "a"; print(mine)'), start('b', 'mine = "b"; print(mine)')];
    const c = [start('c', 'mine = "c"; print(mine)'), start('c', 'print(mine * 2)')];
    const dropped = start('dropped', 'print(1)');
    const first = await Promise.all([a, b]);
    const framesWhileWaiting = frames.length;
    const second = await start('a', 'print(mine * 2)');
    window.endPythonReply('dropped');
    window.endPythonReply('a');
    const third = await Promise.all(c);
    window.endPythonReply('b');
    window.endPythonReply('c');
    return {
      answers: [...first, second, ...third, await dropped],
      framesWhileWaiting,
      framesAfter: frames.length,
      waited: ['a', 'b', 'c'].map((id) => log.includes(`${id} waiting`)),
      cStarted: log.indexOf('c starting') > log.lastIndexOf('a running'),
    };
  });
  assert.deepEqual(turns, {
    answers: ['a\n', 'b\n', 'aa\n', 'c\n', 'cc\n', 'Error: Python was closed.'],
    framesWhileWaiting: 2,
    framesAfter: 0,
    // b waits only while a, which asked first, opens its own.
    waited: [false, true, true],
    cStarted: true,
  });
  assert.deepEqual(
    site.files.filter((file) => libraryFiles.has(file) && !/xml|openpyxl/.test(file)),
    []
  );
  return `First run ${first.ms} ms, next ${second.ms} ms, restart ${other.ms} ms`;
};

const aesPdf =
  'JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMyAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL09ialN0bSAvTGVuZ3RoIDE5MiAvRmlsdGVyIC9GbGF0ZURlY29kZSAvTiAzIC9GaXJzdCAxNSA+PgpzdHJlYW0KSHs2XPlD7iHjiSv07G3pdAjthnGj6OCErxbbNGyBn8ScaA1+mBb9yzpP38Nk6XoghqKGm8KQABvPJJS/jJl0EFfIjG6nZTqo+V3tDQfc3ORGRSlRIwfa+XgeGxvvW5SCC8BDSri+xy3WtWsdk0WuwObOUmKs3FITZN5Zek/eMQWYNelg4oz6UtYAtbGtjbYsT8a51wmrgq4zV7vZEt8Dn8u2/0DeGA0i6S59AymGWD3III7a8Lj2qVIbm5xfPl1sZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8IC9MZW5ndGggODAgL0ZpbHRlciAvRmxhdGVEZWNvZGUgPj4Kc3RyZWFtCsxVtgF7t0ZWqFLMYlVEhwk05QW7Qm+Kp/ZT2EjjJIe6uwdyd//xNGsuMR1yPXKxHMPcPBi/bi1Thjkm96OnhZxXZGhQBzqhBae3yDI/1bETZW5kc3RyZWFtCmVuZG9iago3IDAgb2JqCjw8IC9DRiA8PCAvU3RkQ0YgPDwgL0F1dGhFdmVudCAvRG9jT3BlbiAvQ0ZNIC9BRVNWMyAvTGVuZ3RoIDMyID4+ID4+IC9GaWx0ZXIgL1N0YW5kYXJkIC9MZW5ndGggMjU2IC9PIDw5NTg2YTM1YWJjNTk3YmFmMTI5ZjEyY2VkYjFiNzJjYWI1NGNjYjkzNjQ0NDBhMGRlMzY2M2U2NjUzM2JjYmJkM2Y5NGU0MTMxOTA0ZWJlNjUyODNmNmMwYWRkM2FmZjE+IC9PRSA8ZDNkYTVkMWY5OTRiMDI5YjFjYzI4ZDM4ODQ4NDg4NGM3ZmFhMDkxNTczZTU1ODJjYTdiOWZiODZmZTA2YTM0Mj4gL1AgLTQgL1Blcm1zIDxkMThmNGY2YjM0YTA0YmZkOGIyODQ2ZWVkYWZjMGMyYT4gL1IgNiAvU3RtRiAvU3RkQ0YgL1N0ckYgL1N0ZENGIC9VIDxiNGY1ZTYwNmE4MGI0MjIzMDNmZTA5Y2JiOGMyYmM5YjhhZDNjYmZmNmRlODdlMmNlY2I3YmIwY2NmNmJkNjBmODI2MTdhODlhMDdjODUyNGFlY2Y5OGZjYTcxODMxMzM+IC9VRSA8YTI4MmUwNGMzMGNhYjAxYjU3NWI3YWJiYWNhOGY5YzVmY2Q0NjQxZDZkN2M3MGI2YWFjOGUyMDQ0MTdkY2IxNT4gL1YgNSA+PgplbmRvYmoKOCAwIG9iago8PCAvVHlwZSAvWFJlZiAvTGVuZ3RoIDQyIC9GaWx0ZXIgL0ZsYXRlRGVjb2RlIC9EZWNvZGVQYXJtcyA8PCAvQ29sdW1ucyA0IC9QcmVkaWN0b3IgMTIgPj4gL1cgWyAxIDIgMSBdIC9Sb290IDEgMCBSIC9TaXplIDkgL0lEIFs8OTZkYzgwNjlhZTgwMTQ2MjkyYjk1ZDEyMzVkMWMxODM+PDk2ZGM4MDY5YWU4MDE0NjI5MmI5NWQxMjM1ZDFjMTgzPl0gL0VuY3J5cHQgNyAwIFIgPj4Kc3RyZWFtCnicY2IAAiZGBn4GJgaGYhCrAcRiYIQQ/xmX/GNiYJwGFGNSZgAARWoEdwplbmRzdHJlYW0KZW5kb2JqCnN0YXJ0eHJlZgoxMTE5CiUlRU9GCg==';
// The PDFs that the pypdf checks open.
const makePdfs = `import io
from pypdf import PdfReader, PdfWriter
def write(change=lambda book: None):
    book = PdfWriter()
    book.add_blank_page(100, 300)
    change(book)
    out = io.BytesIO()
    book.write(out)
    return out.getvalue()
plain = write()
locked = write(lambda book: book.encrypt('open', algorithm='RC4-128'))
as_file = io.BytesIO
`;

// About 2 GB once read, in a file of under 100 KB.
const makeLargeParquet = `import numpy as np, pyarrow as pa, pyarrow.parquet as pq
lines = pa.DictionaryArray.from_arrays(np.zeros(9_000_000, 'int8'), ['a long line of a log ' * 10])
pq.write_table(pa.table({'line': lines, 'n': np.zeros(9_000_000)}), '/tmp/large.parquet', store_schema=False)
`;

const libraryChecks = {
  scipy: {
    code: `from scipy import integrate, optimize, stats
import pandas as pd
print(round(stats.ttest_ind([1, 2, 3, 4], [2, 3, 4, 9]).pvalue, 4))
print(round(optimize.minimize(lambda x: (x[0] - 3) ** 2, [0]).x[0], 3))
print(round(integrate.quad(lambda x: x * x, 0, 3)[0], 3))
print(round(pd.Series([1, 2, 3]).corr(pd.Series([1, 3, 2]), method='spearman'), 2))`,
    output: '0.2797\n3.0\n9.0\n0.5\n',
  },
  'scikit-learn': {
    code: `from sklearn.datasets import load_iris
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
import pandas
X, y = load_iris(return_X_y=True, as_frame=True)
a, b, c, d = train_test_split(X, y, random_state=0)
print(RandomForestClassifier(n_jobs=-1, random_state=0).fit(a, c).score(b, d) > 0.9)`,
    output: 'True\n',
    module: 'sklearn',
  },
  // The Longley regression has NIST's certified values, the Spector and Mazzeo logit is in Greene's
  // Econometric Analysis, and the SARIMAX model of USAccDeaths is in R's help for arima. The variance
  // inflation factors and the Holt-Winters numbers come from their equations in a program of our own.
  statsmodels: {
    code: `import time
import numpy as np
import pandas as pd
import statsmodels.api as sm
import statsmodels.formula.api as smf
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.tsa.holtwinters import ExponentialSmoothing
longley = sm.datasets.longley.load_pandas().data
X = sm.add_constant(longley.drop(columns='TOTEMP'))
arrays = sm.OLS(longley['TOTEMP'].values, X.values).fit()
formula = smf.ols('TOTEMP ~ GNPDEFL + GNP + UNEMP + ARMED + POP + YEAR', longley).fit()
print(np.allclose(arrays.params, formula.params))
print(formula.params.round(3).tolist(), round(formula.bse['YEAR'], 3), round(formula.rsquared, 6))
print(formula.conf_int().loc['YEAR'].round(2).tolist())
print([round(float(variance_inflation_factor(X.values, at)), 2) for at in range(1, 7)])
logit = smf.logit('GRADE ~ GPA + TUCE + PSI', sm.datasets.spector.load_pandas().data).fit(disp=0)
print(logit.params.round(3).tolist(), logit.bse.round(3).tolist(), logit.conf_int().loc['PSI'].round(2).tolist())
deaths = pd.Series([9007, 8106, 8928, 9137, 10017, 10826, 11317, 10744, 9713, 9938, 9161, 8927,
    7750, 6981, 8038, 8422, 8714, 9512, 10120, 9823, 8743, 9129, 8710, 8680, 8162, 7306, 8124, 7870,
    9387, 9556, 10093, 9620, 8285, 8466, 8160, 8034, 7717, 7461, 7767, 7925, 8623, 8945, 10078, 9179,
    8037, 8488, 7874, 8647, 7792, 6957, 7726, 8106, 8890, 9299, 10625, 9302, 8314, 8850, 8265, 8796,
    7836, 6892, 7791, 8192, 9115, 9434, 10484, 9827, 9110, 9070, 8633, 9240]) / 1000
deaths.index = pd.to_datetime([f'{1973 + at // 12}-{at % 12 + 1:02}-01' for at in range(72)])
started = time.perf_counter()
sarimax = sm.tsa.SARIMAX(deaths, order=(0, 1, 1), seasonal_order=(0, 1, 1, 12)).fit(disp=0)
forecast = sarimax.get_forecast(12)
print(sarimax.params.round(2).tolist()[:2], len(forecast.conf_int()))
print(forecast.predicted_mean.round(2).tolist()[:6], forecast.se_mean.round(2).tolist()[:6])
smoothing = ExponentialSmoothing(deaths, trend='add', seasonal='add', seasonal_periods=12)
print(smoothing.fit().forecast(12).round(2).tolist())
known = ExponentialSmoothing(deaths, trend='add', seasonal='add', seasonal_periods=12,
    initialization_method='known', initial_level=9, initial_trend=-0.01,
    initial_seasonal=[-0.8, -1.5, -0.7, -0.5, 0.3, 0.6, 1.7, 0.9, -0.05, 0.2, -0.2, 0.05])
known = known.fit(smoothing_level=0.4, smoothing_trend=0.1, smoothing_seasonal=0.3, optimized=False)
print(known.forecast(12).round(3).tolist())
season = [0.92, 0.85, 0.93, 0.95, 1.03, 1.06, 1.17, 1.09, 0.995, 1.02, 0.98, 1.005]
damped = ExponentialSmoothing(deaths, trend='mul', damped_trend=True, seasonal='mul', seasonal_periods=12,
    initialization_method='known', initial_level=9, initial_trend=1.01, initial_seasonal=season)
damped = damped.fit(smoothing_level=0.4, smoothing_trend=0.1, smoothing_seasonal=0.3, damping_trend=0.9, optimized=False)
print(damped.forecast(12).round(3).tolist())
print(time.perf_counter() - started < 20)`,
    output: `True
[-3482258.635, 15.062, -0.036, -2.02, -1.033, -0.051, 1829.151] 455.478 0.995479
[798.79, 2859.52]
[135.53, 1788.51, 33.62, 3.59, 399.15, 758.98]
[-13.021, 2.826, 0.095, 2.379] [4.931, 1.263, 0.142, 1.065] [0.29, 4.47]
[-0.43, -0.55] 12
[8.34, 7.53, 8.31, 8.62, 9.49, 9.86] [0.32, 0.36, 0.41, 0.44, 0.48, 0.51]
[8.3, 7.54, 8.32, 8.53, 9.38, 9.85, 10.71, 10.0, 8.96, 9.25, 8.72, 8.98]
[8.363, 7.634, 8.47, 8.778, 9.65, 10.041, 11.088, 10.276, 9.343, 9.601, 9.16, 9.624]
[8.335, 7.579, 8.47, 8.792, 9.697, 10.068, 11.126, 10.198, 9.163, 9.404, 8.913, 9.387]
True
`,
    mistakes: [
      [
        `from statsmodels.tsa.seasonal import seasonal_decompose
seasonal_decompose(deaths).plot()`,
        /No module named 'matplotlib'.*use show_chart/,
      ],
      ['sm.qqplot(formula.resid)', /No module named 'matplotlib'.*use show_chart/],
      [
        'smf.ols("TOTEMP ~ price", longley)',
        /NameError: name 'price' is not defined\n +TOTEMP ~ price/,
      ],
      ['sm.datasets.get_rdataset("mtcars")', /^This code can't use the internet/],
      ['sm.tsa.x13_arima_analysis(deaths)', /^X-13 is a separate program that can't run here/],
    ],
    remarks: [
      [
        `from statsmodels.tsa.seasonal import seasonal_decompose, STL
season = np.array([5, 3, 1, 0, -2, -4, -6, -3, -1, 1, 2, 4])
made = pd.Series(100 + 2.0 * np.arange(48) + np.tile(season, 4), index=deaths.index[:48])
print(np.allclose(seasonal_decompose(made).seasonal[:12], season), np.allclose(STL(made).fit().trend[:3], [100, 102, 104]))`,
        /^True True\n$/,
      ],
      ['print(max(map(len, str(formula.summary()).splitlines()[:24])))', /^78\n$/],
      // Warnings that matter stay, but one that a fit repeats at every step is said once.
      [
        'x = np.arange(12)\nsm.Logit(x > 5, sm.add_constant(x)).fit(disp=0); None',
        /^(?!(?:[^]*PerfectSeparationWarning: ){2})[^]*PerfectSeparationWarning: Perfect separation/,
      ],
      [
        'sm.tsa.SARIMAX(deaths.drop(deaths.index[5])).fit(disp=0); None',
        /ValueWarning: A date index has been provided, but it has no associated frequency/,
      ],
    ],
  },
  sympy: {
    code: `import sympy
from mpmath import mp
x = sympy.symbols('x')
print(sympy.solve(x**2 - 5*x + 6), sympy.integrate(x * sympy.cos(x), x), mp.sqrt(16))`,
    output: '[2, 3] x*sin(x) + cos(x) 4.0\n',
  },
  'python-docx': {
    code: `from docx import Document
from docx.shared import Inches
doc = Document()
doc.add_heading('Sales \u2013 \u092c\u093f\u0915\u094d\u0930\u0940', 0)
table = doc.add_table(rows=1, cols=2, style='Table Grid')
table.rows[0].cells[0].text = 'North'
kinds = 'bar barh stacked stacked100 line area scatter histogram pie'.split()
data = {'Jan': [1, 2, 4], 'Feb': [3, 1, 2]}
for kind in kinds:
    doc.add_picture(chart_image(data if kind.startswith('stacked') else data['Jan'], kind, title=kind))
doc.save('/output/Sales report.docx')
back = Document('/output/Sales report.docx')
print(back.paragraphs[0].text, back.tables[0].cell(0, 0).text)
print(len(back.inline_shapes), {round(shape.width / Inches(1), 2) for shape in back.inline_shapes})`,
    output: 'Sales \u2013 \u092c\u093f\u0915\u094d\u0930\u0940 North\n9 {6.0}\n',
    module: 'docx',
    file: ['Sales report.docx', /wordprocessingml\.document$/],
    change: `doc = Document('Sales report.docx')
run = doc.paragraphs[0].runs[0]
run.text = run.text.replace('Sales', 'Orders')
run.italic = True
doc.save('/output/Orders report.docx')`,
    changed: ['Orders report.docx', /^# Orders \u2013 [^]*\n\n\[9 pictures\]$/],
    mistakes: [
      [
        `import zipfile
with zipfile.ZipFile('bomb.docx', 'w', zipfile.ZIP_DEFLATED) as book:
    book.writestr('[Content_Types].xml', '')
    with book.open('word/document.xml', 'w') as part:
        for _ in range(60): part.write(b' ' * 1024 * 1024)
Document('bomb.docx')`,
        /unpacks to 60 MB, too much to open here/,
      ],
      ['import python_docx', /No module named 'python_docx'\. Only .*python-docx \(import docx\)/],
      [
        'from docx import Document\nDocument().save("/mnt/data/a.docx")',
        /There is no folder '\/mnt\/data'.*the user go in \/output/,
      ],
      ['chart_image({"a": 1}, "box")', /a box chart can't be put in a file\. Use kind "bar"/],
      ['chart_image({"a": 1}, "heatmap")', /Use a table instead/],
      ['chart_image({"a": 1}, "funnel")', /^Traceback[^]*chart_image: kind must be one of/],
      ['chart_image({f"n{at}": at for at in range(45)}, "barh")', /too tall for a page/],
      [
        `from pyodide.code import run_js
run_js("self.kept = self.OffscreenCanvas; self.OffscreenCanvas = undefined; 1")
try:
    chart_image({"a": 1})
finally:
    run_js("self.OffscreenCanvas = self.kept; 1")`,
        /this browser can't draw charts for files .*Put a table/,
      ],
    ],
    remarks: [
      // What the last of these errors suggests has to fit.
      [
        `import pandas as pd
for bars, series in ((30, 1), (10, 6)):
    data = pd.DataFrame({f's{at}': range(bars) for at in range(series)})
    chart_image(data, 'barh', title='Sales', unit='$')
print('both fit')`,
        /^both fit\n$/,
      ],
      // A word for each of these would be more than a result may hold.
      [
        `for at in range(400):
    open(f'certificate for a person with a rather long name {at}.docx', 'w').close()
print('made')`,
        /^made\n\[certificate .*\.docx and 399 more were saved outside \/output, so .* them\.\]$/,
      ],
      // Something else under a library's name must not take Python down in the next run.
      ['import sys, types; sys.modules["fpdf"] = types.ModuleType("fpdf"); print(1)', /^1\n$/],
      ['print(2)', /^2\n$/],
    ],
  },
  'python-pptx': {
    code: `from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches
deck = Presentation()
for at in range(5):
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = f'Slide {at + 1}'
data = CategoryChartData()
data.categories = ['Q1', 'Q2']
data.add_series('Sales', (1, 2.5))
slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(2), Inches(8), Inches(4), data)
slide.shapes.add_picture(chart_image({'a': 1}), Inches(1), Inches(2), width=Inches(2))
deck.save('/output/deck.pptx')
back = Presentation('/output/deck.pptx')
chart = next(shape.chart for shape in back.slides[4].shapes if shape.has_chart)
book = chart.part.chart_workbook.xlsx_part.blob
print(len(back.slides), list(chart.plots[0].categories), list(chart.series[0].values), book[:2])`,
    output: "5 ['Q1', 'Q2'] [1.0, 2.5] b'PK'\n",
    module: 'pptx',
    file: ['deck.pptx', /presentationml\.presentation$/],
    change: `deck = Presentation('deck.pptx')
deck.slides[1].shapes.title.text_frame.paragraphs[0].runs[0].text = 'Plan'
deck.slides[1].notes_slide.notes_text_frame.text = 'Say hello'
deck.save('/output/deck 2.pptx')`,
    changed: [
      'deck 2.pptx',
      /^## Slide 1: Slide 1\n\n## Slide 2: Plan\n\nSpeaker notes: Say hello\n[^]*\[Bar chart\]\n\| {2}\| Sales \|[^]*\| Q2 \| 2\.5 \|/,
    ],
    remarks: [
      ['import pandas; print(pandas.get_option("io.excel.xlsx.writer"))', /^openpyxl/],
      [
        `deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.333), Inches(5.625)
slide = deck.slides.add_slide(deck.slide_layouts[1])
for box in slide.placeholders:
    print(round((box.left * 2 + box.width) / deck.slide_width, 2), box.top + box.height < deck.slide_height)`,
        /^1\.0 True\n1\.0 True\n$/,
      ],
    ],
  },
  fpdf2: {
    code: `from fpdf import FPDF
pdf = FPDF()
pdf.add_page()
for style in ('', 'B', 'I', 'BI'):
    pdf.set_font('Arial', style, 12)
    pdf.cell(0, 8, 'Total \u2013 \u20ac5 \u2022 \u0141\u00f3d\u017a \u041f\u0440\u0438\u0432\u0435\u0442', new_x='LMARGIN', new_y='NEXT')
pdf.multi_cell(0, 8, '\u0928\u092e\u0938\u094d\u0924\u0947 \u0645\u0631\u062d\u0628\u0627')
print(sorted(pdf.fonts), pdf.text_shaping is not None)
print(round(pdf.image(chart_image({'a': 1})).rendered_width) <= round(pdf.epw))
pdf.output('/output/invoice.pdf')
print(open('/output/invoice.pdf', 'rb').read(5))`,
    output:
      "['fallbacknotosans', 'fallbacknotosansarabic', 'fallbacknotosansarabicB', 'fallbacknotosansdevanagari', 'fallbacknotosansdevanagariB', 'helvetica', 'helveticaB', 'helveticaBI', 'helveticaI'] True\nTrue\nb'%PDF-'\n",
    module: 'fpdf',
    file: ['invoice.pdf', /^application\/pdf$/],
    mistakes: [
      ['import fpdf2', /No module named 'fpdf2'\. Only .*fpdf2 \(import fpdf\)/],
      [
        'pdf = FPDF(); pdf.add_page(); pdf.set_font("Helvetica", size=12); pdf.cell(0, 8, "\u0e01 \u05d0")',
        /PDF: no font here has \u05d0 \u0e01\. .*make a Word file with python-docx/,
      ],
      [
        'pdf = FPDF(); pdf.add_page(); pdf.set_font("Times", size=12); pdf.cell(0, 8, "\u2013")',
        /use set_font\("Helvetica"\)/,
      ],
      [
        'pdf = FPDF(); pdf.add_page(); pdf.set_font("Arial", size=12); pdf.text(9, 9, "\u0928\u092e")',
        /text\(\) writes only European languages/,
      ],
    ],
    remarks: [
      [
        'pdf.add_font("Deja", "", "/usr/share/Deja.ttf", uni=True); pdf.set_font("Deja", size=9)',
        /^\[There is no font file \/usr\/share\/Deja\.ttf, so deja is Noto Sans\.\]/,
      ],
      [
        'pdf.set_font("Arial", size=9); pdf.cell(0, 8, txt="Old names", ln=True); print(1)',
        /^1\n$/,
      ],
      ['with pdf.table() as table: table.row(["a"])\nprint(table._text_align)', /^LEFT\n$/],
      ['pdf.output("lost.pdf"); None', /^\[lost\.pdf was saved outside \/output, so .* it\.\]$/],
      [
        `letter = FPDF(format='Letter')
letter.add_page()
letter.set_font('Helvetica', size=9)
picture = chart_image({f'Name {at}': at for at in range(33)}, 'barh', title='Sales')
size = letter.image(picture, w=letter.epw)
print(size.rendered_height <= letter.eph, size.rendered_width < letter.epw)`,
        /^True True\n$/,
      ],
      ['letter.text(10, 20, txt="Its older name"); print("written")', /^written\n$/],
      [
        `import fpdf.fonts
hb, shape, calls = fpdf.fonts.hb, fpdf.fonts.hb.shape, []
hb.shape = lambda *args: (calls.append(1), shape(*args))
letter.multi_cell(0, 5, '\u0928\u092e\u0938\u094d\u0924\u0947 \u0926\u0941\u0928\u093f\u092f\u093e ' * 100)
hb.shape = shape
print(len(calls) < 1000 or len(calls))`,
        /^True\n$/,
      ],
      [
        `letter.cell(0, 8, '\u0928\u092e')
letter.set_fallback_fonts([])
letter.cell(0, 8, '\u0928\u092e')
print('fallbacknotosansdevanagari' in letter._fallback_font_ids)`,
        /^True\n$/,
      ],
      [
        // English after a title in Hindi or Arabic needs its own font set again, or it is not drawn.
        `for title in ('\u0928\u092e', '\u0645\u0631'):
    page = FPDF()
    page.add_page()
    page.set_font('Helvetica', size=12)
    for line in (title, 'Sales', 'Total'):
        page.cell(0, 8, line, new_x='LMARGIN', new_y='NEXT')
    text = bytes(page.pages[1].contents)
    print(text.rfind(f'/F{page.current_font.i} '.encode()) > text.find(b'Tj'))`,
        /^True\nTrue\n$/,
      ],
    ],
  },
  pypdf: {
    code: `from pypdf import PdfReader, PdfWriter
book = PdfWriter()
for width in (100, 200):
    book.add_blank_page(width, 300)
book.write('/output/pages.pdf')
print([int(page.mediabox.width) for page in PdfReader('/output/pages.pdf').pages])`,
    output: '[100, 200]\n',
    file: ['pages.pdf', /^application\/pdf$/],
    remarks: [
      [
        `print(repr(PdfReader(as_file(plain)).pages[0].extract_text()), len(PdfReader(as_file(locked), password='open').pages))`,
        /^'' 1\n$/,
      ],
      // Faults it works around are not told, as they could fill the output.
      ["print(len(PdfReader(as_file(b'junk' + plain)).pages))", /^1\n$/],
    ],
    mistakes: [
      [
        `${makePdfs}len(PdfReader(as_file(locked)).pages)`,
        /^This PDF has a password or other protection/,
      ],
      ["PdfReader(as_file(locked), password='no')", /^This PDF has a password or other protection/],
      [
        // Protected with AES, but without a password, so other apps open it.
        `import base64\nPdfReader(as_file(base64.b64decode('${aesPdf}')))`,
        /^This PDF has a password or other protection/,
      ],
      ['PdfReader(as_file(plain[:200]))', /^This PDF looks damaged\./],
      // The code's faults, not the file's.
      ["PdfReader(as_file(plain)).decrypt('')", /Not encrypted file$/],
      ["from pypdf import PageRange\nPageRange('1-3')", /ParseError/],
      [
        "book = PdfWriter(clone_from=as_file(plain))\nbook.encrypt('a', algorithm='AES-256')",
        /^AES protection isn't available here\./,
      ],
      [
        'from pypdf.errors import LimitReachedError\nraise LimitReachedError("x")',
        /^This PDF, or a page of it, is too complex/,
      ],
    ],
  },
  pyarrow: {
    // Without an import of pyarrow, as models write it.
    code: `import pandas as pd
sales = pd.DataFrame({
    'id': [2**53 + 1, 2, 3], 'shop': ['Oslo', None, ''], 'open': [True, False, True],
    'at': pd.to_datetime(['2024-01-01 09:30', None, '2024-03-01 10:00']), 'size': pd.Categorical(['S', 'M', 'S']),
    'tags': [['a'], [], None],
})
for packing in ('snappy', 'zstd', 'gzip', 'brotli', 'lz4', None):
    sales.to_parquet('/tmp/sales.parquet', compression=packing)
    assert pd.read_parquet('/tmp/sales.parquet').drop(columns='tags').equals(sales.drop(columns='tags'))
sales.to_parquet('/output/sales.parquet')
back = pd.read_parquet('/output/sales.parquet')
print(back['id'][0], back.dtypes.astype(str).tolist(), back.isna().sum().tolist())`,
    output:
      "9007199254740993 ['int64', 'str', 'bool', 'datetime64[us]', 'category', 'object'] [0, 1, 0, 1, 0, 1]\n",
    file: ['sales.parquet', /^application\/vnd\.apache\.parquet$/],
    remarks: [
      // Text stays as it is without pyarrow, so nothing else in a run changes.
      [`print(back['shop'].dtype.storage, pd.Series(['a']).dtype.storage)`, /^python python\n$/],
      [
        `import pyarrow as pa, pyarrow.parquet as pq\nprint(pq.read_table('/output/sales.parquet').num_rows)`,
        /^3\n$/,
      ],
      [
        `print(pd.read_parquet('/output/sales.parquet', columns=['id'], filters=[('id', '>', 2)]).shape)`,
        /^\(2, 1\)\n$/,
      ],
      [
        `sales.drop(columns='tags').to_parquet('/tmp/parts', partition_cols=['size'])\nprint(pd.read_parquet('/tmp/parts').shape)`,
        /^\(3, 5\)\n$/,
      ],
      // As Polars writes its categories.
      [
        `size = pa.DictionaryArray.from_arrays(pa.array([1, 0, None], pa.uint32()), ['S', 'M'])
pq.write_table(pa.table({'size': size}), '/tmp/polars.parquet')
print(pd.read_parquet('/tmp/polars.parquet')['size'].tolist())`,
        /^\['M', 'S', nan\]\n$/,
      ],
      [
        `${makeLargeParquet}print(pd.read_parquet('/tmp/large.parquet', columns=['n']).shape)`,
        /^\(9000000, 1\)\n$/,
      ],
      // Each way to read a whole table looks at its size, and a filter that leaves little is fine.
      [
        `${makeLargeParquet}import pyarrow.dataset as ds
name = '/tmp/large.parquet'
for read in (
    lambda: pd.read_parquet([name, '/output/sales.parquet']),
    lambda: pd.read_parquet(name, filters=[('n', '==', 0)]),
    lambda: pq.ParquetFile(name).read(),
    lambda: pq.ParquetDataset(name).read(),
    lambda: ds.dataset(name).to_table(),
    lambda: pd.read_parquet(name, filters=[('n', '>', 0)]),
    lambda: sum(batch.num_rows for batch in pq.ParquetFile(name).iter_batches(columns=['n'])),
):
    try:
        found = read()
        print(getattr(found, 'shape', found))
    except ValueError as error:
        print(str(error).split(' is too large')[0])`,
        /^The data in these files\n(?:large\.parquet\n){4}\(0, 2\)\n9000000\n$/,
      ],
      // By the width of its type: 100 columns of yes and no take 100 MB.
      [
        `yes = pa.array(np.zeros(1_000_000, '?'))
pq.write_table(pa.table({f'c{at}': yes for at in range(100)}), '/tmp/wide.parquet')
print(pd.read_parquet('/tmp/wide.parquet').shape)`,
        /^\(1000000, 100\)\n$/,
      ],
      [
        `pd.DataFrame({'a': [1, 2]}).to_parquet('/tmp/one.parquet')
pd.DataFrame({'a': [3]}).to_parquet('/tmp/two.parquet')
print(pd.read_parquet(['/tmp/one.parquet', '/tmp/two.parquet'])['a'].tolist())`,
        /^\[1, 2, 3\]\n$/,
      ],
      // Set up once, however many runs there were, or each would look at the size once more.
      [
        `print(hasattr(pq.read_table, '__wrapped__'), hasattr(pq.read_table.__wrapped__, '__wrapped__'))`,
        /^True False\n$/,
      ],
      [
        `import datetime, pyarrow.compute as pc
at = pa.array([datetime.datetime(2024, 7, 1)], pa.timestamp('us', tz='Europe/Berlin'))
print(pc.hour(at).to_pylist())`,
        /^\[2\]\n$/,
      ],
    ],
    mistakes: [
      [
        `pd.DataFrame({'a': [1]}).to_csv('/tmp/no.parquet')\npd.read_parquet('/tmp/no.parquet')`,
        /^This isn't a Parquet file/,
      ],
      [
        `${makeLargeParquet}pd.read_parquet('/tmp/large.parquet')`,
        /^large\.parquet is too large to read whole here\. Ask for only[^]*columns=\[/,
      ],
      // A list of 50 million numbers in 2 KB.
      [
        `import numpy as np, pyarrow as pa, pyarrow.parquet as pq
parts = pa.array(np.arange(0, 1001, dtype='int32') * 50_000)
pq.write_table(pa.table({'v': pa.ListArray.from_arrays(parts, np.zeros(50_000_000))}), '/tmp/nested.parquet')
pd.read_parquet('/tmp/nested.parquet')`,
        /^nested\.parquet is too large/,
      ],
      [
        `pq.write_table(pa.Table.from_arrays([pa.array([1]), pa.array(['b'])], names=['a', 'a']), '/tmp/same.parquet')
pd.read_parquet('/tmp/same.parquet')`,
        /^Two columns in this Parquet file have the same name/,
      ],
      [
        `pd.read_parquet('/output/sales.parquet', dtype_backend='pyarrow')`,
        /^dtype_backend="pyarrow" and/,
      ],
      ["pd.read_parquet('/tmp/nothing.parquet')", /FileNotFoundError/],
    ],
  },
};

const checkLibrary =
  (library) =>
  async ({ page, site, end, run, tryEscapes }) => {
    const getNew = () =>
      site.files
        .splice(0)
        .filter((file) => libraryFiles.has(file))
        .sort();
    const {
      code,
      output,
      module = library,
      file,
      change,
      changed,
      mistakes = [],
      remarks = [],
    } = libraryChecks[library];
    const ready = await run(library === 'scikit-learn' ? 'import scipy' : 'print(1)');
    assert.equal(ready.error, undefined);
    const had = getNew();
    assert.deepEqual(had, library === 'scikit-learn' ? manifest.libraries.scipy : []);
    const first = await run(code);
    assert.deepEqual([first.error, first.output], [undefined, output]);
    const files = manifest.libraries[library].filter((file) => !had.includes(file)).sort();
    // The fonts of a PDF's text have a part of their own.
    assert.deepEqual(
      getNew().filter((name) => !pythonFonts.includes(name)),
      files
    );
    const second = await run(code);
    assert.deepEqual([second.output, getNew()], [output, []]);
    // A library's own files must stay out of the folder with the person's.
    assert.equal((await run('import os; print(os.listdir())')).output, '[]\n');
    if (file) {
      assert.equal(first.files.length, 1);
      assert.equal(first.files[0].name, file[0]);
      assert.match(first.files[0].mediaType, file[1]);
    }
    for (const [mistake, error] of mistakes) {
      assert.match((await run(mistake)).error ?? 'no error', error, mistake);
    }
    for (const [lines, remark] of remarks) {
      const { error, output: said } = await run(lines);
      assert.equal(error, undefined, lines);
      assert.match(said, remark);
    }
    await tryEscapes();
    await end('reply');
    const next = await run(`import ${module}\nprint(1)`, { replyId: 'next' });
    assert.deepEqual([next.error, next.output], [undefined, '1\n']);
    if (change) {
      // The same file attached to a chat: changed by name, given back, and read by the app.
      const attached = {
        name: file[0],
        dataUrl: `data:${first.files[0].mediaType};base64,${first.files[0].base64}`,
      };
      const imports = code.split('\n').filter((line) => /^from (?:docx|pptx) import/.test(line));
      const edited = await run([...imports, change].join('\n'), {
        replyId: 'change',
        files: [attached],
      });
      assert.equal(edited.error, undefined);
      assert.equal(edited.files[0].name, changed[0]);
      const { text } = await page.evaluate(
        ({ base64, kind }) =>
          window.readDocument(
            Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
            kind,
            10_000
          ),
        { base64: edited.files[0].base64, kind: module === 'docx' ? 'word' : 'powerpoint' }
      );
      assert.match(text, changed[1]);
      await end('change');
      const beside = await run(`print(open('${file[0]}.md').read()[:200])`, {
        replyId: 'beside',
        files: [attached],
      });
      assert.match(beside.output, /^#+ [^]*Sales/);
    }
    return `First run ${first.ms} ms, next ${second.ms} ms, next reply ${next.ms} ms`;
  };

const checkLoading = async ({ page, site, setStep, run, end }) => {
  const getNew = () =>
    site.files
      .splice(0)
      .filter((file) => libraryFiles.has(file))
      .sort();
  const forest =
    'from sklearn.ensemble import RandomForestClassifier\nmodel = RandomForestClassifier()';
  const alone = await run('x = 2\nprint(x)', { earlier: [forest] });
  assert.deepEqual([alone.output, alone.earlier, getNew()], ['2\n', undefined, []]);

  const unknown = await run('import torch');
  assert.match(
    unknown.error,
    /No module named 'torch'\. Only .*scipy, scikit-learn, statsmodels, sympy, .*pypdf and pyarrow .*are available\.$/
  );
  const hidden = `import pandas as pd\nprint(pd.Series([1, 2, 3]).corr(pd.Series([1, 3, 2]), method='spearman'))`;
  assert.match((await run(hidden)).error, /'scipy'.*add "import scipy" at the top/);
  const cubic = `pd.Series([1, None, 3, 4, 9]).interpolate('cubic')`;
  assert.match((await run(cubic)).error, /add "import scipy"/);
  assert.match((await run('pd.Series([1]).plot()')).error, /'matplotlib'.*use show_chart/);
  const fallback = `try:
    import cupy
except ImportError:
    from numpy import trapz`;
  assert.match((await run(fallback)).error, /cannot import name 'trapz'/);
  const caught = `import types
lib = types.ModuleType('lib')
exec(compile("def load(): raise ImportError('load was removed')", 'lib.py', 'exec'), lib.__dict__)
try:
    import cupy
except ImportError:
    lib.load()`;
  assert.match((await run(caught)).error, /ImportError: load was removed/);
  const made = `import sys, types
sys.modules['helpers'] = types.ModuleType('helpers')
import helpers.core`;
  assert.match((await run(made)).error, /No module named 'helpers.core'\.$/);
  assert.deepEqual(getNew(), []);

  const damaged = (name, file, response) => {
    if (!/sympy|scipy/.test(name)) return false;
    response.statusCode = /scipy/.test(name) ? 404 : 200;
    response.end(Buffer.alloc(file.length));
    return true;
  };
  site.answer = damaged;
  const refused = (code, options) =>
    run(code, options).then(
      () => 'ran',
      (error) => String(error)
    );
  assert.match(await refused('import scipy'), /SciPy couldn't be downloaded/);
  assert.match(await refused('import sympy'), /SymPy couldn't be downloaded/);
  assert.match(
    await refused('print(solve(1))', { earlier: ['from sympy import solve'] }),
    /couldn't be downloaded/
  );
  assert.equal((await run('print(x)')).output, '2\n');

  site.answer = async (name, file, response) => {
    if (!/sympy/.test(name)) return false;
    const half = file.length >> 1;
    response.setHeader('Content-Length', file.length);
    response.write(file.subarray(0, half));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    response.end(file.subarray(half));
    return true;
  };
  getNew();
  const linked = await run('print(sympy.solve(x**2 - 4))', {
    earlier: ['import sympy\nx = sympy.symbols("x")', 'print(1 / 0)'],
  });
  assert.deepEqual([linked.output, linked.earlier], ['[-2, 2]\n', 2]);
  // Without mpmath, which arrived whole before and was kept.
  const total = 4_185_567;
  assert.ok(linked.phases.includes(`downloading SymPy ${total}`), linked.phases.join());
  assert.equal(linked.phases.at(-1), 'running');
  assert.deepEqual(
    getNew(),
    manifest.libraries.sympy.filter((name) => /sympy/.test(name))
  );

  setStep('stopping a download');
  site.answer = (name) => /scipy/.test(name);
  const stopped = await page.evaluate(async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 700);
    return window
      .runPython({
        threadId: 'chat',
        replyId: 'reply',
        files: [],
        code: 'import scipy',
        signal: controller.signal,
        onProgress: () => {},
      })
      .then(
        () => 'finished',
        ({ name }) => name
      );
  });
  assert.equal(stopped, 'AbortError');

  setStep('ending a reply during a download');
  const ended = run('import scipy', { replyId: 'ended' }).catch(String);
  await new Promise((resolve) => setTimeout(resolve, 700));
  const waiting = run('import openpyxl\nprint(1)', { replyId: 'waiting' });
  await end('ended');
  assert.match(await ended, /Python was closed/);
  assert.equal((await waiting).output, '1\n');
  await end('waiting');
  site.answer = undefined;
  assert.equal((await run('import scipy\nprint(1)')).output, '1\n');

  // The files arrive whole, but the worker can't unpack them.
  const replyId = 'unpacking';
  await run(
    `from pyodide.code import run_js
run_js("self.fetch = async () => new Response(null, { status: 500 }); 1")`,
    { replyId }
  );
  assert.match(
    await refused('import sympy', { replyId }),
    /SymPy couldn't be loaded on this device/
  );
  await end(replyId);
  assert.equal(await page.evaluate(() => frames.length), 1);

  setStep('starting without a worker');
  const other = await page.context().browser().newPage();
  await other.addInitScript(() => {
    if (window === window.top) return;
    window.Worker = class {
      constructor() {
        setTimeout(() => this.onerror({ preventDefault() {} }));
      }
    };
  });
  await other.goto(site.origin);
  const unstarted = await other.evaluate(() =>
    window
      .runPython({ replyId: 'reply', files: [], code: 'print(1)', onProgress: () => {} })
      .then(() => 'ran', String)
  );
  assert.match(unstarted, /Python couldn't start in this browser/);
  await other.close();
  return '';
};

/** Files stay under their hash, so only what is missing, changed or damaged is asked for again. */
const checkKept = async ({ page, site, setStep }) => {
  const context = await page.context().browser().newContext();
  /** On a new page each time, as after closing the tab. */
  const visit = async (code) => {
    site.files.length = 0;
    const other = await context.newPage();
    await other.goto(site.origin);
    const result = await other.evaluate(
      (code) =>
        window
          .runPython({ replyId: 'reply', files: [], code, onProgress: () => {} })
          .then(({ output, error }) => output ?? error, String),
      code
    );
    // The last files may still be being written.
    await other.waitForTimeout(1500);
    return { result, asked: [...site.files].sort(), page: other };
  };
  const code = 'import openpyxl, pandas\nprint(pandas.Series([1, 2]).sum())';
  const first = await visit(code);
  assert.equal(first.result, '3\n');
  const used = [...manifest.files.map(({ name }) => name), ...manifest.libraries.openpyxl].sort();
  assert.deepEqual(first.asked, used);
  await first.page.close();

  setStep('kept files without the host');
  site.answer = (name, file, response) => {
    response.statusCode = 404;
    response.end();
    return true;
  };
  const again = await visit(code);
  assert.deepEqual([again.result, again.asked], ['3\n', []]);
  const other = await visit('import sympy');
  assert.match(other.result, /SymPy couldn't be downloaded/);
  await other.page.close();
  site.answer = undefined;

  setStep('damaged and old files');
  const [damaged] = manifest.files;
  const keys = await again.page.evaluate(async (sha256) => {
    const cache = await caches.open('polychat-python');
    const put = (key, days) =>
      cache.put(
        `/kept/polychat-python/${key}`,
        new Response('no Python', { headers: { 'X-Kept-At': Date.now() - days * 86_400_000 } })
      );
    await Promise.all([put(sha256, 0), put('old', 2), put('new', 0)]);
    return (await cache.keys()).length;
  }, damaged.sha256);
  assert.equal(keys, used.length + 2);
  await again.page.close();
  const mended = await visit(code);
  assert.deepEqual([mended.result, mended.asked], ['3\n', [damaged.name]]);
  const left = await mended.page.evaluate(async () => {
    const cache = await caches.open('polychat-python');
    return (await cache.keys()).map(({ url }) => url.split('/').pop());
  });
  assert.ok(left.includes('new') && !left.includes('old'));
  assert.equal(left.length, used.length + 1);
  await context.close();
  return '';
};

/** Fonts that a PDF gets in the middle of a run, when its text first needs them. */
const checkFonts = async ({ page, site, setStep, run, end }) => {
  const getNew = () =>
    site.files
      .splice(0)
      .filter((file) => libraryFiles.has(file))
      .sort();
  // Kept by the browser, as from the real host.
  const keep = (response) => {
    response.setHeader('Cache-Control', 'public, max-age=31536000');
  };
  site.answer = (name, file, response) => keep(response);

  const start = `from fpdf import FPDF
def write(*texts, style='', name='a'):
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font('Helvetica', style, 12)
    for text in texts:
        pdf.multi_cell(0, 8, text, new_x='LMARGIN', new_y='NEXT')
    pdf.output(f'/output/{name}.pdf')
    return [key.removeprefix('fallback') for key in pdf._fallback_font_ids]
`;
  const english = await run(`${start}
for style in ('', 'B', 'I', 'BI'): write('Total \u2013 \u20ac5 \u2022 caf\u00e9 \u00bd', style=style)`);
  assert.deepEqual([english.error, english.note], [undefined, undefined]);
  assert.deepEqual(getNew(), [...manifest.libraries.fpdf2].sort());

  const texts = {
    'DejaVuSans.ttf': '\u2713 \u2192 \u2265 \u2605 \u2610 \u2500',
    'NotoEmoji_400Regular.ttf': '\u{1f4ca} \u2705 \u{1f44d}\u{1f3fd} \u2764\ufe0f 1\ufe0f\u20e3',
    'NotoSansKR_400Regular.ttf': '\uc548\ub155\ud558\uc138\uc694',
    'NotoSansSC_400Regular.ttf': '\u8fd9\u662f\u62a5\u544a\u3002',
    'NotoSansJP_400Regular.ttf': '\u58f2\u4e0a\u3067\u3059\u3002',
  };
  for (const [name, text] of Object.entries(texts)) {
    const { output, error, note, files } = await run(`print(write('${text}'))`);
    assert.deepEqual([error, note, files.length], [undefined, undefined, 1], name);
    assert.ok(output.includes(name.split(/[-_.]/)[0].toLowerCase()), output);
    assert.deepEqual(getNew(), [name]);
  }
  const again = await run(`print(write('${Object.values(texts).join(' ')}', style='B'))`);
  assert.deepEqual([again.error, again.note, getNew()], [undefined, undefined, []]);
  const bold = await run(
    `print(write('\u0928\u092e\u0938\u094d\u0924\u0947', '\u0645\u0631\u062d\u0628\u0627', style='B'))`
  );
  assert.match(bold.output, /'notosansdevanagariB'.*'notosansarabicB'/);
  assert.deepEqual(getNew(), ['NotoSansArabic-Bold.ttf', 'NotoSansDevanagari-Bold.ttf']);

  // What was written, read back. A line after one in another script must not take its font.
  const read = `from pypdf import PdfReader
lines = lambda name='a': PdfReader(f'/output/{name}.pdf').pages[0].extract_text().splitlines()
`;
  const back =
    await run(`${read}write('\u0928\u092e', 'After Hindi', '\u2713 \u62a5\u544a', 'After Chinese')
print([line.strip() for line in lines()][1:])`);
  assert.equal(back.output, "['After Hindi', '\u2713 \u62a5\u544a', 'After Chinese']\n");
  const wrapped = await run(`write('2025 ' + '\u62a5\u544a\u62a5\u544a\u3002' * 40)
print([(line[0] != '\u3002', len(line) > 30) for line in lines()[:2]])`);
  assert.equal(wrapped.output, '[(True, True), (True, True)]\n', wrapped.error);
  const arabic = '\u0645\u0631\u062d\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645';
  const web = await run(`${read}pdf = FPDF()
pdf.add_page()
pdf.set_font('Helvetica')
pdf.cell(0, 8, '${arabic}', new_x='LMARGIN', new_y='NEXT')
pdf.write_html('<p>${arabic}</p><ol><li>${arabic}</li><li>After Arabic</li></ol>')
pdf.output('/output/web.pdf')
cell, html, *items = [' '.join(line.split()) for line in lines('web') if line.strip()]
print(cell == html, items[-1])`);
  assert.equal(web.output, 'True 2. After Arabic\n', web.error);
  // Letters made of several glyphs, such as those with dots, are copied and found as whole words.
  const words = [
    '\u0627\u0644\u0645\u0628\u064a\u0639\u0627\u062a',
    '\u0627\u0631\u062a\u0641\u0639\u062a',
    '\u0939\u093f\u0902\u0926\u0940',
    '\u0935\u0943\u0926\u094d\u0927\u093f',
    '\u0915\u094d\u0937\u0947\u0924\u094d\u0930',
  ];
  const copied = await run(`import re
${read}write('${words[0]} 2026 ${words[1]}', '${words.slice(2).join(' ')}', name='words')
print(sorted(re.sub('[\u200b-\u200f\u202a-\u202e\u2060-\u206f]', '', ' '.join(lines('words'))).split()))`);
  assert.equal(
    copied.output,
    `['2026', ${words
      .toSorted()
      .map((word) => `'${word}'`)
      .join(', ')}]\n`,
    copied.error
  );
  const thick = await run(`def drawn(text):
    pdf = FPDF()
    pdf.set_compression(False)
    pdf.add_page()
    pdf.set_font('Helvetica', 'B')
    pdf.cell(0, 8, text)
    return b'2 Tr' in pdf.output()
print(drawn('\u62a5\u544a'), drawn('\u{1f4ca}'))`);
  assert.equal(thick.output, 'True False\n', thick.error);

  // Code can name fallback fonts of its own, in all styles, and write in one of them.
  const own = await run(`from fpdf.fonts import TTFFont
import gc
pdf = FPDF()
pdf.add_page()
for style in ('', 'B', 'I'):
    pdf.add_font('Mine', style, 'Mine.ttf')
pdf.set_fallback_fonts(['mine'])
pdf.set_font('Mine')
pdf.cell(0, 8, 'Plain')
pdf.cell(0, 8, '\u2713 \u62a5\u544a \u0928\u092e')
print(len(pdf.output()) > 1000)
del pdf
for _ in range(3): write('\u0928\u092e \u62a5\u544a')
gc.collect()
print(sum(isinstance(item, TTFFont) for item in gc.get_objects()))`);
  // A font takes many MB, so none may outlive its PDF.
  assert.match(own.output, /True\n0\n$/, own.error);

  // The same characters, in the shapes of the language around them (test-python-fonts.py has more).
  await end('reply');
  const traditional = await run(`${start}print(write('報告', '這個')[3:])`, { replyId: 'other' });
  assert.equal(traditional.output, "['notosanstc']\n", traditional.error);
  await end('other');
  getNew();

  const openOther = async (script) => {
    // Another address, so nothing is in the browser's cache.
    const context = await page.context().browser().newContext();
    const other = await context.newPage();
    if (script) await other.addInitScript(script);
    await other.goto(site.origin);
    const runThere = (code, options = {}) =>
      other.evaluate(
        async ({ code, options }) => {
          const { stopAfter, waitAfter, ...rest } = options;
          const controller = new AbortController();
          const phases = [];
          const onProgress = ({ phase, library, total }) => {
            const said = [phase, library, total].filter(Boolean).join(' ');
            if (phases.at(-1) !== said) phases.push(said);
            if (stopAfter && library === stopAfter) controller.abort();
          };
          const { signal } = controller;
          return window
            .runPython({ replyId: 'reply', files: [], code, onProgress, signal, ...rest })
            .then(
              async (result) => {
                await new Promise((resolve) => setTimeout(resolve, waitAfter));
                return { ...result, phases };
              },
              ({ name }) => ({ name, phases })
            );
        },
        { code, options }
      );
    const endThere = (id) => other.evaluate((id) => window.endPythonReply(id), id);
    return { run: runThere, end: endThere, close: () => context.close() };
  };
  const fresh = await openOther();

  setStep('a slow font');
  site.answer = async (name, file, response) => {
    if (!/JP/.test(name)) return false;
    response.setHeader('Content-Length', file.length);
    response.write(file.subarray(0, file.length >> 1));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    response.end(file.subarray(file.length >> 1));
    return true;
  };
  const count = `open('runs.txt', 'a').write('x')
print(open('runs.txt').read())`;
  const slow = await fresh.run(`${start}${count}\nwrite(chr(0x3055))\nprint('end')`);
  assert.deepEqual([slow.output, slow.files.length], ['x\nend\n', 1], 'it ran once');
  assert.deepEqual(slow.phases.slice(-3), [
    'running',
    'downloading the Japanese font for the PDF 5731428',
    'running',
  ]);
  const korean = `write(''.join(chr(code) for code in (0xc548, 0xb155)))`;

  setStep('fonts that can not be had');
  let gone = [];
  const lost = (name) => {
    gone = [];
    return (asked, file, response) => {
      if (!name.test(asked)) return false;
      gone.push(asked);
      response.statusCode = name.source === 'SC' ? 404 : 200;
      response.end(Buffer.alloc(file.length));
      return true;
    };
  };
  site.answer = lost(/SC/);
  const missing = await fresh.run(`write('Report \u62a5\u544a', '\u2713')\n${read}print(lines())`);
  assert.equal(missing.output, "['Report \ufffd\ufffd', '\u2713']\n", missing.error);
  assert.equal(missing.files.length, 1);
  assert.match(
    missing.note,
    /\ufffd mark in place of \u62a5 \u544a, because the Chinese font couldn't be downloaded\. To fix/
  );
  assert.equal(gone.length, 1);
  site.answer = lost(/SC_/);
  const damaged = await fresh.run(
    `write('\u62a5\u544a' + ''.join(map(chr, range(0x4e00, 0x4e20))))`
  );
  assert.match(damaged.note, /and 24 more, because the Chinese font couldn't be downloaded/);
  assert.equal(gone.length, 2, 'a wrong copy is asked past once');
  // Asking again and again would keep putting the time limit off.
  site.answer = lost(/KR/);
  const repeated = await fresh.run(`from pyodide.code import run_js
import time
run_js('''const send = self.postMessage.bind(self);
self.postMessage = (data, ...rest) => {
  for (let at = 0; at < 5 && data.type === 'needs-font'; at += 1) send(data);
  if (data.type !== 'needs-font') send(data, ...rest);
};''')
${korean}
time.sleep(1)`);
  assert.match(repeated.note, /the Korean font couldn't be downloaded/);
  assert.equal(gone.length, 2, 'one font, asked for once in a run');
  const later = await fresh.run('print(len(done))', { earlier: [`done = ${korean}`] });
  assert.deepEqual([later.output, later.earlier, later.note], ['3\n', 1, undefined]);
  // The warning is about a file, so it comes with the file.
  site.answer = lost(/SC_/);
  const unfinished = await fresh.run(`pdf = FPDF()
pdf.add_page()
pdf.set_font('Helvetica')
pdf.cell(0, 8, '\u62a5\u544a')
1 / 0`);
  assert.match(unfinished.error, /ZeroDivisionError/);
  assert.equal(unfinished.note, undefined);
  site.answer = undefined;
  const finished = await fresh.run(`pdf.output('/output/late.pdf')`);
  assert.match(finished.note, /in place of \u62a5 \u544a, because the Chinese font couldn't be/);
  const found = await fresh.run(`write('\u62a5\u544a')`);
  assert.deepEqual([found.error, found.note, found.files.length], [undefined, undefined, 1]);

  setStep('stopping while a font downloads');
  site.answer = async (name, file, response) => {
    if (!/KR/.test(name)) return false;
    for (let at = 0; at < file.length && !response.destroyed; at += 200_000) {
      response.write(file.subarray(at, at + 200_000));
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    response.end();
    return true;
  };
  const stopped = await fresh.run(korean, { stopAfter: 'the Korean font for the PDF' });
  assert.equal(stopped.name, 'AbortError');
  await fresh.end('reply');
  site.answer = (name, file, response) => keep(response);
  site.files.length = 0;
  const both = await Promise.all(
    ['one', 'two'].map((replyId) => fresh.run(`${start}${korean}\nprint(1)`, { replyId }))
  );
  for (const { output, note } of both) assert.deepEqual([output, note], ['1\n', undefined]);
  // Playwright's WebKit may keep nothing.
  const keepsFiles = page.context().browser().browserType().name() !== 'webkit';
  const asked = site.files.filter((name) => /KR/.test(name)).length;
  assert.ok(asked === 1 || (!keepsFiles && asked === 2), 'once for both');

  setStep('a run that ends before its font is there');
  await fresh.end('one');
  site.answer = async (name, file, response) => {
    if (!/TC/.test(name)) return false;
    for (let at = 0; at < 8; at += 1) {
      response.write(file.subarray((at * file.length) >> 3, ((at + 1) * file.length) >> 3));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    response.end();
    return true;
  };
  const early = await fresh.run(
    `from pyodide.code import run_js
run_js('''const send = self.postMessage.bind(self);
self.postMessage = (data, ...rest) => {
  send({ type: 'needs-font', id: data.id, font: 'NotoSansTC_400Regular.ttf' });
  send(data, ...rest);
};''')
print(1)`,
    { replyId: 'early', waitAfter: 2500 }
  );
  assert.deepEqual([early.output, early.phases.at(-1)], ['1\n', 'running']);
  site.answer = undefined;
  await fresh.close();

  setStep('a browser that can not wait');
  const old = await openOther(() => {
    if (window === window.top) return;
    const without = 'delete WebAssembly.Suspending; delete WebAssembly.promising;';
    const { Blob, encodeURIComponent } = window;
    window.Blob = class extends Blob {
      constructor(parts, options) {
        super([without, ...parts], options);
      }
    };
    window.encodeURIComponent = (text) => encodeURIComponent(without + text);
  });
  const names = {
    name: 'n.csv',
    dataUrl: `data:text/csv;base64,${Buffer.from('n\n\u3055\u304f\u3089\n').toString('base64')}`,
  };
  site.files.length = 0;
  const guessed = await old.run(
    `${start}write(open('n.csv').read(), chr(10003))\n${read}print(lines())`,
    { files: [names] }
  );
  assert.equal(guessed.output, "['n', '\u3055\u304f\u3089', '\u2713']\n", guessed.error);
  assert.deepEqual(site.files.filter((name) => pythonFonts.includes(name)).sort(), [
    'DejaVuSans.ttf',
    'NotoSansJP_400Regular.ttf',
  ]);
  const unforeseen = await old.run(korean);
  assert.match(unforeseen.note, /this browser couldn't get the Korean font while Python ran/);
  assert.equal(unforeseen.files.length, 1);
  await old.close();
  return '';
};

/** What a saved report's watch sees, and that it changes nothing (utils/saved-reports). */
const checkSavedReports = async ({ page, end, run }) => {
  const call = (name, value) =>
    page.evaluate(([name, value]) => window.reportWatch[name](value), [name, value]);
  const readWatch = await page.evaluate(() => window.reportWatch.READ_WATCH);
  const text = (name, content) => ({ name, dataUrl: `data:text/csv;base64,${btoa(content)}` });
  const files = [
    text('sales.csv', 'Shop,Sales,Day\nA,10,2025-10-01\nB,x,2025-10-02\nC,5,\nA,1,31/10\n'),
    text('shops.csv', 'Shop,Town\nA,Oslo\nB,Rome\nD,Bonn\n'),
    text('other.csv', 'a\n1\n'),
  ];
  let count = 0;
  const watched = async (...codes) => {
    const replyId = `report-${(count += 1)}`;
    await run(await call('getWatchCode', codes), { replyId, files });
    const results = [];
    for (const code of codes) results.push(await run(code, { replyId, files }));
    const { output } = await run(readWatch, { replyId, files });
    await end(replyId);
    const plain = `plain-${count}`;
    for (const [at, code] of codes.entries()) {
      const { error, output } = await run(code, { replyId: plain, files });
      assert.equal(results[at].output, output, code);
      const unnamed = (value) => value?.replaceAll(/run-\d+/g, 'run');
      assert.equal(unnamed(results[at].error), unnamed(error), code);
    }
    await end(plain);
    const seen = await call('parseWatched', output);
    assert.ok(seen, output);
    return { ...seen, results };
  };
  const load = 'import pandas as pd\nd = pd.read_csv("sales.csv")\ns = pd.read_csv("shops.csv")\n';
  const note = (kind, names, rows, lost, more = 0) => ({ kind, names, rows, lost, more });

  const joined = await watched(
    `${load}print(d.merge(s, on="Shop"))`,
    'print(len(d.merge(s, on="Shop", how="left")))\nprint(d.set_index("Shop").join(s.set_index("Shop")))',
    'print(len(d.merge(pd.concat([s, s]), on="Shop")), len(d.merge(d, on="Shop")))',
    'print(d["Shop"].map({"A": 1}), d["Shop"].map(len))'
  );
  assert.deepEqual(joined.opened, ['sales.csv', 'shops.csv']);
  assert.deepEqual(joined.sources, [
    { file: 'sales.csv', sheet: '', rows: 4 },
    { file: 'shops.csv', sheet: '', rows: 3 },
  ]);
  assert.deepEqual(joined.notes.slice(1), [
    note('merge-left', ['Shop'], [4, 3], [1, 1]),
    note('merge-left', [], [4, 3], [1, 1]),
    note('map', ['Shop'], [4, 0], [2, 0]),
  ]);
  // Twice in one of the two is what a lookup is for. In both, rows are counted twice.
  assert.deepEqual(joined.notes[0], note('merge-inner', ['Shop'], [12, 13], [2, 3], 4));

  const cells = await watched(
    `${load}print(pd.to_numeric(d["Sales"], errors="coerce").sum())`,
    'd["Day"] = pd.to_datetime(d["Day"], errors="coerce")\nprint(d["Day"].max())',
    'print(d.select_dtypes("number").sum(), d.groupby("Shop").sum(numeric_only=True))',
    'print(d["Nope"])'
  );
  assert.deepEqual(cells.notes, [
    note('number', ['Sales'], [4, 0], [1, 0]),
    note('date', ['Day'], [3, 0], [1, 0]),
  ]);
  assert.deepEqual(cells.picked, []);
  assert.ok(cells.used.includes('Sales') && cells.used.includes('Day'));
  assert.match(cells.results[3].error, /KeyError: 'Nope'$/);
  assert.ok(!cells.results[3].error.includes('watch'), cells.results[3].error);

  const looked = await watched(
    `${load}print(d.isna().sum(), d.notna().all())`,
    // pandas reads many dates that repeat with a map of its own.
    'days = pd.concat([d["Day"].where(d["Day"] < "3").ffill()] * 20)\nd["Day"] = pd.to_datetime(days).iloc[:4]\nprint(d["Day"].max())',
    'd["Sales"] = d["Sales"].where(d["Sales"] != "5")\nprint(len(d.dropna()), len(d.dropna(subset=["Sales"])), len(d.dropna(how="all")))\nd.dropna(inplace=True)\nprint(len(d.dropna()))'
  );
  assert.deepEqual(looked.used, ['Day', 'Sales'], 'looking for blanks uses no column');
  assert.deepEqual(looked.notes, [
    note('date', ['Day'], [80, 0], [0, 0]),
    note('dropna', [], [11, 0], [1, 0]),
    note('dropna', ['Sales'], [4, 0], [1, 0]),
  ]);

  const parts = await watched(
    `import glob
import pandas as pd
print(sum(len(pd.read_csv(name)) for name in sorted(glob.glob("s*.csv"))))
print(len(pd.read_csv("sales.csv", nrows=2)))
print([len(part) for part in pd.read_csv("other.csv", chunksize=1)])
pd.DataFrame({"n": [1]}).to_csv("made.csv")
print(pd.read_csv("made.csv"), open("shops.csv").read()[:4])`
  );
  assert.deepEqual(parts.opened, ['other.csv', 'sales.csv', 'shops.csv']);
  assert.deepEqual(
    parts.sources.map(({ file, rows }) => [file, rows]),
    [
      ['sales.csv', 4],
      ['shops.csv', 3],
      ['other.csv', 1],
    ]
  );

  const book = await watched(
    `import pandas as pd
with pd.ExcelWriter("book.xlsx") as book:
    for name in ["Jan", "Feb", "Mar"]:
        pd.DataFrame({"n": [1, 2, 3]}).to_excel(book, sheet_name=name, index=False)`,
    'print(pd.read_excel("book.xlsx", sheet_name=1)["n"].sum())',
    `from openpyxl import load_workbook
b = load_workbook("book.xlsx", read_only=True)
print(sum(row[0] for row in b["Mar"].iter_rows(min_row=2, max_row=3, values_only=True)))
print(load_workbook("book.xlsx").active.title)`
  );
  assert.deepEqual(book.opened, [], 'its own file is not one to ask for');
  assert.deepEqual(book.sources, [
    { file: 'book.xlsx', sheet: 'Feb', last: 0, rows: 3 },
    { file: 'book.xlsx', sheet: 'Mar', last: 3 },
    { file: 'book.xlsx', sheet: 'Jan' },
  ]);

  // The app reads every file to choose a PDF's fonts. A report must not ask for them all then.
  const written = await watched(`import pandas as pd
from fpdf import FPDF
pdf = FPDF()
pdf.add_page()
pdf.set_font('Helvetica')
pdf.cell(0, 8, f"\u62a5\u544a {len(pd.read_csv('sales.csv'))}")
print(len(pdf.output()) > 1000)`);
  assert.deepEqual([written.results[0].output, written.opened], ['True\n', ['sales.csv']]);

  // Which failed runs a report keeps: those that changed something before they stopped.
  const first = 'import pandas as pd\nd = pd.read_csv("sales.csv")';
  const keeps = async (failed, last) => {
    const runs = [first, failed, last].map((code, at) => ({ code, hasFailed: at === 1 }));
    const { output } = await run(await call('getPickCode', runs), { replyId: 'pick' });
    return (await call('parsePicked', output))?.includes(1);
  };
  const use = 'print(d["Sales"].max())';
  for (const code of [
    'print(d["x"])',
    'print(d.head())\nd["x"]',
    't = d["x"]',
    'show_chart(d["x"])',
  ])
    assert.equal(await keeps(code, use), false, code);
  for (const [code, last] of [
    ['d["Sales"] = 1\nd["x"]', use],
    ['d.dropna(inplace=True)\nd["x"]', use],
    ['def fix(t): t["a"] = 1\nfix(d)\nd["x"]', use],
    ['rate = 2\nd["x"]', 'def f(x): return x * rate\nprint(f(1))'],
    ['from decimal import getcontext\ngetcontext().prec = 4\nd["x"]', use],
    ['import locale\nlocale.setlocale(locale.LC_ALL, "")\nd["x"]', use],
    ['d.to_csv("clean.csv")\nd["x"]', 'print(open("clean.csv").read())'],
  ])
    assert.equal(await keeps(code, last), true, code);
  await end('pick');

  const time = async (watches) => {
    const replyId = `time-${watches}`;
    await run('import pandas as pd, numpy as np', { replyId });
    if (watches) await run(await call('getWatchCode', []), { replyId });
    const { ms, error } = await run(
      `d = pd.DataFrame({"k": np.arange(200_000) % 5_000, "v": np.arange(200_000).astype(str)})
for _ in range(5):
    d["n"] = pd.to_numeric(d["v"], errors="coerce")
    d.merge(d.groupby("k")["n"].sum().reset_index(), on="k").groupby("k").sum(numeric_only=True)`,
      { replyId }
    );
    assert.equal(error, undefined);
    await end(replyId);
    return ms;
  };
  return `200,000 rows took ${await time(false)} ms, and ${await time(true)} ms while watched.`;
};

// What NAME_MATCHING_NOTE in libraries.ts tells the models to do.
const MATCH_NAMES = `import difflib, unicodedata
import pandas as pd
FORMS = {'ltd': 'limited', 'inc': 'incorporated', 'corp': 'corporation'}
def clean(name):
    text = unicodedata.normalize('NFC', name).lower().replace('.', '')
    text = ''.join(c if unicodedata.category(c)[0] in 'LMN' else ' ' for c in text)
    return ' '.join(FORMS.get(word, word) for word in text.split())
def match(names, others, shortlist=None, itself=False):
    a, b = [clean(name) for name in names], [clean(name) for name in others]
    near = shortlist(a, b) if shortlist else [range(len(b))] * len(a)
    rows = []
    for at, name in enumerate(a):
        pairs = [(difflib.SequenceMatcher(None, name, b[to]).ratio(), to)
            for to in near[at] if name and b[to] and not (itself and to <= at)]
        score, to = max(pairs, default=(0, None))
        kind = 'none' if score < 0.7 else 'sure' if name == b[to] else 'check'
        rows.append((kind, names[at], '' if kind == 'none' else others[to], round(score, 2)))
    found = pd.DataFrame(rows, columns=['match', 'name', 'closest', 'spelling score'])
    print({kind: int((found['match'] == kind).sum()) for kind in ['sure', 'check', 'none']})
    return found
`;

const checkNameMatching = async ({ site, end, run }) => {
  const csv = (name, names) => ({
    name,
    dataUrl: `data:text/csv;base64,${Buffer.from(`Name\n${names.join('\n')}\n`).toString('base64')}`,
  });
  const files = [
    csv('customers.csv', [
      'Acme Ltd',
      'Acme North',
      'Globex Corporation',
      'Umbrella Foods Inc',
      'Газпром',
      'टाटा स्टील',
      'Müller GmbH',
      'Birch Paper Inc',
    ]),
    csv('invoices.csv', [
      'ACME Limited',
      'Acme South',
      'Globex Corporaton',
      '"UMBRELLA FOODS, INC."',
      'Umbrella Foods Inc',
      'Zenith Optics',
      'Лукойл',
      'ГАЗПРОМ',
      'अमूल डेयरी',
      'Møller GmbH',
      'Birch Paper Ltd',
      '---',
    ]),
  ];
  const getLibraries = () => [
    ...new Set(site.files.splice(0).filter((file) => libraryFiles.has(file))),
  ];
  getLibraries();
  const short = await run(
    `${MATCH_NAMES}
customers = pd.read_csv('customers.csv')['Name'].tolist()
invoices = pd.read_csv('invoices.csv')['Name'].tolist()
for row in match(invoices, customers).itertuples(index=False):
    print(*row, sep=' | ')
print('near-duplicates')
for row in match(invoices, invoices, itself=True).query("match != 'none'").itertuples(index=False):
    print(*row, sep=' | ')`,
    { files }
  );
  assert.equal(short.error, undefined);
  assert.equal(
    short.output,
    `{'sure': 4, 'check': 4, 'none': 4}
sure | ACME Limited | Acme Ltd | 1.0
check | Acme South | Acme North | 0.8
check | Globex Corporaton | Globex Corporation | 0.97
sure | UMBRELLA FOODS, INC. | Umbrella Foods Inc | 1.0
sure | Umbrella Foods Inc | Umbrella Foods Inc | 1.0
none | Zenith Optics |  | 0.39
none | Лукойл |  | 0.15
sure | ГАЗПРОМ | Газпром | 1.0
none | अमूल डेयरी |  | 0.1
check | Møller GmbH | Müller GmbH | 0.91
check | Birch Paper Ltd | Birch Paper Inc | 0.74
none | --- |  | 0.0
near-duplicates
{'sure': 1, 'check': 0, 'none': 11}
sure | UMBRELLA FOODS, INC. | Umbrella Foods Inc | 1.0
`
  );
  assert.deepEqual(getLibraries(), [], 'short lists need no download');

  const long = await run(`${MATCH_NAMES}
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
def shortlist(a, b):
    words = TfidfVectorizer(analyzer='char_wb', ngram_range=(2, 3)).fit(a + b)
    left, right = words.transform(a), words.transform(b).T
    near = []
    for start in range(0, len(a), 500):
        near += list(np.argpartition(-(left[start:start + 500] @ right).toarray(), 5, axis=1)[:, :5])
    return near
FIRST = 'Harbor Summit Cedar Falcon Granite Vertex Orchid Beacon Copper Ember Glacier Juniper'.split()
SECOND = 'Foods Logistics Dental Motors Textiles Energy Robotics Printing Marine Capital'.split()
THIRD = 'Oslo Lima Quebec Dakar Hanoi Turin Perth Cairo Bergen Kyoto'.split()
customers = [f'{a} {b} {c} Ltd' for a in FIRST for b in SECOND for c in THIRD]
invoices = [name.upper().replace('LTD', 'LIMITED') if at % 2 else name[:2] + name[3:] for at, name in enumerate(customers)]
found = match(invoices + ['Acme South'], customers + ['Acme North'], shortlist)
unsure = found[found['match'] == 'check'].sort_values('spelling score')
print(unsure.head(20).to_string(index=False))
unsure.to_csv('/output/matches.csv', index=False)
sure = found[found['match'] == 'sure']
print((sure['name'].str.replace('LIMITED', 'LTD') == sure['closest'].str.upper()).all())`);
  assert.equal(long.error, undefined);
  assert.match(long.output, /^\{'sure': 600, 'check': 601, 'none': 0\}\n/);
  assert.match(long.output, /Acme South +Acme North +0\.8/);
  assert.match(long.output, /\nTrue\n$/);
  assert.ok(long.output.length < 8_000, 'a model reads all of it');
  assert.deepEqual(
    long.files.map(({ name }) => name),
    ['matches.csv']
  );
  assert.equal(
    Buffer.from(long.files[0].base64, 'base64').toString().trim().split('\n').length,
    602
  );
  assert.deepEqual(getLibraries().sort(), [...manifest.libraries['scikit-learn']].sort());
  await end('reply');
  return `Short lists took ${short.ms} ms, 1,201 names ${long.ms} ms.`;
};

const checks = {
  core: checkCore,
  loading: checkLoading,
  kept: checkKept,
  fonts: checkFonts,
  'saved-reports': checkSavedReports,
  'name-matching': checkNameMatching,
  ...Object.fromEntries(Object.keys(libraryChecks).map((name) => [name, checkLibrary(name)])),
};

let hasFailed = false;
for (const part of parts) {
  await Promise.all(
    browsers.map((name) =>
      testBrowser(name, part).catch((error) => {
        hasFailed = true;
        console.error(`${name} ${part}: FAILED\n${error.stack}`);
      })
    )
  );
}
process.exit(hasFailed ? 1 : 0);
