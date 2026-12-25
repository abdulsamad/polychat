// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the command).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { openPdf } from './open-pdf';

const toDataUrl = (text: string, mediaType = 'application/pdf') =>
  `data:${mediaType};base64,${btoa(text)}`;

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
  assert.equal(openPdf(toDataUrl('%PDF-1.7 ...', 'text/html')), 'opened');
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

test('a PDF with other bytes before it opens, as viewers allow, and still only as a PDF', () => {
  setWindow(() => ({ closed: true }));
  for (const text of ['\n%PDF-1.7', '\u00ef\u00bb\u00bf%PDF-1.4', '<script>1</script>%PDF-1.7']) {
    assert.equal(openPdf(toDataUrl(text, 'text/html')), 'opened');
  }
  assert.ok(made.every(({ type }) => type === 'application/pdf'));
});

test('what is no PDF is never opened', () => {
  setWindow(() => assert.fail('opened'));
  for (const text of ['<script>1</script>', '', '%PDF', `${' '.repeat(1024)}%PDF-1.7`]) {
    assert.equal(openPdf(toDataUrl(text)), 'not-pdf');
  }
  assert.equal(openPdf('data:application/pdf;base64,%%%'), 'not-pdf');
  assert.equal(made.length, 0);
});

test('a blocked tab is said, and its address is freed at once', () => {
  setWindow(() => null);
  assert.equal(openPdf(toDataUrl('%PDF-1.7')), 'blocked');
  assert.equal(freed.length, 1);
});
