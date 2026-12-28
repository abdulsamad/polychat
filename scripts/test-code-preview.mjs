// Runs pages in the real HTML preview document and sandbox in Chromium, Firefox and WebKit, and
// checks what each is reported to have tried. Needs internet for the libraries. Playwright is not
// one of this repo's dependencies, so point it at a copy whose browsers are installed:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node scripts/test-code-preview.mjs [browser...]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/serverless/package.json'));
const playwright = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const all = ['chromium', 'firefox', 'webkit'];
const named = all.filter((name) => process.argv.includes(name));

const { outputFiles } = await require('esbuild').build({
  entryPoints: [join(root, 'apps/client/app/utils/code-preview.ts')],
  bundle: true,
  write: false,
  format: 'esm',
});
const { buildHtmlPreviewDocument, readPreviewBlocks } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const script = (code) => `<script>${code}</script>`;
const button = (code) => `<button id="b">Go</button>${script(`b.onclick = () => { ${code} }`)}`;
const site = 'https://example.com';

/** Each page, what must be reported, and the text it must end up with. #b is clicked if there. */
const cases = {
  'plain page': ['<h1>Hi</h1>', []],
  'fetch, relative': [script('fetch("/api").catch(() => {})'), ['network']],
  'fetch, absolute': [script(`fetch("${site}").catch(() => {})`), ['network']],
  xhr: [script('new XMLHttpRequest().open("GET", "/api")'), ['network']],
  websocket: [script('new WebSocket("wss://example.com")'), ['network']],
  localStorage: [script('localStorage.a = 1'), ['storage']],
  'cookie, read': [script('document.cookie'), ['storage']],
  'cookie, written': [script('document.cookie = "a=1"'), ['storage']],
  indexedDB: [script('indexedDB.open("a")'), ['storage']],
  alert: [script('alert("a")'), ['dialog']],
  'alert where the page has its own parent': [
    script('const parent = 1, URL = 2, Element = 3') + button('alert("a"); b.textContent = "Done"'),
    ['dialog'],
    'Done',
  ],
  print: [button('print()'), ['print']],
  'download link': ['<a id="b" download="a.txt" href="data:,a">Save</a>', ['download']],
  'download link made by a script': [
    button(
      'const a = document.createElement("a"); a.href = "data:,a"; a.download = "a.txt"; a.click()'
    ),
    ['download'],
  ],
  'window.open': [script(`open("${site}")`), ['tab']],
  'link to a new tab': [`<a target="_blank" href="${site}"><b id="b">x</b></a>`, ['tab']],
  'link to the top': [`<a id="b" target="_top" href="${site}">x</a>`, ['tab']],
  'link with a base target': [`<base target="_blank"><a id="b" href="${site}">x</a>`, ['tab']],
  'link within the page': ['<a id="b" href="#end">x</a><p id="end">End</p>', []],
  'form, posted': [
    `<form method="post" action="${site}"><button id="b">Go</button></form>`,
    ['form'],
  ],
  'form, plain': ['<form><button id="b">Go</button></form>', ['form']],
  'form, requestSubmit': ['<form id="f"></form>' + button('f.requestSubmit()'), ['form']],
  'form, handled': [
    `<form id="f"><button id="b">Go</button></form>${script(
      'f.onsubmit = (event) => { event.preventDefault(); b.textContent = "Done" }'
    )}`,
    [],
    'Done',
  ],
  // Firefox really sends the form for such an event, and can't be stopped by its handler.
  'form, submit event made by the page': [
    `<form id="f"></form>${button('f.dispatchEvent(new Event("submit"))')}${script(
      'f.onsubmit = (event) => { event.preventDefault(); b.textContent = "Done" }'
    )}`,
    { firefox: ['form'], other: [] },
    'Done',
  ],
  'form in a dialog': [
    '<dialog open><form method="dialog"><button id="b">Go</button></form></dialog>',
    [],
  ],
  'image from a site': [`<img src="${site}/a.png">`, ['images']],
  'image in the page': ['<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">', []],
  'script from a site': [`<script src="${site}/a.js"></script>`, ['files']],
  'separate stylesheet': ['<link rel="stylesheet" href="style.css">', ['separate']],
  'separate script': ['<script src="./app.js"></script>', ['separate']],
  Tailwind: ['<script src="https://cdn.tailwindcss.com"></script><p class="p-4">x</p>', []],
  'Chart.js': [
    `<canvas id="c"></canvas><script src="https://cdn.jsdelivr.net/npm/chart.js"></script>${script(
      'new Chart(c, { type: "bar", data: { labels: ["a"], datasets: [{ data: [1] }] } })'
    )}`,
    [],
  ],
};

const check = async (browser, name, [html, reported, text]) => {
  const expected = Array.isArray(reported) ? reported : (reported[name] ?? reported.other);
  const page = await browser.newPage();
  try {
    await page.setContent('<body></body>');
    await page.evaluate((srcdoc) => {
      window.messages = [];
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-forms');
      addEventListener(
        'message',
        (event) => event.source === frame.contentWindow && window.messages.push(event.data)
      );
      frame.onload = () => (window.isLoaded = true);
      frame.srcdoc = srcdoc;
      document.body.append(frame);
    }, buildHtmlPreviewDocument(html));
    await page.waitForFunction(() => window.isLoaded, null, { timeout: 15_000 });
    if (html.includes('id="b"')) await page.frames()[1].click('#b', { timeout: 5000 });
    // Nothing more may be reported, which only time can show.
    await page.waitForTimeout(500);
    const messages = await page.evaluate(() => window.messages);
    assert.deepEqual([...new Set(messages.flatMap(readPreviewBlocks))], expected);
    if (text) assert.equal(await page.frames()[1].textContent('#b'), text);
  } finally {
    await page.close();
  }
};

await Promise.all(
  (named.length ? named : all).map(async (name) => {
    const browser = await playwright[name].launch();
    for (const [label, page] of Object.entries(cases)) {
      try {
        await check(browser, name, page);
      } catch (error) {
        process.exitCode = 1;
        console.error(`✖ ${name}: ${label}\n${error.message}`);
      }
    }
    await browser.close();
    console.log(`${name}: ${Object.keys(cases).length} pages checked`);
  })
);
