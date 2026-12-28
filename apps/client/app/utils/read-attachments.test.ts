// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  DOCX_MEDIA_TYPE,
  getFileMediaType,
  PARQUET_MEDIA_TYPE,
  PDF_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import { parquetSamples } from './parquet/samples.test-helper';
import { parquetWorker, useParquetWorker } from './parquet/worker.test-helper';
import { wordFile } from './python/workbook.test-helper';
import {
  attachAgain,
  describeUnsupportedFiles,
  fitInChat,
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
    result = '';
    onload?: () => void;
    onerror?: () => void;
    readAsDataURL({ name, type }: File) {
      read.push(name);
      if (name?.startsWith('gone')) return queueMicrotask(() => this.onerror?.());
      this.result = `data:${type};base64,${content}`;
      queueMicrotask(() => this.onload?.());
    }
  },
});

const file = (name: string, megabytes: number, type = '') =>
  ({
    name,
    size: megabytes * MB,
    type,
    slice: (_start: number, _end: number, newType: string) => ({
      name,
      type: newType,
      arrayBuffer: async () =>
        new TextEncoder().encode(name.startsWith('damaged') ? 'YQ==' : '%PDF-1.7').buffer,
    }),
  }) as unknown as File;
const attach = async (...files: File[]) => {
  const { attachments, problem } = await readAttachments(files);
  return { names: attachments.map(({ name }) => name), problem };
};

test('each data, Office and PDF file has its limit, lower on touch devices, and one over it is never read', async () => {
  for (const [name, desktop, touch] of [
    ['a.csv', 100, 10],
    ['a.json', 100, 10],
    ['a.xlsx', 10, 5],
    ['a.docx', 25, 5],
    ['a.pptx', 25, 5],
    ['a.pdf', 100, 30],
    ['a.parquet', 100, 10],
  ] as const) {
    for (const [touchDevice, limit] of [
      [false, desktop],
      [true, touch],
    ] as const) {
      isTouch = touchDevice;
      read = [];
      const type = name.endsWith('.pdf') ? PDF_MEDIA_TYPE : '';
      const over = await attach(file(name, limit + 1 / MB, type));
      assert.deepEqual([over.names, read], [[], []], name);
      assert.match(over.problem!, new RegExp(`^${name} is ${limit}\\.1 MB\\..* ${limit} MB`));
      assert.equal(over.problem?.includes('phones and tablets'), touchDevice);

      await attach(file(name, limit, type));
      assert.deepEqual(read, [name]);
    }
  }
});

test('a chat holds so much, and a file attached again counts once', () => {
  const held = [
    { name: 'a.csv', mediaType: 'text/csv', size: 90 * MB },
    { name: 'a.csv', mediaType: 'text/csv', size: 90 * MB },
    { name: 'film.mp4', mediaType: 'video/mp4', size: 900 * MB },
  ];
  const fit = (files: File[]) => {
    const { fitting, problem } = fitInChat(files, held);
    return [fitting.map(({ name }) => name), problem];
  };
  assert.deepEqual(fit([file('a.csv', 90), file('b.csv', 100), file('c.docx', 10)]), [
    ['a.csv', 'b.csv', 'c.docx'],
    undefined,
  ]);
  assert.deepEqual(
    fit([
      file('b.csv', 100),
      file('c.docx', 11),
      file('d.pdf', 90, PDF_MEDIA_TYPE),
      file('e.png', 9),
    ]),
    [
      ['b.csv', 'e.png'],
      'A chat can hold up to 200 MB of data, Word, PowerPoint and PDF files. To use c.docx and 1 more, start a new chat.',
    ]
  );
});

test('a file too large for any chat is told its own limit, and takes no room from the others', async () => {
  const files = [file('huge.csv', 212), file('b.csv', 100), file('c.json', 100)];
  const { fitting, problem } = fitInChat(files, []);
  assert.deepEqual([fitting, problem], [files, undefined]);
  assert.ok((await attach(...fitting)).problem?.startsWith('huge.csv is 212 MB. CSV files'));
});

test('a file listed under another type by Windows is still held to its limit', async () => {
  const { problem } = await attach(file('A.CSV', 130, 'application/vnd.ms-excel'));
  assert.equal(
    problem,
    'A.CSV is 130 MB. CSV files can be up to 100 MB. Keep only the columns or rows you need, then attach it again.'
  );
  assert.ok((await attach(file('b.xlsx', 11, XLSX_MEDIA_TYPE))).problem?.includes('Excel'));
  assert.ok((await attach(file('c.json', 101))).problem?.includes('records'));
});

test('one is read after the other, under its own type, and not once it is no longer wanted', async () => {
  const [first, second, third] = ['1.CSV', '2.csv', '3.csv'].map((name) =>
    file(name, 1, 'application/vnd.ms-excel')
  );
  const { attachments, problem } = await readAttachments(
    [first, second, third],
    // Taken out while it is read, and before.
    (one) => one === first || (one === second && !read.includes('2.csv'))
  );
  assert.deepEqual(read, ['1.CSV', '2.csv']);
  assert.deepEqual(
    [attachments.map(({ dataUrl }) => dataUrl), problem],
    [['data:text/csv;base64,YQ=='], undefined]
  );
});

test('one taken out once it was read, while a later one is, stays out', async () => {
  const [first, second] = [file('1.csv', 1), file('2.csv', 1)];
  const { attachments } = await readAttachments(
    [first, second],
    (one) => one === second || !read.includes('2.csv')
  );
  assert.deepEqual(
    attachments.map(({ name }) => name),
    ['2.csv']
  );
});

test('one that cannot be read is named, and the others are attached', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await attach(file('a.csv', 1), file('gone.csv', 1), file('b.csv', 1)), {
    names: ['a.csv', 'b.csv'],
    problem: "Couldn't read gone.csv. Check that you can still open it, then try again.",
  });
});

test('a file of an earlier message is attached again, unless this browser lost it', async () => {
  const earlier = { id: 'a', name: 'a.csv', mediaType: 'text/csv', size: 1 } as const;
  const { attachments, problem } = await readAttachments([
    attachAgain({ ...earlier, dataUrl: 'data:text/csv;base64,YQ==' }),
    attachAgain({ ...earlier, id: 'b', name: 'b.csv', dataUrl: '', fileId: '0'.repeat(64) }),
  ]);
  assert.deepEqual(
    [attachments.map(({ name, size }) => [name, size]), problem],
    [[['a.csv', 1]], 'This file is no longer in this browser.']
  );
  assert.notEqual(attachments[0].id, 'a');
});

test('the files that fit are attached, and the message covers each kind that does not', async () => {
  isTouch = true;
  const { names, problem } = await attach(
    file('big.csv', 11),
    file('small.csv', 1),
    file('bigger.csv', 12),
    file('big.json', 40),
    file('photo.png', 60, 'image/png'),
    file('report.pdf', 30, 'application/pdf')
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

test('a PDF that is none is named, and not attached', async () => {
  const pdf = (name: string) => file(name, 1, PDF_MEDIA_TYPE);
  assert.deepEqual(await attach(pdf('a.pdf'), pdf('damaged.pdf')), {
    names: ['a.pdf'],
    problem: "Couldn't open damaged.pdf. Check that it opens, then attach a new copy.",
  });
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

test('an old Office file under a new name is told from one with a password', async () => {
  const entry = (name: string) => Buffer.from(name.padEnd(32, '\0'), 'utf16le');
  const old = (name: string, ...parts: string[]) =>
    new File(
      [
        Buffer.concat([
          Buffer.from('d0cf11e0a1b11ae1', 'hex'),
          Buffer.alloc(504),
          ...parts.map(entry),
        ]),
      ],
      name
    );
  const describe = async (...files: File[]) => (await attach(...files)).problem;

  assert.equal(
    await describe(old('deck.pptx', 'PowerPoint Document')),
    'deck.pptx is an old PowerPoint file, only named .pptx. Open it in PowerPoint, save it as .pptx, then attach that.'
  );
  // The app is the one that made it, not the one its name says.
  assert.equal(
    await describe(old('deck.pptx', 'WordDocument')),
    'deck.pptx is an old Word file, only named .pptx. Open it in Word, save it as .docx, then attach that.'
  );
  // An old Word file with a workbook inside it.
  assert.match((await describe(old('a.docx', 'Workbook', 'WordDocument')))!, /old Word file/);
  assert.match((await describe(old('a.xlsx', 'Book')))!, /old Excel file/);
  assert.equal(
    await describe(old('a.xlsx', 'Workbook'), old('b.xlsx', 'Workbook')),
    'a.xlsx and 1 more are old Excel files, only named like new ones. Open them in Excel, save them as .xlsx, then attach those.'
  );
  assert.equal(
    await describe(old('deck.pptx', 'EncryptionInfo', 'EncryptedPackage')),
    "Couldn't open deck.pptx. Remove its password, or save a new copy in PowerPoint."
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

test('a Parquet file is opened once before it is attached, and one that can not be says why', async () => {
  useParquetWorker();
  const parquet = (name: string, sample: string) =>
    new File([Buffer.from(sample, 'base64')], name, { type: '' });
  const { attachments, problem } = await readAttachments([
    parquet('good.parquet', parquetSamples.pandas),
    parquet('empty.parquet', parquetSamples.empty),
    parquet('locked.parquet', parquetSamples.locked),
    parquet('nothing.parquet', ''),
    parquet('list.parquet', btoa('id,name')),
    parquet('locked-2.parquet', parquetSamples.lockedColumn),
    parquet('list-2.parquet', btoa('id')),
    parquet('list-3.parquet', btoa('name')),
  ]);
  // One without rows is a table all the same.
  assert.deepEqual(
    attachments.map(({ name, mediaType }) => [name, mediaType]),
    [
      ['good.parquet', PARQUET_MEDIA_TYPE],
      ['empty.parquet', PARQUET_MEDIA_TYPE],
    ]
  );
  assert.equal(
    problem,
    "locked.parquet and 1 more are encrypted. Save copies without encryption, then attach those. nothing.parquet is empty. Save it again, then attach the new copy. list.parquet and 2 more aren't Parquet files, only named like them. Attach them under their real names."
  );
  // What reads it couldn't load, which says nothing about the file.
  parquetWorker.isBroken = true;
  assert.equal((await attach(parquet('good.parquet', parquetSamples.pandas))).problem, undefined);
  parquetWorker.isBroken = false;
});
