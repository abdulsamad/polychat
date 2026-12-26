// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ImageAttachment } from 'utils';

import { DOCX_MEDIA_TYPE } from '@/utils';
import { getFileOpening } from '.';
import { relations, zip } from '../python/workbook.test-helper';
import { readFileText, toParts, type FilePiece } from './read';

const readPlain = (text: string, maxChars = 400_000) =>
  readFileText({ kind: 'text', file: new Blob([text]), maxChars });
const join = (parts: readonly FilePiece[][]) =>
  parts
    .flat()
    .map((piece) => ('text' in piece ? piece.text : ''))
    .join('');
const word = (body: string) =>
  new Blob([
    zip({
      '_rels/.rels': relations([['r', 'officeDocument', 'word/document.xml']]),
      'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`,
    }),
  ]);
const readWord = (body: string) =>
  readFileText({ kind: 'word', file: word(body), maxChars: 400_000 });

test('plain text comes back as it is, in parts, also as one endless line', async () => {
  for (const text of [
    '# Title\n\n- [a](https://b.example)\n',
    'line of text\n'.repeat(2_000),
    'A'.repeat(50_000),
    `${'a'.repeat(5_999)}\u{1f600}${'b'.repeat(7_000)}`,
    '\n'.repeat(20_000),
  ]) {
    const { parts, isWhole, hasWords } = await readPlain(text);
    assert.equal(join(parts), text);
    assert.equal(isWhole, true);
    assert.equal(hasWords, Boolean(text.trim()));
    assert.ok(parts.flat().every((piece) => 'text' in piece && piece.text.length <= 6_001));
    assert.ok(parts.flat().every((piece) => 'text' in piece && piece.text.isWellFormed()));
  }
});

test('a long text says that it is cut, and characters that show nothing are marked', async () => {
  const cut = await readPlain('abc\u{1f600}def', 4);
  assert.equal(join(cut.parts), 'abc');
  assert.equal(cut.isWhole, false);
  assert.equal(join((await readPlain('a\u0000b\r\nc')).parts), 'a\ufffdb\nc');
  assert.equal((await readPlain('')).hasWords, false);
});

test('a data URL reads the same as a file, and one that is damaged throws', async () => {
  const dataUrl = `data:text/plain;base64,${btoa('hello')}`;
  const { parts } = await readFileText({ kind: 'text', file: dataUrl, maxChars: 100 });
  assert.equal(join(parts), 'hello');
  await assert.rejects(readFileText({ kind: 'word', file: dataUrl, maxChars: 100 }));
});

test('a document of pictures has no words, and its pictures are counted in one line', async () => {
  const picture = '<w:p><w:r><w:drawing><a:blip/></w:drawing></w:r></w:p>';
  const { parts, hasWords, pictures } = await readWord(picture.repeat(12));
  assert.equal(hasWords, false);
  assert.equal(pictures, 12);
  const [[piece], ...rest] = parts;
  assert.equal(rest.length, 0);
  assert.equal('spans' in piece && piece.spans.length, 12);
  assert.equal((await readWord('<w:p/>')).hasWords, false);
});

test('parts keep the order, and a slide starts one', () => {
  const paragraph = (text: string): FilePiece => ({
    kind: 'paragraph',
    spans: [{ text, mark: '' }],
  });
  const slide: FilePiece = { kind: 'slide', number: 2, title: '', isHidden: false };
  const long = Array.from({ length: 100 }, (_, at) => paragraph(`${at} ${'x'.repeat(100)}`));
  const parts = toParts([paragraph('a'), slide, ...long]);
  assert.deepEqual(parts.flat(), [paragraph('a'), slide, ...long]);
  assert.equal(parts[1][0], slide);
  assert.ok(parts.length > 4 && parts.length < 10);
});

test('only files with something to show open, from the file itself or a pointer to it', () => {
  const file = (mediaType: string, dataUrl = `data:${mediaType};base64,AA==`, fileId?: string) =>
    getFileOpening({ id: 'a', name: 'a', size: 1, mediaType, dataUrl, fileId } as ImageAttachment);
  assert.equal(file('image/png'), 'picture');
  assert.equal(file('image/png', '', 'f'.repeat(64)), 'picture');
  assert.equal(file('image/png', ''), undefined);
  assert.equal(file('image/svg+xml', '', 'f'.repeat(64)), undefined);
  assert.equal(file('application/pdf'), 'pdf');
  assert.equal(file('application/pdf', '', 'f'.repeat(64)), 'pdf');
  assert.equal(file('application/pdf', ''), undefined);
  assert.equal(file('application/pdf', 'https://a.example/a.pdf'), undefined);
  assert.equal(file(DOCX_MEDIA_TYPE), 'text');
  assert.equal(file(DOCX_MEDIA_TYPE, '', 'f'.repeat(64)), 'text');
  assert.equal(file(DOCX_MEDIA_TYPE, ''), undefined);
  assert.equal(file('text/markdown'), 'text');
  for (const type of ['image/svg+xml', 'text/html', 'application/zip', 'text/csv']) {
    assert.equal(file(type), undefined);
  }
});
