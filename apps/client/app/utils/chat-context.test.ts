// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/chat-context.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/chat-context.test.mjs
//   node --test /tmp/chat-context.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS, type ImageAttachment } from 'utils';
import { DOCX_MEDIA_TYPE } from '@/utils';
import {
  buildContextMessages,
  isDocumentLong,
  describeFilesNotSent,
  getContextMessageLimit,
  HOSTED_CONTEXT_MESSAGES,
  type ContextMessage,
} from './chat-context';

const user = (content: string, imageAttachments?: ImageAttachment[]): ContextMessage => ({
  role: 'user',
  content,
  imageAttachments,
});
const reply = (content: string): ContextMessage => ({ role: 'assistant', content });
const photo = (name: string) =>
  ({
    id: name,
    name,
    mediaType: 'image/png',
    size: 10,
    dataUrl: 'data:image/png;base64,AA==',
  }) as ImageAttachment;

/** Alternating turns: user 0, reply 0, user 1, reply 1, ... */
const exchanges = (count: number) =>
  Array.from({ length: count }, (_, index) => [user(`q${index}`), reply(`a${index}`)]).flat();

test('the new prompt comes last, with its own attachments', () => {
  const attachments = [photo('now.png')];
  const messages = buildContextMessages([user('hi'), reply('hello')], 'next', attachments);

  assert.deepEqual(messages.at(-1), {
    role: 'user',
    content: 'next',
    imageAttachments: attachments,
  });
  assert.deepEqual(
    messages.slice(0, -1).map(({ content }) => content),
    ['hi', 'hello']
  );
});

test('history keeps only the newest messages, up to the cap', () => {
  const messages = buildContextMessages(exchanges(30), 'next', undefined, { hosted: false });
  const history = messages.slice(0, -1);

  // The default for own-key models: the last 20 messages, ten exchanges.
  assert.equal(history.length, 20);
  assert.equal(history[0].content, 'q20');
  assert.equal(history.at(-1)?.content, 'a29');
});

test('free models remember the last 10 messages whatever the chat chooses', () => {
  for (const maxMessages of [20, 50, 100, 'all'] as const) {
    const history = buildContextMessages(exchanges(30), 'next', undefined, { maxMessages }).slice(
      0,
      -1
    );
    assert.equal(history.length, 10, String(maxMessages));
    assert.equal(history[0].content, 'q25');
  }
});

test('history fits the server content limit together with the prompt', () => {
  const prompt = 'p'.repeat(1_000);
  const long = 'x'.repeat(20_000);
  const messages = buildContextMessages([user(long), reply(long), user(long), reply(long)], prompt);
  const total = messages.reduce((sum, { content }) => sum + content.length, 0);

  assert.ok(total <= MAX_CHAT_CONTENT_CHARS, `total ${total}`);
  // Three 20k messages fit with the prompt; the fourth does not, and the oldest kept one is a
  // reply, so it is dropped too: the history starts from a user message.
  assert.deepEqual(
    messages.map(({ role }) => role),
    ['user', 'assistant', 'user']
  );
});

test('a history never opens with a reply', () => {
  const messages = buildContextMessages([reply('orphan'), user('q'), reply('a')], 'next');
  assert.deepEqual(
    messages.map(({ content }) => content),
    ['q', 'a', 'next']
  );
});

test('earlier attachments become a note instead of being sent again', () => {
  const messages = buildContextMessages(
    [user('look at this', [photo('cat.png'), photo('dog.png')]), reply('cute')],
    'and now?'
  );

  assert.equal(
    messages[0].content,
    "look at this\n\n[Attached earlier, not sent again: cat.png, dog.png. You can't open them now. If the user asks for something that the chat so far doesn't say, tell them to attach the file again. Never guess what it says.]"
  );
  assert.equal(messages[0].imageAttachments, undefined);
});

test('empty replies are skipped', () => {
  const messages = buildContextMessages([user('q'), reply('  '), user('q again')], 'next');
  assert.deepEqual(
    messages.map(({ content }) => content),
    ['q', 'q again', 'next']
  );
});

test('a first message still goes out alone', () => {
  assert.deepEqual(buildContextMessages([], 'hello'), [
    { role: 'user', content: 'hello', imageAttachments: undefined },
  ]);
});

test('earlier messages stay within the per-message limit', () => {
  // A long reply from a model with a high output limit, then a follow-up on a hosted model.
  const longReply = 'r'.repeat(MAX_CHAT_MESSAGE_CHARS + 1_000);
  const [, cut] = buildContextMessages([user('write a lot'), reply(longReply)], 'shorter?');

  assert.equal(cut.content.length, MAX_CHAT_MESSAGE_CHARS);
  assert.ok(cut.content.endsWith('[Cut short to fit the request limit]'));

  // A prompt that only just fit, sent with a photo: its note must not push it over next time.
  const nearLimit = 'p'.repeat(MAX_CHAT_MESSAGE_CHARS - 20);
  const [earlier] = buildContextMessages(
    [user(nearLimit, [photo('shot.png')]), reply('ok')],
    'next'
  );

  assert.ok(earlier.content.length <= MAX_CHAT_MESSAGE_CHARS, `length ${earlier.content.length}`);
  assert.ok(earlier.content.endsWith(describeFilesNotSent(['shot.png'])));
});

test('the chat chooses how many messages; free models stop at the hosted cap', () => {
  const history = exchanges(60);
  const count = (options: Parameters<typeof buildContextMessages>[3]) =>
    buildContextMessages(history, 'next', undefined, options).length - 1;

  assert.equal(count({ maxMessages: 10, hosted: true }), 10);
  assert.equal(count({ maxMessages: 100, hosted: true }), HOSTED_CONTEXT_MESSAGES);
  assert.equal(count({ maxMessages: 50, hosted: false }), 50);
  assert.equal(count({ maxMessages: 100, hosted: false }), 100);
});

test("with the user's own key, the server's character limits do not apply", () => {
  const long = 'x'.repeat(MAX_CHAT_MESSAGE_CHARS + 5_000);
  const history = [user(long), reply(long), user(long), reply(long)];
  const messages = buildContextMessages(history, 'next', undefined, { hosted: false });

  assert.equal(messages.length, 5);
  assert.ok(messages.slice(0, -1).every(({ content }) => content === long));
});

test('chats saved before the setting existed get the default', () => {
  assert.equal(getContextMessageLimit(undefined), 20);
  assert.equal(getContextMessageLimit(37), 20);
  assert.equal(getContextMessageLimit('50'), 20);
  assert.equal(getContextMessageLimit(50), 50);
});

test('All sends the whole chat with your own key; free models still stop at the cap', () => {
  const history = exchanges(80);
  const sent = (hosted: boolean) =>
    buildContextMessages(history, 'next', undefined, { maxMessages: 'all', hosted }).length - 1;

  assert.equal(sent(false), 160);
  assert.equal(sent(true), HOSTED_CONTEXT_MESSAGES);
  assert.equal(getContextMessageLimit('all'), 'all');
});

test('a reply of found pictures alone is carried as what was searched, without addresses', () => {
  const found = (query: string) => ({ query, url: 'https://img.example/a.jpg' });
  const context = buildContextMessages(
    [
      { role: 'user', content: 'Show me cats' },
      {
        role: 'assistant',
        content: '',
        foundImages: [found('cat'), found('cat'), found('kitten')],
      },
      { role: 'user', content: 'And dogs' },
      { role: 'assistant', content: 'Here are dogs.', foundImages: [found('dog')] },
    ],
    'Which is bigger?'
  );
  assert.deepEqual(
    context.map(({ content }) => content),
    [
      'Show me cats',
      '[Showed pictures found for: cat, kitten]',
      'And dogs',
      'Here are dogs.',
      'Which is bigger?',
    ]
  );
});

test('a data file from earlier is named as Python opens it, apart from files that are gone', () => {
  const [first] = buildContextMessages(
    [
      user('Look', [
        { id: 'a', name: 'sales.csv', mediaType: 'text/csv', size: 1, dataUrl: 'data:,' },
        { id: 'b', name: 'cat.png', mediaType: 'image/png', size: 1, dataUrl: 'data:,' },
      ] as ImageAttachment[]),
    ],
    'And now?',
    undefined,
    { hosted: false, pythonFileNames: new Map([['a', 'sales-2.csv']]) }
  );
  assert.equal(first.content, `Look\n\n${describeFilesNotSent(['cat.png'])}`);
  assert.deepEqual(first.earlierDataFiles, [{ name: 'sales.csv', pythonName: 'sales-2.csv' }]);
});

test('a reply of charts alone is carried by their names', () => {
  const chart = { kind: 'bar' as const, title: 'Sales', x: 'a', series: ['b'], rows: [['x', 1]] };
  const context = buildContextMessages(
    [
      user('Chart it'),
      {
        role: 'assistant',
        content: '',
        pythonRuns: [{ id: '1', code: 'x', status: 'done', charts: [chart] }],
      },
    ],
    'Now as a line'
  );
  assert.equal(context[1].content, '[Showed charts made with Python: Sales]');
});

test('a reply of files alone is carried by their names', () => {
  const context = buildContextMessages(
    [
      user('Clean it'),
      { role: 'assistant', content: '', fileAttachments: [{ name: 'clean.csv' }] },
    ],
    'Now chart it'
  );
  assert.equal(context[1].content, '[Made files: clean.csv]');
});

const cacheable = (messages: ContextMessage[]) =>
  messages.flatMap(({ isCacheable }, index) => (isCacheable ? [index] : []));

test('own-key chats mark the last earlier message for caching, never the new prompt', () => {
  const own = { hosted: false };
  assert.deepEqual(cacheable(buildContextMessages([], 'one-off', undefined, own)), []);

  // The photo goes out once, then becomes a note, so it must stay after the marked part.
  const attachments = [photo('cat.png')];
  const history = [user('q0'), reply('a0')];
  const sent = buildContextMessages(history, 'look', attachments, own);
  assert.deepEqual(cacheable(sent), [1]);

  // What was marked is sent again unchanged, or the cached copy would never be read.
  const next = buildContextMessages(
    [...history, user('look', attachments), reply('cute')],
    'and now?',
    undefined,
    own
  );
  assert.deepEqual(cacheable(next), [3]);
  const texts = (messages: ContextMessage[]) =>
    messages.slice(0, 2).map(({ role, content }) => [role, content]);
  assert.deepEqual(texts(next), texts(sent));
});

test('over its limit, an own-key chat keeps the same start for several turns', () => {
  const starts = (maxMessages: 10 | 20 | 50 | 100) =>
    Array.from({ length: 12 }, (_, turn) => {
      const count = maxMessages / 2 + turn;
      const sent = buildContextMessages(exchanges(count), 'next', undefined, {
        hosted: false,
        maxMessages,
      });
      const kept = sent.length - 1;
      assert.ok(kept <= maxMessages && kept > maxMessages - 10, `${maxMessages}: ${kept}`);
      // The newest messages are always there, and the marked one is the last of them.
      assert.equal(sent.at(-2)?.content, `a${count - 1}`);
      assert.deepEqual(cacheable(sent), [kept - 1]);
      return sent[0].content;
    });

  assert.deepEqual(starts(20), ['q0', ...Array(5).fill('q5'), ...Array(5).fill('q10'), 'q15']);
  assert.deepEqual(starts(10).slice(0, 5), ['q0', 'q2', 'q2', 'q4', 'q4']);
  assert.equal(new Set(starts(100)).size, 4);
});

test('an empty reply does not move where the history starts', () => {
  const options = { hosted: false, maxMessages: 20 as const };
  const history = exchanges(12);
  const [first] = buildContextMessages(history, 'next', undefined, options);
  const [same] = buildContextMessages([...history, reply(' ')], 'next', undefined, options);
  assert.equal(same.content, first.content);
});

test('free models mark nothing, since the server checks the message shape', () => {
  assert.deepEqual(cacheable(buildContextMessages(exchanges(2), 'next')), []);
});

const attached = (name: string, mediaType = 'application/pdf') => ({
  ...photo(name),
  mediaType,
});
const own = { hosted: false, pickFilesToSend: (files: ImageAttachment[]) => files };
const sentFiles = (messages: ContextMessage[]) =>
  messages.map(({ imageAttachments }) => imageAttachments?.map(({ name }) => name).join() ?? '');

test('the latest document stays in its own message, the same on every turn', () => {
  const lease = [attached('lease.pdf'), photo('door.png')];
  const [first] = buildContextMessages([], 'When does it end?', lease, own);
  assert.equal(first.isCacheable, true);
  const history = [user('When does it end?', lease), reply('In May')];
  for (let turn = 1; turn <= 5; turn += 1) {
    const sent = buildContextMessages(history, `q${turn}`, undefined, own);
    assert.deepEqual(sent[0], first);
    assert.deepEqual(sentFiles(sent.slice(1)).join(''), '');
    history.push(user(`q${turn}`), reply(`a${turn}`));
  }
});

test('a newer document takes its place, and leaving it out sends none', () => {
  const history = [
    user('Read it', [attached('old.pdf')]),
    reply('Done'),
    user('And this', [attached('new.docx', DOCX_MEDIA_TYPE)]),
    reply('Done'),
    user('A table', [attached('sales.csv', 'text/csv')]),
    reply('Done'),
  ];
  const sent = buildContextMessages(history, 'next', undefined, own);
  assert.deepEqual(sentFiles(sent), ['', '', 'new.docx', '', '', '', '']);
  assert.match(sent[0].content, /not sent again: old\.pdf/);
  assert.doesNotMatch(sent[2].content, /not sent/);

  const newer = buildContextMessages(history, 'next', [attached('third.txt', 'text/plain')], own);
  assert.deepEqual(sentFiles(newer), ['', '', '', '', '', '', 'third.txt']);

  // Left out, it isn't replaced by an older one.
  history[2] = { ...history[2], isLeftOut: true };
  const without = buildContextMessages(history, 'next', undefined, own);
  assert.equal(sentFiles(without).join(''), '');
  assert.match(without[2].content, /not sent again: new\.docx/);
});

test('free models and models that cannot read a document are told that it is not sent', () => {
  const history = [user('Read it', [attached('lease.pdf'), photo('door.png')]), reply('Done')];
  for (const options of [
    {},
    { hosted: true, pickFilesToSend: (files: ImageAttachment[]) => files },
    { hosted: false },
  ]) {
    const [first] = buildContextMessages(history, 'next', undefined, options);
    assert.equal(first.imageAttachments, undefined);
    assert.match(first.content, /not sent again: lease\.pdf, door\.png/);
  }
  const [first] = buildContextMessages(history, 'next', undefined, {
    hosted: false,
    pickFilesToSend: (files) => files.filter(({ mediaType }) => mediaType !== 'image/png'),
  });
  assert.deepEqual(sentFiles([first]), ['lease.pdf']);
  assert.match(first.content, /not sent again: door\.png/);
});

test('a document stays with its answer when older messages are dropped', () => {
  const history = [
    ...exchanges(2),
    user('Read it', [attached('lease.pdf')]),
    reply('It ends in May'),
    ...exchanges(12),
  ];
  const sent = buildContextMessages(history, 'next', undefined, { ...own, maxMessages: 10 });
  assert.deepEqual(sentFiles(sent.slice(0, 1)), ['lease.pdf']);
  assert.equal(sent[1].content, 'It ends in May');
  assert.equal(sent[2].role, 'user');
  assert.ok(sent.length <= 13);
  // Never twice, while it is within the limit.
  const all = buildContextMessages(history, 'next', undefined, { ...own, maxMessages: 'all' });
  assert.equal(sentFiles(all).filter(Boolean).length, 1);
  assert.equal(all.length, history.length + 1);
});

test('a document that was refused does not fail the prompts after it', () => {
  const failed = {
    ...user('Read it', [attached('huge.pdf')]),
    metadata: { requestState: 'failed' },
  };
  const before = [user('First', [attached('lease.pdf')]), reply('Done')];
  const send = (history: ContextMessage[]) =>
    sentFiles(buildContextMessages(history, 'next', undefined, own));
  assert.deepEqual(send([...before, failed]), ['lease.pdf', '', '', '']);
  // It was read, and only the end of the answer is missing.
  assert.deepEqual(send([...before, failed, reply('It says')]), ['', '', 'huge.pdf', '', '']);
});

test('a document is long by what the provider counted, less the chat before it', () => {
  const document = { ...user('Read it', [attached('lease.pdf')]), id: 'd' };
  const answer = (firstInputTokens: number | undefined, rest = {}) => ({
    ...reply('Done'),
    metadata: { firstInputTokens },
    ...rest,
  });
  const isLong = (...messages: Parameters<typeof isDocumentLong>[0][number][]) =>
    isDocumentLong(messages, document);

  assert.equal(isLong(document, answer(50_000)), true);
  assert.equal(isLong(document, answer(49_999)), false);
  assert.equal(isLong(document, answer(undefined)), false);
  assert.equal(isLong(document), false);
  // A small file in a long chat, and what the provider's own search read, are not the document.
  assert.equal(isLong(user('x'.repeat(200_000)), document, answer(60_000)), false);
  assert.equal(isLong(document, answer(90_000, { searchQueries: ['rent'] })), false);
  // Firecrawl's results only reach later steps.
  assert.equal(
    isLong(document, answer(90_000, { searchQueries: ['rent'], searchService: 'firecrawl' })),
    true
  );
});
