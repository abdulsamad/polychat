// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canWrap, cutText, fitNames, wrapText } from './chart-labels';

const measure = (text: string) => Array.from(text).length;
const within = (width: number) => (text: string) => measure(text) <= width;
const fit = (names: string[], width: number, most: 1 | 2) =>
  names.map((name) => fitNames(names, width, measure, most).get(name));

test('a cut keeps the start and the end of a name', () => {
  const names = ['Customer Support Europe', 'Customer Support Asia', 'Customer Support Americas'];
  assert.deepEqual(fit(names, 16, 1), [
    ['Custome...Europe'],
    ['Custome...t Asia'],
    ['Custome...ericas'],
  ]);
  assert.deepEqual(fit(['Webcam', 'Support Europe, Middle East and Africa'], 16, 2), [
    ['Webcam'],
    ['Support Europe,', 'Middle...Africa'],
  ]);
});

test('a thousand long names that are alike are fitted at once', () => {
  let count = 0;
  const names = Array.from(
    { length: 1000 },
    (_, at) => `https://shop.example.com/${'a/'.repeat(50)}${at}`
  );
  const fitted = fitNames(names, 30, (text) => (count++, text.length), 1);
  assert.match(fitted.get(names[999])?.[0] ?? '', /^https.*999$/);
  assert.ok(count < 1000 * 12, `${count}`);
});

test('a name breaks between words, and inside one only when it must', () => {
  assert.deepEqual(wrapText('Research and Development', within(12)), [
    'Research and',
    'Development',
  ]);
  assert.deepEqual(wrapText('Home/Garden/Outdoor', within(12)), ['Home/Garden/', 'Outdoor']);
  assert.deepEqual(wrapText('カスタマーサポート', within(5)), ['カスタマー', 'サポート']);
  assert.deepEqual(fit(['Home/Garden/Outdoor/Furniture'], 12, 2), [
    ['Home/Garden/', 'Outdo...ture'],
  ]);
  assert.ok(canWrap(['Local bikes'], within(6), 2));
  assert.ok(!canWrap(['February'], within(6), 2), 'a word would break');
  assert.ok(!canWrap(['a b c'], within(1), 2), 'it takes three lines');
});

test('a cut never splits a character', () => {
  assert.equal(
    cutText('👩‍👩‍👧 family', (text) => text.length <= 12),
    '👩‍👩‍👧...y'
  );
  assert.equal(cutText('short', within(5)), 'short');
});
