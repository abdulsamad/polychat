// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-search.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-search.test.mjs
//   node --test /tmp/thread-search.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchThreads, splitByTerms, toSearchTerms } from './thread-search';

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

const findIds = (names: string[], query: string, contents: Record<string, string> = {}) =>
  searchThreads(
    names.map((name) => ({ id: name, name })),
    Object.fromEntries(Object.entries(contents).map(([id, content]) => [id, [{ content }]])),
    query
  ).map(({ id }) => id);

test('titles with every word come first, and each group keeps its order', () => {
  const names = ['Groceries', 'Lisbon trip', 'Budget', 'Trip to Lisbon'];
  const contents = { Groceries: 'for the lisbon trip', Budget: 'lisbon trip costs' };
  assert.deepEqual(findIds(names, 'lisbon trip', contents), [
    'Lisbon trip',
    'Trip to Lisbon',
    'Groceries',
    'Budget',
  ]);
});

test('a typo finds the title it comes close to, marked as similar', () => {
  assert.deepEqual(searchThreads(threads, messages, 'lisbn'), [{ id: 'a', isSimilar: true }]);
  for (const query of ['lisbbon', 'lisben', 'lsibon', 'trip lisbn', 'grocr', 'groseriez']) {
    assert.equal(searchThreads(threads, {}, query).length, 1, query);
  }
});

test('similar titles are offered only when nothing matches as typed', () => {
  assert.deepEqual(findIds(['Lisbon', 'Notes'], 'lisbn', { Notes: 'spelled lisbn here' }), [
    'Notes',
  ]);
});

test('short words, numbers, code and other words are never taken for typos', () => {
  assert.deepEqual(findIds(['Cat'], 'car'), []);
  assert.deepEqual(findIds(['Calendar', 'Trip'], 'calx'), []);
  assert.deepEqual(findIds(['Calendar', 'Trip'], 'trpi'), ['Trip']);
  assert.deepEqual(findIds(['Taxes 2025'], '2024'), []);
  assert.deepEqual(findIds(['user_id'], 'user_ix'), []);
  assert.deepEqual(findIds(['Night'], 'light'), []);
  assert.deepEqual(findIds(['Trip to Lisbon'], 'lisbn react'), []);
});

test('a message that only repeats the title is not shown under it', () => {
  const snippetFor = (contents: string[]) =>
    searchThreads(
      [{ id: 'x', name: 'Trip to Lisbon' }],
      { x: contents.map((content) => ({ content })) },
      'lisbon'
    )[0]?.snippet;
  assert.equal(snippetFor(['Trip to **Lisbon**']), undefined);
  assert.equal(snippetFor(['Trip to Lisbon', 'Lisbon is sunny'])?.after, ' is sunny');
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

// U+0130 would lowercase to two code units and shift every offset after it.
const snippetOf = (content: string, query: string) =>
  searchThreads([{ id: 'x', name: 'Chat' }], { x: [{ content }] }, query)[0]?.snippet;

test('a match after a Turkish dotted I is highlighted in place', () => {
  assert.deepEqual(snippetOf('\u0130\u0130\u0130 visit Ankara today', 'ankara'), {
    before: '\u0130\u0130\u0130 visit ',
    match: 'Ankara',
    after: ' today',
  });
});

test('a match holding such characters starts and ends where it does in the text', () => {
  const content = 'Fly to D\u0130YARBAKIR soon';
  assert.deepEqual(snippetOf(content, 'd\u0130yarbakir'), {
    before: 'Fly to ',
    match: 'D\u0130YARBAKIR',
    after: ' soon',
  });
  assert.equal(
    snippetOf('\u0130\u0130 and \u0130ZM\u0130R', '\u0130zm\u0130r')?.match,
    '\u0130ZM\u0130R'
  );
});

test('Turkish and Greek words are found however they are typed', () => {
  assert.equal(snippetOf('Flights to \u0130stanbul', 'istanbul')?.match, '\u0130stanbul');
  const greek = '\u039f\u0394\u039f\u03a3';
  assert.equal(snippetOf(greek, '\u03bf\u03b4\u03bf\u03c3')?.match, greek);
  assert.equal(snippetOf(greek, '\u03bf\u03b4\u03bf\u03c2')?.match, greek);
});

test('an accent matches whether or not it is a separate character', () => {
  assert.equal(snippetOf('a cafe\u0301 nearby', 'caf\u00e9')?.match, 'caf\u00e9');
  assert.equal(searchThreads([{ id: 'x', name: 'Cafe\u0301' }], {}, 'caf\u00e9').length, 1);
});

test('a snippet never cuts an emoji in half', () => {
  const emoji = '\u{1f600}'.repeat(80);
  for (const pad of ['', 'x']) {
    const snippet = snippetOf(`${emoji}${pad}needle${pad}${emoji}`, 'needle');
    assert.ok(snippet);
    assert.ok((snippet.before + snippet.match + snippet.after).isWellFormed());
  }
});

test('marks inside a word stay, and a title made of them is found by its own name', () => {
  assert.equal(snippetOf('so 2**10 is 1024', '2**10')?.match, '2**10');
  assert.equal(snippetOf('**bold** move', 'bold')?.match, 'bold');
  assert.equal(searchThreads([{ id: 'x', name: 'my_func_()' }], {}, 'my_func_()').length, 1);
});

test('the snippet shows the words the title lacks, together when it can', () => {
  const find = (name: string, contents: string[], query: string) => {
    const snippet = searchThreads(
      [{ id: 'x', name }],
      { x: contents.map((content) => ({ content })) },
      query
    )[0]?.snippet;
    return snippet && snippet.before + snippet.match + snippet.after;
  };
  assert.equal(
    find('Lisbon trip', ['Lisbon is sunny', 'Take the tram'], 'lisbon tram'),
    'Take the tram'
  );
  assert.equal(
    find('Chat', ['a common thing', 'a common phrase'], 'common phrase'),
    'a common phrase'
  );
  assert.match(
    find('Chat', [`common ${'x '.repeat(90)}common phrase`], 'common phrase')!,
    /common phrase/
  );
});

test('a fork shows its own message before one it copied', () => {
  const messages = {
    f: [
      { id: '1', content: 'budget one' },
      { id: '2', content: 'budget two' },
    ],
  };
  const [result] = searchThreads([{ id: 'f', name: 'Fork', copiedUpTo: '1' }], messages, 'budget');
  assert.equal(result.snippet?.after, ' two');
});

test('long text with such characters is trimmed around the right place', () => {
  const content = `${'\u0130 '.repeat(100)}needle ${'b '.repeat(100)}`;
  const snippet = snippetOf(content, 'needle');
  assert.equal(snippet?.match, 'needle');
  assert.equal(snippet?.before, `...${'\u0130 '.repeat(11)}`);
});

const marked = (text: string, query: string) =>
  splitByTerms(text, toSearchTerms(query))
    .map((part) => (part.isMatch ? `[${part.text}]` : part.text))
    .join('');

test('every query word is marked in a title, wherever it appears', () => {
  assert.equal(marked('Trip to Lisbon, a trip', 'lisbon trip'), '[Trip] to [Lisbon], a [trip]');
  assert.equal(marked('Groceries', 'milk'), 'Groceries');
  assert.equal(marked('', 'milk'), '');
});

test('overlapping words never repeat text', () => {
  assert.equal(marked('notebook', 'note ebo'), '[note][bo]ok');
  assert.equal(marked('notebook', 'note ot'), '[note]book');
});

test('title marks stay in place after a Turkish dotted I', () => {
  assert.equal(
    marked('\u0130\u0130 Ankara \u0130zmir', 'ankara \u0130zmir'),
    '\u0130\u0130 [Ankara] [\u0130zmir]'
  );
});
