// Runs the app's real Python runner in Chromium, Firefox and WebKit: checks its answers, and that
// code inside the sandbox can't reach the network, storage or the page. Playwright is not one of
// this repo's dependencies, so point it at a copy whose browsers are installed:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node scripts/test-python.mjs [browser...]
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
const browsers =
  process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit'];

const { outputFiles } = await esbuild.build({
  stdin: {
    contents: `import { runPython, endPythonReply, setPythonChat } from './runner';
      import { describeResult } from './results';
      import { readSpreadsheet } from './spreadsheet';
      Object.assign(window, { readSpreadsheet, runPython, endPythonReply, setPythonChat, describeResult });`,
    resolveDir: join(root, 'apps/client/app/utils/python'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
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

let leaks = [];
const server = createServer(async ({ url }, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  if (url.startsWith('/leak')) {
    leaks.push(url);
    response.end('export default 1');
  } else if (url === '/app.js') {
    response.setHeader('Content-Type', 'text/javascript');
    response.end(outputFiles[0].contents);
  } else if (url.startsWith('/python/')) {
    const file = await readFile(join(root, 'apps/client/public', url)).catch(() => null);
    response.statusCode = file ? 200 : 404;
    response.end(file);
  } else {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><script src="/app.js"></script>');
  }
});
await new Promise((resolve) => server.listen(0, 'localhost', resolve));
const origin = `http://localhost:${server.address().port}`;

const escapes = {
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
};
const escapeCode = `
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

const testBrowser = async (name) => {
  let step = 'launching';
  const browser = await playwright[name].launch();
  let deadline;
  const late = new Promise((_, reject) => {
    deadline = setTimeout(() => reject(new Error(`Still at: ${step}`)), DEADLINE_MS);
  });
  try {
    return await Promise.race([check(name, browser, (next) => (step = next)), late]);
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
};

const check = async (name, browser, setStep) => {
  const page = await browser.newPage();
  page.on(
    'console',
    (message) =>
      message.type() === 'error' && process.env.DEBUG && console.log(name, message.text())
  );
  await page.goto(origin);
  let replyId = 'reply';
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
          onProgress: ({ phase }) => phases.at(-1) !== phase && phases.push(phase),
        });
        return { ...result, phases, ms: Math.round(performance.now() - started) };
      },
      { code, options: { replyId, ...options } }
    );
  };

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
  assert.deepEqual(first.phases, ['downloading', 'starting', 'running']);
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
    /Only the standard library, numpy, pandas and openpyxl/
  );
  for (const code of [
    'import urllib.request\nurllib.request.urlopen("https://example.com")',
    'import urllib.request\nurllib.request.urlopen("http://example.com")',
    'import pandas\npandas.read_csv("https://example.com/a.csv")',
    'from pyodide.http import open_url\nopen_url("https://example.com")',
  ]) {
    assert.match((await run(code)).error, /^This code can't use the internet/, code);
  }
  assert.match((await run('open("none.csv")')).error, /FileNotFoundError/);
  assert.match((await run('show_chart({"a": [1]}, "pie")')).error, /kind must be one of/);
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
  assert.match(big.output, /big\.bin is too big/);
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
  const js = (code) => `from pyodide.code import run_js\nrun_js('''${code}''')`;
  for (const code of [
    'for (let at = 0; at < 1e5; at += 1) self.postMessage({ type: "running", id: "x" });',
    'self.postMessage({ type: "result", id: "x", json: "x".repeat(5e6), files: [] });',
  ]) {
    assert.match((await run(js(code))).error, /more than a run may/);
    assert.equal(await page.evaluate(() => frames.length), 0);
  }

  leaks = [];
  await page.evaluate(() => caches.open('app'));
  const tryEscapes = async (options) => {
    const found = JSON.parse((await run(escapeCode, options)).output);
    assert.deepEqual(
      found,
      Object.fromEntries(Object.keys(escapes).map((key) => [key, 'blocked']))
    );
    assert.deepEqual(leaks, []);
  };
  await tryEscapes();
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
  console.log(
    `${name}: passed. First run ${first.ms} ms, next ${second.ms} ms, restart ${other.ms} ms`
  );
};

const results = await Promise.allSettled(
  browsers.map((name) =>
    testBrowser(name).catch((error) => {
      console.error(`${name}: FAILED\n${error.stack}`);
      throw error;
    })
  )
);
server.close();
process.exit(results.some(({ status }) => status === 'rejected') ? 1 : 0);
