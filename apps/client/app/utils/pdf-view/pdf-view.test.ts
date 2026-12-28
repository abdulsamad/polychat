// Bundle with esbuild like chat-queue.test.ts, then run node's test runner.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// Read here by the same code that the page gives to a worker.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';

import { makePdf } from '@/utils/pdf-text/pdf.test-helper';
import { PdfTextError } from '@/utils/pdf-text/read';
import {
  findPage,
  getDrawScale,
  getPageTops,
  getReadPage,
  PAGE_GAP,
  toOffset,
  toPlace,
} from './layout';
import { openPdfView } from './open';

const open = (bytes: Uint8Array, signal = new AbortController().signal) =>
  openPdfView(bytes, {
    pdfjs,
    signal,
    isTouch: false,
    readData: () => Promise.reject(new Error('Nothing else is needed')),
  });
const failsWith = (problem: string) => (error: unknown) =>
  error instanceof PdfTextError && error.problem === problem;

test('a file opens with its page count and sizes, and more pages than can be shown are cut', async () => {
  const view = await open(makePdf(['One', 'Two']));
  assert.deepEqual([view.pageCount, view.shownCount], [2, 2]);
  assert.deepEqual(view.firstSize, { width: 612, height: 792 });
  view.close();

  const long = await open(makePdf(Array.from({ length: 2_001 }, () => '')));
  assert.deepEqual([long.pageCount, long.shownCount], [2_001, 2_000]);
  long.close();
});

test('a page gives its text, and nothing once it is out of sight or closed', async () => {
  const view = await open(makePdf(['First page', '']));
  const { signal } = new AbortController();
  assert.equal(await view.readText(1, signal), 'First page');
  assert.equal(await view.readText(2, signal), '');
  assert.equal(await view.readText(9, signal), undefined);
  assert.equal(await view.readText(1, AbortSignal.abort()), undefined);
  view.close();
  assert.equal(await view.readText(1, signal), undefined);
});

test('a damaged file says so', async () => {
  const text = new TextEncoder();
  await assert.rejects(open(text.encode('%PDF-1.7 and nothing more')), failsWith('damaged'));
  // pdf.js opens one without pages.
  await assert.rejects(open(makePdf([])), failsWith('damaged'));
});

test('a file that never opens is stopped, and its worker with it', async () => {
  const ended: string[] = [];
  let answer = () => {};
  const stuck = {
    VerbosityLevel: pdfjs.VerbosityLevel,
    PDFWorker: class {},
    getDocument: () => ({
      promise: new Promise(() => {}),
      destroy: () =>
        new Promise<void>((resolve) => {
          ended.push('task');
          answer = resolve;
        }),
    }),
  } as unknown as typeof pdfjs;
  const worker = {
    addEventListener: () => {},
    terminate: () => ended.push('worker'),
  } as unknown as Worker;
  const opening = openPdfView(new Uint8Array(1), {
    pdfjs: stuck,
    worker,
    signal: new AbortController().signal,
    openMs: 1,
    isTouch: false,
    readData: () => Promise.reject(new Error('Not asked for')),
  });
  await assert.rejects(opening, failsWith('too-slow'));
  // Its fonts are only removed while the worker can still answer.
  assert.deepEqual(ended, ['task']);
  answer();
  await new Promise(setImmediate);
  assert.deepEqual(ended, ['task', 'worker']);
});

test('closing the view while the file opens ends it', async () => {
  const controller = new AbortController();
  const opening = open(makePdf(['One']), controller.signal);
  controller.abort();
  await assert.rejects(opening, { name: 'AbortError' });
});

const portrait = { width: 600, height: 800 };
const landscape = { width: 800, height: 600 };

test('pages follow each other, and each height belongs to one', () => {
  const tops = getPageTops([portrait, landscape, portrait], 300);
  assert.deepEqual(tops, [PAGE_GAP, 424, 661, 1073]);
  assert.equal(findPage(tops, -50), 0);
  assert.equal(findPage(tops, 423), 0);
  assert.equal(findPage(tops, 424), 1);
  assert.equal(findPage(tops, 9_999), 2);
});

test('the page being read is the first one mostly in view, and the last one at the end', () => {
  const slides = getPageTops(
    Array.from({ length: 6 }, () => ({ width: 16, height: 9 })),
    366
  );
  assert.equal(getReadPage(slides, 0, 640), 0);
  assert.equal(getReadPage(slides, slides[2] - PAGE_GAP, 640), 2);
  assert.equal(getReadPage(slides, slides[2] + 150, 640), 3);
  assert.equal(getReadPage(slides, slides[6] - 640, 640), 5);
  const tall = getPageTops([{ width: 1, height: 10 }, portrait], 300);
  assert.equal(getReadPage(tall, 1_000, 640), 0);
});

test('what is being read stays when pages above get another size, or all are zoomed', () => {
  const guessed = getPageTops([portrait, portrait, portrait], 300);
  const place = toPlace(guessed, guessed[2] + 100);
  assert.deepEqual(place, { page: 2, part: 0.25 });
  assert.equal(toOffset(getPageTops([landscape, landscape, portrait], 300), place), 586);
  const zoomed = getPageTops([portrait, portrait, portrait], 600);
  assert.equal(toOffset(zoomed, place), zoomed[2] + 200);
});

test('a page of an impossible shape has a height and a canvas that browsers take', () => {
  const [, end] = getPageTops([{ width: 1, height: 14_400 }], 700);
  assert.ok(end < 22_000);
  const shown = { shownWidth: 700, density: 2, maxPixels: 16_000_000 };
  assert.equal(getDrawScale({ width: 700, height: 900 }, shown), 2);
  for (const size of [
    { width: 14_400, height: 14_400 },
    { width: 100, height: 14_400 },
  ]) {
    const scale = getDrawScale(size, { ...shown, density: 10 });
    assert.ok(size.width * scale * size.height * scale <= 16_000_001);
    assert.ok(size.height * scale <= 16_000);
  }
});
