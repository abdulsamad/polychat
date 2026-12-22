// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/stream-fade.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/stream-fade.test.mjs
//   node --test /tmp/stream-fade.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  STREAM_FADE_CLASS,
  STREAM_FADE_MS,
  STREAM_FADE_SPREAD_MS,
  createFadeTracker,
  rehypeStreamFade,
  splitFadingText,
  type FadeEntry,
} from './stream-fade';

const settledAt = (entries: FadeEntry[]) => entries[0].length;

test('text fades until it has been shown for a full fade', () => {
  const tracker = createFadeTracker(0);
  tracker.record(10, 1000);
  tracker.record(20, 1060);
  assert.equal(settledAt(tracker.read(20, 1060)), 0);
  // The first 10 characters have been shown long enough; the next 10 are still fading.
  assert.equal(settledAt(tracker.read(20, 1000 + STREAM_FADE_MS)), 10);
  assert.equal(settledAt(tracker.read(20, 1060 + STREAM_FADE_MS)), 20);
});

test('text it starts with is settled', () => {
  const tracker = createFadeTracker(50);
  assert.deepEqual(tracker.read(60, 1010), [
    { length: 50, time: -Infinity },
    { length: 60, time: 1010 },
  ]);
});

test('reading records nothing: text that was never shown still fades when it is', () => {
  const tracker = createFadeTracker(0);
  tracker.read(40, 1000);
  // A render that was dropped, then the same text shown long after.
  const entries = tracker.read(40, 5000);
  assert.equal(settledAt(entries), 0);
  assert.deepEqual(entries.at(-1), { length: 40, time: 5000 });
});

test('the same length recorded twice (a repeated effect) changes nothing', () => {
  const tracker = createFadeTracker(0);
  tracker.record(10, 1000);
  tracker.record(10, 1001);
  assert.deepEqual(tracker.read(10, 1002), [
    { length: 0, time: -Infinity },
    { length: 10, time: 1000 },
  ]);
});

test('replaced text starts over with nothing fading', () => {
  const tracker = createFadeTracker(0);
  tracker.record(40, 1000);
  assert.deepEqual(tracker.read(5, 1010), [{ length: 5, time: -Infinity }]);
  tracker.record(5, 1010);
  assert.equal(settledAt(tracker.read(5, 1020)), 5);
});

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** A text node at `offset` in the source (none: made up by the parser). */
const text = (value: string, offset?: number): Node => ({
  type: 'text',
  value,
  ...(offset === undefined
    ? {}
    : { position: { start: { offset }, end: { offset: offset + value.length } } }),
});
const el = (tagName: string, children: Node[], start?: number, end?: number): Node => ({
  type: 'element',
  tagName,
  children,
  ...(start === undefined ? {} : { position: { start: { offset: start }, end: { offset: end } } }),
});
/** A top-level block holding one text node at `offset`. */
const block = (tagName: string, value: string, offset = 0) =>
  el(tagName, [text(value, offset)], offset, offset + value.length);
const ARRIVED = 1000;
const runAt = (now: number, entries: FadeEntry[], ...blocks: Node[]) => {
  rehypeStreamFade({ entries, now })(el('root', blocks));
  return blocks;
};
const run = (entries: FadeEntry[], ...blocks: Node[]) => runAt(ARRIVED, entries, ...blocks);

const words = (node: Node) =>
  node.children!.map((child) => ({
    word: child.children?.[0]?.value ?? child.value,
    fades: Boolean(
      (child.properties?.className as string[] | undefined)?.includes(STREAM_FADE_CLASS)
    ),
  }));

const delays = (node: Node) => node.children!.map((child) => child.properties?.dataStart as number);

/** Settled up to `from`, then one arrival up to `to`. */
const arrival = (from: number, to: number): FadeEntry[] => [
  { length: from, time: -Infinity },
  { length: to, time: ARRIVED },
];

test('splits text into word spans and fades only words at or after the settled offset', () => {
  const [p] = run(arrival(6, 15), block('p', 'Hello brave new'));
  assert.deepEqual(words(p), [
    { word: 'Hello ', fades: false },
    { word: 'brave ', fades: true },
    { word: 'new', fades: true },
  ]);
  assert.ok(p.children!.every((child) => child.tagName === 'span'));
});

test('blocks with nothing fading stay plain text', () => {
  const [first, second] = run(arrival(12, 20), block('p', 'First para.'), block('p', 'Second', 13));
  assert.deepEqual(first.children, [text('First para.', 0)]);
  assert.equal(second.children![0].tagName, 'span');
});

test('a finished reply, once its last fade is over, is not split at all', () => {
  const [p] = run([{ length: 9, time: -Infinity }], block('p', 'all done.'));
  assert.deepEqual(p.children, [text('all done.', 0)]);
  const [q] = run([], block('p', 'all done.'));
  assert.deepEqual(q.children, [text('all done.', 0)]);
});

test('offsets are measured from the end of a text node, exact where text arrives', () => {
  // A quote's `> ` markers make the text shorter than its source; the start would be 2 off.
  const quote = el(
    'blockquote',
    [el('p', [{ ...text('one two'), position: { start: { offset: 2 }, end: { offset: 11 } } }])],
    0,
    11
  );
  run(arrival(8, 11), quote);
  assert.deepEqual(words(quote.children![0]), [
    { word: 'one ', fades: false },
    { word: 'two', fades: true },
  ]);
});

test('leaves code, math and whitespace between blocks alone', () => {
  const code = el('code', [text('const a = 1', 0)]);
  const list = el('ul', [text('\n', 12), el('li', [text('item', 14)]), text('\n', 18)], 12, 19);
  run(arrival(0, 19), el('pre', [code], 0, 11), list);
  assert.deepEqual(code.children, [text('const a = 1', 0)]);
  assert.equal(list.children![0].type, 'text');
  assert.equal(list.children![2].type, 'text');
  assert.equal(list.children![1].children![0].tagName, 'span');
});

test('text without a source offset never fades', () => {
  const p = el('p', [text('made up')], 0, 7);
  run(arrival(0, 7), p);
  assert.ok(words(p).every(({ fades }) => !fades));
});

test('words of one arrival are spread out, and keep their delay as more text arrives', () => {
  const value = 'One two three four five six seven eight nine ten eleven twelve thirteen';
  const entries = arrival(0, value.length);
  const [p] = run(entries, block('p', value));
  const first = delays(p);
  assert.equal(first[0], 0);
  assert.ok(first.every((delay, index) => index === 0 || delay > first[index - 1]));
  assert.ok(first.at(-1)! <= STREAM_FADE_SPREAD_MS);

  const [longer] = run(
    [...entries, { length: value.length + 9, time: 1060 }],
    block('p', `${value} fourteen`)
  );
  assert.deepEqual(delays(longer).slice(0, first.length), first);
});

test('fast updates appear in order: each is spread over no longer than the gap before it', () => {
  const value = 'word '.repeat(27).trim();
  const entries: FadeEntry[] = [0, 45, 90, 134].map((length, index) => ({
    length,
    time: ARRIVED + index * 60,
  }));
  const [p] = run(entries, block('p', value));
  const starts = delays(p);
  assert.ok(starts.every((start, index) => index === 0 || start >= starts[index - 1]));
});

test('a word already fading starts before now, by as long as it has been fading', () => {
  const entries = arrival(0, 9);
  const [p] = run(entries, block('p', 'some word'));
  const [later] = runAt(
    ARRIVED + 200,
    entries,
    el('p', [el('strong', [text('some word', 0)])], 0, 9)
  );
  assert.deepEqual(
    delays(later.children![0]),
    delays(p).map((start) => start - 200)
  );
});

test('text without spaces is split into short runs that only grow at the end', () => {
  const [p] = run(arrival(0, 11), block('p', '海洋是地球上最大的水体'));
  assert.deepEqual(
    words(p).map(({ word }) => word),
    ['海洋是地', '球上最大', '的水体']
  );
});

test('Thai marks stay with their letter', () => {
  const value = 'ที่นี่คือประเทศไทย';
  const [p] = run(arrival(0, value.length), block('p', value));
  const pieces = words(p).map(({ word }) => word!);
  assert.equal(pieces.join(''), value);
  assert.ok(pieces.every((piece) => !/^\p{M}/u.test(piece)));
});

test('plain text splits into what settled and the words still fading', () => {
  const { settled, words } = splitFadingText('Hello brave new', arrival(6, 15), ARRIVED);
  assert.equal(settled, 'Hello ');
  assert.deepEqual(
    words.map(({ word, offset }) => [word, offset]),
    [
      ['brave ', 6],
      ['new', 12],
    ]
  );
  assert.ok(words[1].start > words[0].start);
});

test('plain text never loses a character, and a word cut by an update settles whole', () => {
  const text = 'One  two\n\nthree 海洋是地球上 four';
  for (let from = 0; from <= text.length; from += 1) {
    const { settled, words } = splitFadingText(text, arrival(from, text.length), ARRIVED);
    assert.equal(settled + words.map(({ word }) => word).join(''), text);
    assert.ok(words.every(({ offset }) => offset >= from));
  }
  assert.equal(splitFadingText('streaming', arrival(6, 9), ARRIVED).settled, 'streaming');
});
