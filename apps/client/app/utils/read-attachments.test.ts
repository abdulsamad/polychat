// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { XLSX_MEDIA_TYPE } from '@/utils';
import { readAttachments } from './read-attachments';

const MB = 1024 * 1024;
let isTouch = false;
let read: string[] = [];

beforeEach(() => {
  isTouch = false;
  read = [];
});
Object.assign(globalThis, {
  window: { matchMedia: () => ({ matches: isTouch }) },
  FileReader: class {
    result = 'data:;base64,YQ==';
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

test('each data file has its limit, lower on touch devices, and one over it is never read', async () => {
  for (const [name, desktop, touch] of [
    ['a.csv', 25, 10],
    ['a.json', 25, 10],
    ['a.xlsx', 10, 5],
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
