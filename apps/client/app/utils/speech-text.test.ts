import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitIntoUtterances, takeSpeech } from './speech-text';

/** Reads a reply that arrives a few characters at a time, as from a stream. */
const readInParts = (content: string, size: number) => {
  const said: string[] = [];
  let next = 0;
  for (let length = size; length < content.length + size; length += size) {
    const isDone = length >= content.length;
    const taken = takeSpeech(content.slice(0, length), next, isDone);
    said.push(...taken.utterances);
    next = taken.next;
  }
  return said;
};

test('says a sentence once it is whole, and the rest at the end', () => {
  assert.deepEqual(takeSpeech('It is late. Go to', 0, false), {
    utterances: ['It is late.'],
    next: 12,
  });
  assert.deepEqual(takeSpeech('It is late. Go to bed', 12, true).utterances, ['Go to bed']);
  // The dot could be the start of "3.14".
  assert.deepEqual(takeSpeech('About 3.', 0, false).utterances, []);
});

test('leaves out code, formulas and tables, however the reply arrives', () => {
  const reply = [
    '## The plan',
    'Run **this** first. Then wait.',
    '```js',
    'const a = 1. And b.',
    '```',
    '| A | B |',
    '| --- | --- |',
    '| One. Two | 2 |',
    '$$',
    'E = mc^2',
    '$$',
    '1. Open the [door](https://example.com/a).',
    '2. Walk in',
    'That is all.',
  ].join('\n');
  for (const size of [1, 3, 7, 50, 1000]) {
    assert.equal(
      readInParts(reply, size).join(' '),
      'The plan Run this first. Then wait. Open the door. Walk in That is all.',
      `in parts of ${size}`
    );
  }
});

test('code that never closes is not said', () => {
  assert.deepEqual(readInParts('Here:\n```js\nconst a = 1;', 4), ['Here:']);
});

test('knows the ends of Hindi, Urdu and Arabic sentences', () => {
  assert.equal(takeSpeech('नमस्ते। आप', 0, false).utterances.length, 1);
  assert.equal(takeSpeech('آپ کیسے ہیں؟ میں', 0, false).utterances.length, 1);
  assert.equal(takeSpeech('یہ ٹھیک ہے۔ اب', 0, false).utterances.length, 1);
});

test('keeps every word of a long text, in parts of at most 180 characters', () => {
  const long = `It is 3.14 today, ${'and then we walked on, '.repeat(30)}until night. ${'word '.repeat(60)}`;
  const parts = splitIntoUtterances(long);
  assert.ok(parts.every((part) => part.length <= 180));
  assert.equal(parts.join(' '), long.trim().replace(/\s+/g, ' '));
  const chinese = '\u6211\u4eec\u8d70\u5427\u3002'.repeat(80);
  assert.equal(splitIntoUtterances(chinese).join('').replace(/\s/g, ''), chinese);
});

test('a link is said whole', () => {
  assert.deepEqual(readInParts('Ask [Dr. Lee](https://example.com/a) now. Then go.', 1), [
    'Ask Dr. Lee now.',
    'Then go.',
  ]);
});
