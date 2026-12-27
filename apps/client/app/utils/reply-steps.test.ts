// The client has no test runner, so bundle first, then run with node's test runner:
//   esbuild apps/client/app/utils/reply-steps.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json --outfile=/tmp/reply-steps.test.mjs
//   node --test /tmp/reply-steps.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PythonRun } from 'utils';

import { cleanRunTitle, pythonRunSchema } from './python/results';
import { getReplyAnswer, getReplySteps, getRunsProblem, isBetweenRuns } from './reply-steps';

const run = (rest: Partial<PythonRun> = {}): PythonRun => ({
  id: crypto.randomUUID(),
  code: 'x = 1',
  status: 'done',
  ...rest,
});
const at = (content: number, reasoning = 0) => ({ startedAt: { content, reasoning } });

test('short lines between runs leave the answer, each with its run', () => {
  const first = "I'll open the PDF.";
  const second = "\n\nNow I'll **build** the file.";
  const content = `${first}${second}\n\nThe file is ready.`;
  const pythonRuns = [run(at(first.length)), run(at(first.length + second.length))];
  const answer = getReplyAnswer({ content, pythonRuns });
  assert.equal(answer.text, 'The file is ready.');
  assert.deepEqual(answer.lines, [first, "Now I'll build the file."]);
});

test('the newest text stays, whether a run follows it or not', () => {
  const content = 'Reading the file.';
  const pythonRuns = [run(at(content.length)), run(at(content.length))];
  assert.equal(getReplyAnswer({ content, pythonRuns }).text, content);
  assert.equal(getReplyAnswer({ content: `${content}\n\n`, pythonRuns }).text, `${content}\n\n`);
});

test('lists, links, long text and cited text stay in the answer', () => {
  for (const part of [
    '- a list',
    '# Title',
    'See [this](https://a.example)',
    'a\n\nb',
    'x'.repeat(201),
  ]) {
    const content = `${part}\n\nDone.`;
    assert.equal(getReplyAnswer({ content, pythonRuns: [run(at(part.length))] }).text, content);
  }
  const content = 'Prices rose.\n\nDone.';
  const citations = [{ url: 'https://a.example', start: 0, end: 12 }];
  const answer = getReplyAnswer({ content, citations, pythonRuns: [run(at(12))] });
  assert.equal(answer.text, content);
  assert.deepEqual(answer.citations, citations);
});

test('only a plan leaves the answer: findings and unknown words stay', () => {
  const isFolded = (part: string) =>
    getReplyAnswer({ content: `${part}\n\nDone.`, pythonRuns: [run(at(part.length))] }).text ===
    'Done.';
  for (const part of [
    "I'll start by opening the PDF and looking at its structure.",
    'Let me look at the layout-preserved text to understand the record structure.',
    "I've parsed the records; now let me resolve the few garbled lines and build the Excel file.",
    'Now I’ll read the first 3 pages.',
    'Great! Now let me build `out.xlsx`.',
  ])
    assert.ok(isFolded(part), part);
  for (const part of [
    'The average delivery takes 5.2 days, and March was slowest.',
    'Let me check. Sales fell in March.',
    "I've read that sales fell. I'll chart it.",
    'Let me know which file you mean.',
    'Ich lese jetzt die Datei.',
    "I'll use 2**3 and 4**5.",
  ])
    assert.ok(!isFolded(part), part);
});

test('citations keep pointing at their words', () => {
  const line = 'Let me check.';
  const content = `${line}\n\nPrices rose.`;
  const start = content.indexOf('Prices');
  const citations = [{ url: 'https://a.example', start, end: content.length }];
  const answer = getReplyAnswer({ content, citations, pythonRuns: [run(at(line.length))] });
  const [moved] = answer.citations ?? [];
  assert.equal(answer.text.slice(moved.start, moved.end), 'Prices rose.');
});

test('citations in kept text between folded lines stay in place', () => {
  const parts = [
    'Let me check.',
    '\n\n- Prices rose.',
    "\n\nNow I'll make the file.",
    '\n\nCosts fell.',
  ];
  const content = parts.join('');
  const ends = parts.map((_, index) => parts.slice(0, index + 1).join('').length);
  const cite = (words: string) => {
    const start = content.indexOf(words);
    return { url: 'https://a.example', start, end: start + words.length };
  };
  const answer = getReplyAnswer({
    content,
    citations: [cite('Prices rose.'), cite('Costs fell.')],
    pythonRuns: ends.slice(0, 3).map((end) => run(at(end))),
  });
  assert.equal(answer.text, '- Prices rose.\n\nCosts fell.');
  assert.deepEqual(
    answer.citations?.map(({ start, end }) => answer.text.slice(start, end)),
    ['Prices rose.', 'Costs fell.']
  );
});

test('thinking goes with the run it led to', () => {
  const steps = getReplySteps({
    reasoning: 'one\n\ntwo\n\nthree',
    pythonRuns: [run(at(0, 3)), run(at(0, 3)), run(at(0, 8))],
  });
  assert.deepEqual(
    steps.map(({ number, thinking }) => [number, thinking]),
    [
      [1, 'one'],
      [2, undefined],
      [3, 'two'],
      [undefined, 'three'],
    ]
  );
});

test('a chat without the order, or with one that makes no sense, keeps thinking whole', () => {
  for (const pythonRuns of [[run()], [run(at(0, 99))], [run(at(3, 3)), run(at(1, 1))]]) {
    const [first, second] = getReplySteps({ reasoning: 'one two', pythonRuns });
    assert.equal(first.thinking, 'one two');
    assert.equal(first.run, undefined);
    assert.equal(second.number, 1);
    assert.equal(getReplyAnswer({ content: 'Hi', pythonRuns: [run(at(9))] }).text, 'Hi');
  }
});

test('labels: title, line, opening comment, first statement, then size', () => {
  const label = (rest: Partial<PythonRun>, line?: string) =>
    getReplySteps({ pythonRuns: [run(rest)] }, [line])[0].label;
  assert.equal(label({ title: 'Read the file' }, 'Let me read it.'), 'Read the file');
  assert.equal(label({}, 'Let me read it.'), 'Let me read it.');
  assert.equal(label({ code: '\n# --- fix dates ---\nx = 1' }), 'fix dates');
  assert.equal(
    label({ code: 'import re\ndef f():\n    pass\nprint(f())  # deep' }),
    'print(f())  # deep'
  );
  assert.equal(label({ code: 'def f():\n    pass' }), 'Python, 2 lines');
  const repeated = getReplySteps({ pythonRuns: [run(), run({ code: 'x = 1\ny = 2' })] });
  assert.deepEqual(
    repeated.map((step) => step.label),
    ['Python, 1 line', 'Python, 2 lines']
  );
});

test('only a bad ending is a problem', () => {
  assert.equal(getRunsProblem([run({ status: 'failed' }), run()]), undefined);
  assert.equal(getRunsProblem([run(), run({ status: 'failed' })]), 'last one hit an error');
});

test('between runs until text follows', () => {
  assert.equal(isBetweenRuns({ content: 'Hi', pythonRuns: [run(at(2))] }), true);
  assert.equal(isBetweenRuns({ content: 'Hi\n\nSo', pythonRuns: [run(at(2))] }), false);
  assert.equal(isBetweenRuns({ content: 'Hi' }), false);
});

test('a title is one short line, and a bad one costs nothing', () => {
  assert.equal(cleanRunTitle(' Read\n the\tfile '), 'Read the file');
  assert.equal(cleanRunTitle('  '), undefined);
  assert.equal(cleanRunTitle('می\u200cخوانم\u202e'), 'می\u200cخوانم');
  assert.equal(cleanRunTitle('a'.repeat(200))?.length, 83);
  const stored = { ...run(at(3, 4)), title: 'a'.repeat(200), files: ['a.xlsx'] };
  const read = pythonRunSchema.parse(stored);
  assert.equal(read.title, undefined);
  assert.deepEqual([read.startedAt, read.files], [stored.startedAt, ['a.xlsx']]);
  assert.equal(
    pythonRunSchema.parse({ ...stored, startedAt: { content: -1 } }).startedAt,
    undefined
  );
});

test('marks of the project keep their place, and a line with one stays', () => {
  const content = "I'll check it.\n\nLet me see.\n\nThirty days.";
  const mark = (place: number) => ({ citations: [{ mark: 'S1', at: place }] });
  const pythonRuns = [run(at(14)), run(at(27))];
  const folded = getReplyAnswer({
    content,
    pythonRuns,
    projectSearch: mark(content.indexOf('.', 30)),
  });
  assert.equal(folded.text, 'Thirty days.');
  assert.deepEqual(folded.projectCitations, [{ mark: 'S1', at: 11 }]);
  const kept = getReplyAnswer({ content, pythonRuns, projectSearch: mark(14) });
  assert.match(kept.text, /^I'll check it\./);
  assert.deepEqual(kept.projectCitations, [{ mark: 'S1', at: 14 }]);
  // One before all text is about none of it, and goes to the start of what is shown.
  const first = getReplyAnswer({ content, pythonRuns, projectSearch: mark(0) });
  assert.equal(first.text, 'Thirty days.');
  assert.deepEqual(first.projectCitations, [{ mark: 'S1', at: 0 }]);
});
