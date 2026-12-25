// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { DOCX_MEDIA_TYPE, getFileMediaType, PPTX_MEDIA_TYPE, XLSX_MEDIA_TYPE } from '@/utils';
import { wordFile } from './python/workbook.test-helper';
import {
  describeUnsupportedFiles,
  getFormatToSaveAs,
  getUploadBytes,
  readAttachments,
} from './read-attachments';

const MB = 1024 * 1024;
let isTouch = false;
let read: string[] = [];
let content = 'YQ==';

beforeEach(() => {
  isTouch = false;
  read = [];
  content = 'YQ==';
});
Object.assign(globalThis, {
  window: { matchMedia: () => ({ matches: isTouch }) },
  FileReader: class {
    result = `data:;base64,${content}`;
    onload?: () => void;
    readAsDataURL({ name }: File) {
      read.push(name);
      queueMicrotask(() => this.onload?.());
    }
  },
});

const file = (name: string, megabytes: number, type = '') =>
  ({ name, size: megabytes * MB, type }) as File;
const attach = async (...files: File[]) => {
  const { attachments, problem } = await readAttachments(files);
  return { names: attachments.map(({ name }) => name), problem };
};

test('each data and Office file has its limit, lower on touch devices, and one over it is never read', async () => {
  for (const [name, desktop, touch] of [
    ['a.csv', 25, 10],
    ['a.json', 25, 10],
    ['a.xlsx', 10, 5],
    ['a.docx', 10, 5],
    ['a.pptx', 10, 5],
  ] as const) {
    for (const [touchDevice, limit] of [
      [false, desktop],
      [true, touch],
    ] as const) {
      isTouch = touchDevice;
      read = [];
      const over = await attach(file(name, limit + 1 / MB));
      assert.deepEqual([over.names, read], [[], []], name);
      assert.match(over.problem!, new RegExp(`^${name} is ${limit}\\.1 MB\\..* ${limit} MB`));
      assert.equal(over.problem?.includes('phones and tablets'), touchDevice);

      await attach(file(name, limit));
      assert.deepEqual(read, [name]);
    }
  }
});

test('a file listed under another type by Windows is still held to its limit', async () => {
  const { problem } = await attach(file('A.CSV', 30, 'application/vnd.ms-excel'));
  assert.equal(
    problem,
    'A.CSV is 30 MB. CSV files can be up to 25 MB. Keep only the columns or rows you need, then attach it again.'
  );
  assert.ok((await attach(file('b.xlsx', 11, XLSX_MEDIA_TYPE))).problem?.includes('Excel'));
  assert.ok((await attach(file('c.json', 26))).problem?.includes('records'));
});

test('the files that fit are attached, and the message covers each kind that does not', async () => {
  isTouch = true;
  const { names, problem } = await attach(
    file('big.csv', 11),
    file('small.csv', 1),
    file('bigger.csv', 12),
    file('big.json', 40),
    file('photo.png', 60, 'image/png'),
    file('report.pdf', 60, 'application/pdf')
  );
  assert.deepEqual(names, ['small.csv', 'photo.png', 'report.pdf']);
  assert.equal(
    problem,
    [
      'big.csv is 11 MB, and 1 more is too large. CSV files can be up to 10 MB on phones and tablets. Keep only the columns or rows you need, then attach it again.',
      'big.json is 40 MB. JSON files can be up to 10 MB on phones and tablets. Keep only the records you need, then attach it again.',
    ].join(' ')
  );
});

test('a workbook that is too large and one that is damaged are both named', async () => {
  const { names, problem } = await attach(file('big.xlsx', 11), file('damaged.xlsx', 1));
  assert.deepEqual(names, []);
  assert.match(problem!, /^big\.xlsx is 11 MB\. .*Couldn't open damaged\.xlsx/);
});

test('a document is checked when it is attached, and a closed one is named', async () => {
  content = Buffer.from(wordFile(['Rent is due.'])).toString('base64');
  const { attachments, problem } = await readAttachments([file('lease.docx', 1)]);
  assert.deepEqual([attachments[0].mediaType, problem], [DOCX_MEDIA_TYPE, undefined]);

  content = 'YQ==';
  assert.equal(
    (await attach(file('lease.docx', 1))).problem,
    "Couldn't open lease.docx. Remove its password, or save a new copy in Word."
  );
  assert.equal(
    (await attach(file('lease.docx', 1), file('deck.pptx', 1))).problem,
    "Couldn't open lease.docx and 1 more. Remove their passwords, or save new copies."
  );
});

test('files in older and other formats are refused with what to do about each', () => {
  const describe = (...names: string[]) =>
    describeUnsupportedFiles(
      names.map((name) => file(name, 1, name.endsWith('.doc') ? 'application/msword' : '')),
      'No.'
    );
  assert.equal(describe('a.doc'), 'Open a.doc in Word, save it as .docx, then attach that.');
  assert.equal(
    describe('a.ppt', 'b.PPSX'),
    'Open a.ppt and 1 more in PowerPoint, save them as .pptx, then attach those.'
  );
  assert.equal(
    describe('a.xls', 'b.rtf', 'fine.docx', 'fine.pptx'),
    'Open a.xls in Excel, save it as .xlsx, then attach that. Open b.rtf in Word, save it as .docx, then attach that.'
  );
  assert.equal(describe('a.doc', 'b.zip'), 'No.');
  assert.equal(
    describe('a.pages', 'b.key'),
    'Open a.pages in Pages, export it as .docx, then attach that. Open b.key in Keynote, export it as .pptx, then attach that.'
  );
});

test('a drag of older files says what to save them as, where the new format is taken', () => {
  const any = () => true;
  assert.equal(getFormatToSaveAs(['application/msword'], any), '.docx');
  assert.equal(getFormatToSaveAs(['application/vnd.ms-powerpoint'], any), '.pptx');
  assert.equal(getFormatToSaveAs(['application/vnd.apple.pages'], any), '.docx');
  assert.equal(getFormatToSaveAs(['application/vnd.oasis.opendocument.spreadsheet'], any), '.xlsx');
  assert.equal(
    getFormatToSaveAs(['application/msword', 'application/vnd.ms-powerpoint'], any),
    undefined
  );
  assert.equal(getFormatToSaveAs([DOCX_MEDIA_TYPE], any), undefined);
  assert.equal(getFormatToSaveAs([], any), undefined);
  assert.equal(
    getFormatToSaveAs(['application/msword'], () => false),
    undefined
  );
});

test('files are known by their extension, and only those that are uploaded count for free models', () => {
  for (const [name, mediaType] of [
    ['a.DOCX', DOCX_MEDIA_TYPE],
    ['a.b.pptx', PPTX_MEDIA_TYPE],
    ['a.md', 'text/markdown'],
    ['a.csv', 'text/csv'],
    ['a.json', 'application/json'],
    ['docx', ''],
  ]) {
    assert.equal(getFileMediaType({ name, type: '' }), mediaType, name);
  }
  assert.equal(getFileMediaType({ name: 'a.txt', type: 'text/plain' }), 'text/plain');
  assert.equal(getUploadBytes({ mediaType: DOCX_MEDIA_TYPE, size: 5 * MB }), 0);
  assert.equal(getUploadBytes({ mediaType: 'application/pdf', size: MB }), MB);
});
