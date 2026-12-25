// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { ImageAttachment } from 'utils';

import { XLSX_MEDIA_TYPE } from '@/utils';

import {
  getDataChecks,
  isCheckedUnasked,
  requestDataCheck,
  stopDataCheck,
  waitForDataCheck,
} from './index';

mock.timers.enable({ apis: ['setTimeout'] });

type Way = 'answers' | 'hangs' | 'breaks' | 'is refused';
let way: Way = 'answers';
let isTouch = false;
let sent: string[] = [];
let live = 0;
let most = 0;

class FakeWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  way = way;
  constructor() {
    if (way === 'is refused') throw new Error();
    live += 1;
    most = Math.max(most, live);
  }
  postMessage({ file }: { file: string }) {
    sent.push(file.slice(file.indexOf(',') + 1));
    if (this.way === 'answers')
      queueMicrotask(() => this.onmessage?.({ data: { failure: 'empty' } }));
    if (this.way === 'breaks') queueMicrotask(() => this.onerror?.());
  }
  terminate() {
    live -= 1;
  }
}
Object.assign(globalThis, {
  Worker: FakeWorker,
  window: { matchMedia: () => ({ matches: isTouch }) },
});

const tick = async (ms = 1) => {
  // Each file that ends starts the next one.
  for (let turn = 0; turn < 5; turn += 1) {
    mock.timers.tick(turn ? 1 : ms);
    for (let at = 0; at < 5; at += 1) await null;
  }
};
const makeFile = (id: string, base64 = btoa(id), mediaType = 'text/csv'): ImageAttachment => ({
  id,
  name: `${id}.csv`,
  mediaType,
  size: base64.length,
  dataUrl: `data:${mediaType};base64,${base64}`,
});
const look = (attachment: ImageAttachment, table?: number) => {
  const state = getDataChecks(attachment).get(table);
  return state?.status === 'done' && 'failure' in state.result
    ? state.result.failure
    : (state?.status ?? 'none');
};

beforeEach(() => {
  way = 'answers';
  sent = [];
});

test('one check runs at a time, in order, and what someone looks at goes first', async () => {
  way = 'hangs';
  const [a, b, c] = ['a', 'b', 'c'].map((id) => makeFile(id));
  for (const attachment of [a, b]) requestDataCheck({ attachment });
  await tick();
  assert.deepEqual([look(a), look(b)], ['checking', 'waiting']);
  requestDataCheck({ attachment: c }, true);
  way = 'answers';
  stopDataCheck({ attachment: a });
  await tick();
  assert.deepEqual([look(a), look(b), look(c)], ['stopped', 'empty', 'empty']);
  assert.deepEqual(sent.map(atob), ['a', 'c', 'b']);
  assert.deepEqual([most, live], [1, 0]);
});

test('closing the report leaves the check to the chip, and the last to leave ends it', async () => {
  way = 'hangs';
  const attachment = makeFile('chip');
  const leaveChip = waitForDataCheck({ attachment });
  await tick();
  const leaveReport = waitForDataCheck({ attachment }, true);
  leaveReport();
  await tick();
  assert.deepEqual([look(attachment), live], ['checking', 1]);
  leaveChip();
  assert.deepEqual([look(attachment), live], ['none', 0]);
  // Another sheet is a check of its own.
  const leaveSheet = waitForDataCheck({ attachment, table: 1 }, true);
  waitForDataCheck({ attachment }, true)();
  await tick();
  assert.deepEqual([look(attachment), look(attachment, 1)], ['none', 'checking']);
  leaveSheet();
});

test('a check that was stopped starts again only when asked', async () => {
  way = 'hangs';
  const attachment = makeFile('stopped');
  waitForDataCheck({ attachment }, true);
  await tick();
  stopDataCheck({ attachment });
  way = 'answers';
  requestDataCheck({ attachment });
  await tick();
  assert.equal(look(attachment), 'stopped');
  requestDataCheck({ attachment }, true);
  await tick();
  assert.equal(look(attachment), 'empty');
  // Known now, so it isn't read twice.
  requestDataCheck({ attachment }, true);
  await tick();
  assert.equal(sent.length, 2);
});

test('a check that hangs or breaks lets the next one go', async () => {
  way = 'hangs';
  const [slow, broken, refused, fine] = ['s', 'b', 'r', 'f'].map((id) => makeFile(id));
  requestDataCheck({ attachment: slow });
  await tick();
  await tick(29_000);
  assert.equal(look(slow), 'checking');
  way = 'breaks';
  requestDataCheck({ attachment: broken });
  await tick(1_000);
  assert.deepEqual([look(slow), look(broken)], ['too-slow', 'unavailable']);
  way = 'is refused';
  requestDataCheck({ attachment: refused });
  await tick();
  assert.equal(look(refused), 'unavailable');
  way = 'answers';
  requestDataCheck({ attachment: fine });
  // It may start the next time.
  requestDataCheck({ attachment: refused });
  await tick();
  assert.deepEqual([look(fine), look(refused), live], ['empty', 'empty', 0]);
});

test('big files wait to be asked for, and a CSV file is read in part', async () => {
  const most5 = 5 * 1024 * 1024;
  assert.equal(isCheckedUnasked({ ...makeFile('small'), size: most5 }), true);
  assert.equal(isCheckedUnasked({ ...makeFile('big'), size: most5 + 1 }), false);
  const size = 24 * 1024 * 1024;
  const base64 = 'QUFB'.repeat(size / 3);
  const json = makeFile('json', `${base64}QUFB`, 'application/json');
  const csv = makeFile('csv', `${base64}QUFB`);
  const whole = makeFile('whole', base64, 'application/json');
  // What is unpacked of a workbook has limits of its own.
  const book = makeFile('book', `${base64}QUFB`, XLSX_MEDIA_TYPE);
  for (const attachment of [json, csv, whole, book]) requestDataCheck({ attachment });
  await tick();
  assert.equal(look(json), 'too-big');
  assert.deepEqual(
    sent.map(({ length }) => length),
    [base64.length, base64.length, base64.length + 4]
  );

  // A phone can hold a file from a computer, through a backup.
  isTouch = true;
  sent = [];
  for (const attachment of [{ ...csv }, { ...whole }]) requestDataCheck({ attachment });
  await tick();
  isTouch = false;
  assert.deepEqual(
    sent.map((file) => Math.floor(file.length * 0.75)),
    [10 * 1024 * 1024 - 1]
  );
});
