// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeDataUrl } from './data-url';
import { describeDataFile } from './python/chat-files';

const toUrl = (bytes: Uint8Array | string) =>
  `data:text/csv;base64,${Buffer.from(bytes as Uint8Array).toString('base64')}`;
/** How files were decoded before. */
const decodeSlowly = (dataUrl: string) =>
  Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0));
const text = 'a,é,日本,😀\r\n';

test('bytes come out as they did before, whatever the padding', () => {
  const everyByte = Uint8Array.from({ length: 256 }, (_, at) => at);
  for (const bytes of ['', 'a', 'ab', 'abc', 'abcd', text, everyByte]) {
    const url = toUrl(bytes);
    assert.deepEqual(decodeDataUrl(url), decodeSlowly(url));
  }
  assert.throws(() => decodeDataUrl('data:text/csv;base64,a'));
});

test('a large file is decoded a piece at a time, also with line breaks in it', (t) => {
  const pieces = t.mock.method(globalThis, 'atob').mock;
  for (const extra of [0, 1, 2]) {
    const bytes = Uint8Array.from({ length: 2_400_000 + extra }, (_, at) => (at * 7) % 251);
    const url = toUrl(bytes);
    assert.ok(Buffer.from(bytes).equals(decodeDataUrl(url)));
    assert.ok(Buffer.from(bytes).equals(decodeDataUrl(`${url.replace(/.{76}/g, '$&\r\n')}\n`)));
  }
  assert.ok(pieces.calls.every(({ arguments: [piece] }) => piece.length <= 1024 * 1024));
});

test('the start of a file is the same bytes, and at least as many as asked for', () => {
  const url = toUrl(text.repeat(5));
  const whole = decodeSlowly(url);
  // Line breaks inside base64, as in a file another app wrote.
  const wrapped = url.replace(/(.{10})/g, '$1\n').replace('data:text\n', 'data:text');
  for (let count = 0; count <= whole.length + 4; count += 1) {
    const start = decodeDataUrl(url, count);
    assert.ok(start.length >= Math.min(count, whole.length) && start.length <= count + 2);
    assert.deepEqual(start, whole.slice(0, start.length));
    const fromWrapped = decodeDataUrl(wrapped, count);
    assert.ok(fromWrapped.length >= Math.min(count, whole.length));
    assert.deepEqual(fromWrapped, whole.slice(0, fromWrapped.length));
  }
});

test('a preview reads as it did when the whole file was decoded, and says what it left out', async () => {
  const contents = [
    '',
    'x'.repeat(30),
    '\ufeffname\n'.repeat(5),
    ...['é', '日', '😀'].flatMap((char) =>
      Array.from({ length: 4 }, (_, at) => 'a'.repeat(at) + char.repeat(40))
    ),
  ];
  for (const content of contents) {
    const dataUrl = toUrl(content);
    const all = new TextDecoder().decode(decodeSlowly(dataUrl));
    for (let limit = 1; limit < 45; limit += 1) {
      const file = { name: 'a.csv', mediaType: 'text/csv', size: 9, dataUrl };
      const said = await describeDataFile(file, 'a.csv', limit);
      const [, heading, shown] = /^(.*)\n<file>\n(.*)\n<\/file>$/s.exec(said)!;
      const isWhole = all.length <= limit;
      // Half an emoji is left out rather than sent broken.
      const start = all.slice(0, limit).replace(/[\ud800-\udbff]$/, '');
      // So can half a row be.
      const rows = isWhole ? start : all.slice(0, Math.max(0, all.lastIndexOf('\n', limit)));
      assert.ok(shown === start || (rows && shown === rows), `${limit}: ${shown}`);
      const [count] = /[\d,]+(?= characters are)/.exec(heading) ?? [];
      if (!isWhole) assert.equal(count, `${shown.length}`);
      assert.ok(heading.endsWith(isWhole ? 'Its content:' : 'characters are shown here:'));
    }
  }
});

test('bytes that are not text, or are cut off in the file itself, read as before', async () => {
  for (const bytes of [[0xff, 0xfe, 0x80], [0x61, 0xe6, 0x97], Array(60).fill(0xf0)]) {
    const dataUrl = toUrl(Uint8Array.from(bytes));
    const all = new TextDecoder().decode(decodeSlowly(dataUrl));
    for (const limit of [1, 2, 5, 100]) {
      const file = { name: 'a.csv', mediaType: 'text/csv', size: 9, dataUrl };
      const said = await describeDataFile(file, 'a.csv', limit);
      assert.ok(said.includes(`<file>\n${all.slice(0, limit)}\n</file>`));
      assert.equal(said.includes('Its content:'), all.length <= limit);
    }
  }
});
