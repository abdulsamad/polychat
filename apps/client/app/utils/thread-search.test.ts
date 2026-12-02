// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-search.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-search.test.mjs
//   node --test /tmp/thread-search.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchThreads, toSearchTerms } from './thread-search';

const threads = [
  { id: 'a', name: 'Trip to Lisbon' },
  { id: 'b', name: 'React question' },
  { id: 'c', name: 'Groceries' },
];
const messages = {
  a: [{ content: 'Plan three days in Lisbon with a budget of $500.' }],
  b: [
    { content: 'How do I memoize a **component** in React?' },
    { content: 'Use `React.memo` and keep the props stable.' },
  ],
  c: [{ content: 'Milk, eggs, bread' }],
};

test('an empty query keeps every thread', () => {
  assert.deepEqual(
    searchThreads(threads, messages, '   ').map(({ id }) => id),
    ['a', 'b', 'c']
  );
});

test('titles and message text both match, case-insensitively', () => {
  assert.deepEqual(
    searchThreads(threads, messages, 'lisbon').map(({ id }) => id),
    ['a']
  );
  assert.deepEqual(
    searchThreads(threads, messages, 'EGGS').map(({ id }) => id),
    ['c']
  );
});

test('every word must appear somewhere in the thread', () => {
  assert.deepEqual(
    searchThreads(threads, messages, 'react memo').map(({ id }) => id),
    ['b']
  );
  assert.deepEqual(searchThreads(threads, messages, 'react lisbon'), []);
});

test('the snippet shows the first word in context, without markdown marks', () => {
  const [result] = searchThreads(threads, messages, 'component');
  assert.deepEqual(result.snippet, {
    before: 'How do I memoize a ',
    match: 'component',
    after: ' in React?',
  });

  const [memo] = searchThreads(threads, messages, 'memo');
  assert.equal(memo.snippet?.match, 'memo');
});

test('long messages are trimmed around the match', () => {
  const long = { x: [{ content: `${'a '.repeat(100)}needle ${'b '.repeat(100)}` }] };
  const [result] = searchThreads([{ id: 'x', name: 'Long' }], long, 'needle');

  assert.ok(result.snippet?.before.startsWith('...'));
  assert.ok(result.snippet?.after.endsWith('...'));
  assert.equal(result.snippet?.match, 'needle');
});

test('a title-only match has no snippet', () => {
  const [result] = searchThreads(threads, messages, 'groceries');
  assert.equal(result.id, 'c');
  assert.equal(result.snippet, undefined);
});

test('query words are split on any whitespace', () => {
  assert.deepEqual(toSearchTerms('  React\tMemo \n'), ['react', 'memo']);
});

test('snippets start and end on whole words', () => {
  const text = {
    x: [{ content: 'Can you show me the formatting and code features you support today?' }],
  };
  const [result] = searchThreads([{ id: 'x', name: 'Demo' }], text, 'code');

  assert.equal(result.snippet?.before, '...me the formatting and ');
  assert.equal(result.snippet?.match, 'code');
});

test('marks that belong to a word still match, as typed', () => {
  const code = {
    x: [
      {
        content:
          'Rename user_id to account_id, call __init__ in C#, then cd ~/projects, try a|b and 2*3.',
      },
    ],
  };
  const search = (query: string) => searchThreads([{ id: 'x', name: 'Code' }], code, query);

  for (const query of ['user_id', '__init__', 'c#', '~/projects', 'a|b', '2*3']) {
    assert.equal(search(query).length, 1, query);
  }
  assert.equal(search('user_id')[0].snippet?.before, 'Rename ');
  assert.equal(search('user_id')[0].snippet?.match, 'user_id');
});

test('a message that grows while streaming is searched as it is now', () => {
  const reply = { content: 'Thinking' };
  const streaming = { x: [reply] };
  assert.equal(searchThreads([{ id: 'x', name: 'Chat' }], streaming, 'answer').length, 0);

  reply.content = 'Thinking about the answer';
  assert.equal(searchThreads([{ id: 'x', name: 'Chat' }], streaming, 'answer').length, 1);
});
