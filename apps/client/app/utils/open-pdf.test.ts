// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the command).
import './storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { hashFile, saveChatFile, setActiveWorkspaceAccount } from './storage';
import { demoFiles } from './demo-files';
import { openPdf } from './open-pdf';

const attach = (dataUrl: string, fileId?: string) =>
  ({ id: 'a', name: 'a.pdf', mediaType: 'application/pdf', size: 1, dataUrl, fileId }) as const;
const toPdf = (text: string, mediaType = 'application/pdf') =>
  attach(`data:${mediaType};base64,${btoa(text)}`);

const freed: string[] = [];
const { createObjectURL } = URL;
let made: Blob[] = [];
URL.createObjectURL = (blob: Blob) => {
  made.push(blob);
  return createObjectURL(blob);
};
URL.revokeObjectURL = (url) => freed.push(url);

const setWindow = (open: (url: string) => unknown) =>
  Object.assign(globalThis, { window: { open } });

afterEach(() => {
  made = [];
  freed.length = 0;
});

test('a PDF opens as one whatever type it came with, cut off from this window', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const tab = { opener: {} as unknown, closed: false };
  let address = '';
  setWindow((url) => {
    address = url;
    return tab;
  });
  assert.equal(await openPdf(toPdf('%PDF-1.7 ...', 'text/html')), 'opened');
  assert.match(address, /^blob:/);
  assert.equal(made[0].type, 'application/pdf');
  assert.equal(await made[0].text(), '%PDF-1.7 ...');
  assert.equal(tab.opener, null);

  context.mock.timers.tick(600_000);
  assert.deepEqual(freed, []);
  tab.closed = true;
  context.mock.timers.tick(60_000);
  assert.deepEqual(freed, [address]);
});

test('a PDF with other bytes before it opens, as viewers allow, and still only as a PDF', async () => {
  setWindow(() => ({ closed: true }));
  for (const text of ['\n%PDF-1.7', '\u00ef\u00bb\u00bf%PDF-1.4', '<script>1</script>%PDF-1.7']) {
    assert.equal(await openPdf(toPdf(text, 'text/html')), 'opened');
  }
  assert.ok(made.every(({ type }) => type === 'application/pdf'));
});

test('what is no PDF is never opened', async () => {
  setWindow(() => assert.fail('opened'));
  for (const text of ['<script>1</script>', '', '%PDF', `${' '.repeat(1024)}%PDF-1.7`]) {
    assert.equal(await openPdf(toPdf(text)), 'not-pdf');
  }
  assert.equal(await openPdf(attach('data:application/pdf;base64,%%%')), 'not-pdf');
  assert.equal(made.length, 0);
});

test('a blocked tab is said, and its address is freed at once', async () => {
  setWindow(() => null);
  assert.equal(await openPdf(toPdf('%PDF-1.7')), 'blocked');
  assert.equal(freed.length, 1);
});

test('a stored PDF gets its tab in the press, before it is read', async (context) => {
  setActiveWorkspaceAccount('open-pdf');
  const keep = async (text: string) => {
    const blob = new Blob([text]);
    const fileId = await hashFile(blob);
    assert.equal(await saveChatFile(fileId, blob), 'saved');
    return attach('', fileId);
  };
  let address = '';
  let isClosed = false;
  const tab = {
    opener: {} as unknown,
    closed: true,
    close: () => (isClosed = true),
    location: { replace: (url: string) => (address = url) },
  };
  const opened: string[] = [];
  setWindow((url) => {
    opened.push(url);
    return tab;
  });

  const opening = openPdf(await keep('%PDF-1.7 stored'));
  assert.deepEqual([opened, address, tab.opener], [[''], '', null]);
  assert.equal(await opening, 'opened');
  assert.match(address, /^blob:/);
  assert.equal(made[0].type, 'application/pdf');
  assert.equal(await made[0].text(), '%PDF-1.7 stored');
  assert.equal(isClosed, false);

  assert.equal(await openPdf(attach('', '0'.repeat(64))), 'missing');
  assert.equal(isClosed, true);
  isClosed = false;
  // An example's file is fetched, and may be had at the next press.
  context.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(await openPdf(attach('', Object.keys(demoFiles)[0])), 'not-loaded');
  assert.equal(isClosed, true);
  isClosed = false;
  assert.equal(await openPdf(await keep('<script>1</script>')), 'not-pdf');
  assert.equal(isClosed, true);
  assert.equal(made.length, 1);
});

test('without a viewer the browser saves the PDF, and no tab is left empty', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const link = { href: '', download: '', click: context.mock.fn(), remove: () => {} };
  Object.assign(globalThis, {
    window: { open: () => assert.fail('opened'), setTimeout },
    document: { createElement: () => link, body: { appendChild: () => {} } },
  });
  Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true });
  try {
    assert.equal(await openPdf(toPdf('%PDF-1.7')), 'opened');
    assert.deepEqual([link.download, link.click.mock.callCount()], ['a.pdf', 1]);
  } finally {
    Reflect.deleteProperty(navigator, 'pdfViewerEnabled');
  }
});
