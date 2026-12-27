// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMarkReader, withoutMarks } from './marks';

const isGiven = (mark: string) => mark !== 'S9';

const readInParts = (parts: string[], given = isGiven) => {
  const reader = createMarkReader(given);
  const read = [...parts.map(reader.push), reader.end()];
  return { text: read.map(({ text }) => text).join(''), marks: read.flatMap(({ marks }) => marks) };
};

const CASES: [name: string, written: string, text: string, marks: [string, number][]][] = [
  ['at the end of a sentence', 'Thirty days [S1].', 'Thirty days.', [['S1', 11]]],
  [
    'several',
    'A [S1][S2], B [S3, S12].',
    'A, B.',
    [
      ['S1', 1],
      ['S2', 1],
      ['S3', 4],
      ['S12', 4],
    ],
  ],
  [
    'at the start of a list item',
    '- [S1] first\n- two [S2]',
    '-  first\n- two',
    [
      ['S1', 2],
      ['S2', 14],
    ],
  ],
  ['a link', '[S1](https://a.example)', '[S1](https://a.example)', []],
  ['the address of a link', '[S1]: https://a.example', '[S1]: https://a.example', []],
  ['one that was not given', '[S9] -> [EC2], **[S9]**', '[S9] -> [EC2], **[S9]**', []],
  ['one of two that was given', 'A [S9, S1].', 'A.', [['S1', 1]]],
  [
    'with a page',
    'A [S1, page 3], b [S2 p. 4-5; S3], c [S4 pages].',
    'A, b, c [S4 pages].',
    [
      ['S1', 1],
      ['S2', 4],
      ['S3', 4],
    ],
  ],
  [
    'in other brackets',
    'A \u3010S1\u3011 and ([S2]).',
    'A and.',
    [
      ['S1', 1],
      ['S2', 5],
    ],
  ],
  [
    'in bold, after it and at its end',
    'A **[S1]**. **B** [S2]. **C [S3]**. **D**[S4] _[S5]_',
    'A. **B**. **C**. **D**',
    [
      ['S1', 1],
      ['S2', 8],
      ['S3', 13],
      ['S4', 22],
      ['S5', 22],
    ],
  ],
  [
    'in a table',
    '| [S1] a | b [S2] |',
    '|  a | b |',
    [
      ['S1', 2],
      ['S2', 8],
    ],
  ],
  ['after many spaces', 'a            [S1]b', 'a    b', [['S1', 5]]],
  [
    'other brackets',
    'See [Section 1], a[0], [S] and [Sx1].',
    'See [Section 1], a[0], [S] and [Sx1].',
    [],
  ],
  [
    'code',
    'Use `x[S1]` and\n```\ny[S2]\n```\nthen [S3].',
    'Use `x[S1]` and\n```\ny[S2]\n```\nthen.',
    [['S3', 34]],
  ],
  ['a longer fence', '````\n```\n[S1]\n````\nEnd [S2]', '````\n```\n[S1]\n````\nEnd', [['S2', 22]]],
  ['a backtick alone', 'A ` here.\n\nThen [S1].', 'A ` here.\n\nThen.', [['S1', 15]]],
  ['never finished', 'Text [S1', 'Text [S1', []],
];

for (const [name, written, text, marks] of CASES) {
  test(`marks come out of the text, however it is split: ${name}`, () => {
    const expected = { text, marks: marks.map(([mark, at]) => ({ mark, at })) };
    assert.deepEqual(readInParts([written]), expected);
    assert.deepEqual(readInParts([...written]), expected);
    for (let at = 1; at < written.length; at += 1) {
      assert.deepEqual(readInParts([written.slice(0, at), written.slice(at)]), expected);
    }
  });
}

test('a place in the text as written is found in the text without marks', () => {
  const reader = createMarkReader(isGiven);
  const written = 'One [S1]. Two [S2]. Three.';
  const { text } = reader.push(written);
  for (const word of ['One', 'Two', 'Three']) {
    assert.equal(reader.toClean(written.indexOf(word)), text.indexOf(word));
  }
});

test('a text of the project has nothing that reads as a mark, and keeps its length', () => {
  for (const text of ['[S1]', '[ s 2 ]', '[\u200bS3]', '[S\u200b4]', '[[S5]]', '\u3010S6\u3011']) {
    const plain = withoutMarks(text);
    assert.equal(plain.length, text.length);
    assert.doesNotMatch(plain, /[[\u3010][\s\u200b]*[Ss][\s\u200b]*\d/);
  }
  assert.equal(withoutMarks('a[0] [Section]'), 'a[0] [Section]');
});

test('any text is read in a moment, whole and as it streams', () => {
  for (const part of [' ', '[', '`', '*', '_', '(', '[S1', ' [S1] ', '\n', '|', '> ', '**[S1, ']) {
    const written = part.repeat(200_000 / part.length);
    const started = performance.now();
    readInParts([written]);
    readInParts([...written]);
    assert.ok(performance.now() - started < 2_000, JSON.stringify(part));
  }
});
