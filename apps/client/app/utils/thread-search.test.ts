// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-search.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-search.test.mjs
//   node --test /tmp/thread-search.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  locateInLinks,
  locateSnippet,
  searchThreads,
  splitByTerms,
  toSearchTerms,
} from './thread-search';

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

test("a chat is found by its project's name, after those that have the words themselves", () => {
  const chats = [
    { id: 'project', name: 'Hotels', project: 'Trip to Japan' },
    { id: 'both', name: 'Hotels in Kyoto', project: 'Trip to Japan' },
    { id: 'message', name: 'Budget' },
    { id: 'title', name: 'Japan rail pass' },
    { id: 'none', name: 'Taxes', project: 'Money' },
  ];
  const texts = { message: [{ content: 'What does Japan cost?' }] };
  const find = (query: string) => searchThreads(chats, texts, query).map(({ id }) => id);
  assert.deepEqual(find('japan'), ['title', 'message', 'project', 'both']);
  assert.deepEqual(find('kyoto japan'), ['both']);
  assert.deepEqual(find('money japan'), []);
  // No message to go to.
  assert.deepEqual(searchThreads(chats, texts, 'money'), [
    { id: 'none', snippet: undefined, messageId: undefined },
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

test('a result names the message its snippet is from', () => {
  const [result] = searchThreads(
    [{ id: 'x', name: 'Chat' }],
    {
      x: [
        { id: 'one', content: 'Nothing here' },
        { id: 'two', content: 'A needle' },
        { id: 'three', content: 'Another needle' },
      ],
    },
    'needle'
  );
  assert.equal(result.messageId, 'two');
});

test('without a snippet there is no message to name', () => {
  const chats = [{ id: 'x', name: 'Trip to Lisbon' }];
  const inTitle = searchThreads(chats, { x: [{ id: 'one', content: 'Hi' }] }, 'lisbon')[0];
  assert.equal(inTitle.messageId, undefined);
  assert.equal(searchThreads(chats, {}, 'lisbno')[0].messageId, undefined);
});

test("a fork's result names one of its own messages before a copied one", () => {
  const [result] = searchThreads(
    [{ id: 'x', name: 'Fork', copiedUpTo: 'copied' }],
    {
      x: [
        { id: 'copied', content: 'A needle' },
        { id: 'own', content: 'My needle' },
      ],
    },
    'needle'
  );
  assert.equal(result.messageId, 'own');
});

/** The text around where a message's snippet is found in what the page shows of it. */
const locate = (content: string, rendered: string, query: string) => {
  const snippet = snippetOf(content, query);
  assert.ok(snippet);
  const place = locateSnippet(rendered, snippet);
  return place && rendered.slice(place[0], place[1] + 6);
};

test('a snippet is found in its message as rendered', () => {
  assert.equal(
    locate('## Setup\n\n- Use `React.memo` **well**', 'Setup\nUse React.memo well', 'memo'),
    'memo well'
  );
  // A link's address isn't shown, so the first match of the text is not the first on the page.
  assert.equal(
    locate(
      'See [the docs](https://needle.dev/a). Here a needle is thin. Then a needle is lost.',
      'See the docs. Here a needle is thin. Then a needle is lost.',
      'needle is lost'
    ),
    'needle is th'
  );
  assert.equal(locate('One | needle | two', 'One\nneedle\ntwo', 'needle'), 'needle\ntwo');
  assert.equal(locate('Only [here](https://needle.dev)', 'Only here', 'needle'), undefined);
});

test('of several matches, the one with the snippet around it is found', () => {
  const snippet = { before: '...then a ', match: 'needle', after: ' is lost' };
  const rendered = 'First a needle is thin, then a needle is lost.';
  assert.deepEqual(locateSnippet(rendered, snippet), [31, 37]);
});

test('a snippet is found in text whose accents are written apart', () => {
  assert.equal(
    locate('a cafe\u0301 nearby', 'a cafe\u0301 nearby', 'caf\u00e9'),
    'cafe\u0301 nearb'
  );
});

test('a title with every word opens the chat at a message only when that has every word too', () => {
  const chats = [{ id: 'x', name: 'Croatia in autumn' }];
  const search = (content: string, query = 'croatia autumn') =>
    searchThreads(chats, { x: [{ id: 'one', content }] }, query)[0];
  const partial = search('Ferries in Croatia run less often');
  assert.equal(partial.snippet?.match, 'Croatia');
  assert.equal(partial.messageId, undefined);
  assert.equal(search('Is Croatia warm in autumn?').messageId, 'one');
  // Here the message has what the title lacks.
  assert.equal(search('Ferries run less often', 'croatia ferries').messageId, 'one');
});

test('a match in a link address is found in the right link', () => {
  const links = [
    { text: 'Ferries', url: 'https://boats.example/times' },
    { text: 'Islands', url: 'https://needle.example/islands' },
    { text: 'Beaches', url: 'https://needle.example/beaches' },
  ];
  const content = links.map(({ text, url }) => `See [${text}](${url}).`).join(' ');
  const at = (query: string) => locateInLinks(links, snippetOf(content, query)!);
  assert.equal(at('needle'), 1);
  assert.equal(at('needle.example/beaches'), 2);
  assert.equal(locateInLinks(links, { before: '', match: 'absent', after: '' }), -1);
  assert.equal(locateInLinks([], { before: '', match: 'needle', after: '' }), -1);
});

test('a line that left the answer for its run is not found, since a hit could not be shown', () => {
  const line = 'Now I will build the file.';
  const pythonRuns = [
    {
      id: '1',
      code: '',
      status: 'done' as const,
      startedAt: { content: line.length, reasoning: 0 },
    },
  ];
  const find = (query: string) =>
    searchThreads(
      [{ id: 'a', name: 'Chat' }] as unknown as Parameters<typeof searchThreads>[0],
      { a: [{ id: 'm', content: `${line}\n\nIt is ready.`, pythonRuns }] } as never,
      query
    );
  assert.ok(JSON.stringify(find('ready')).includes('ready'));
  assert.ok(!JSON.stringify(find('build')).includes('build'));
});
