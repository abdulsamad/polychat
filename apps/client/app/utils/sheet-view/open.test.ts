// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { ImageAttachment } from 'utils';

import { openSheets, type SheetAnswer } from './index';

type Request = { id: number; at?: number; file?: string };
const workers: FakeWorker[] = [];
class FakeWorker {
  asked: Request[] = [];
  isEnded = false;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  constructor() {
    workers.push(this);
  }
  postMessage(request: Request) {
    this.asked.push(request);
  }
  terminate() {
    this.isEnded = true;
  }
  answer(at: number) {
    const { id } = this.asked.find((request) => request.at === at)!;
    this.onmessage?.({ data: { id, answer: { at } } });
  }
}
Object.assign(globalThis, {
  Worker: FakeWorker,
  window: { matchMedia: () => ({ matches: false }) },
});
beforeEach(() => void workers.splice(0));

const file = { id: 'a', name: 'a.xlsx', dataUrl: 'data:,x', size: 1 } as unknown as ImageAttachment;
const settle = () => new Promise((resolve) => setImmediate(resolve));
const atOf = (answer: SheetAnswer) => ('at' in answer ? answer.at : answer.problem);

test('each sheet asked for gets its own answer, in whatever order they come', async () => {
  const sheets = openSheets(file);
  const first = sheets.read(0);
  await settle();
  const second = sheets.read(1);
  const third = sheets.read(2);
  await settle();
  assert.equal(workers.length, 1);
  assert.deepEqual(
    workers[0].asked.map(({ file }) => Boolean(file)),
    [true, false, false]
  );
  for (const at of [2, 0, 1]) workers[0].answer(at);
  assert.deepEqual((await Promise.all([first, second, third])).map(atOf), [0, 1, 2]);
  sheets.close();
  assert.ok(workers[0].isEnded);
});

test('a broken worker answers all that wait, and the next one gets the file again', async () => {
  const sheets = openSheets(file);
  const first = sheets.read(0);
  await settle();
  const second = sheets.read(1);
  await settle();
  workers[0].onerror?.();
  assert.deepEqual((await Promise.all([first, second])).map(atOf), ['unavailable', 'unavailable']);
  void sheets.read(1);
  await settle();
  assert.equal(workers.length, 2);
  assert.ok(workers[1].asked[0].file);
  sheets.close();
});
