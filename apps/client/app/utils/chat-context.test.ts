// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/chat-context.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/chat-context.test.mjs
//   node --test /tmp/chat-context.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS, type ImageAttachment } from 'utils';
import { buildContextMessages, MAX_CONTEXT_MESSAGES, type ContextMessage } from './chat-context';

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
  const messages = buildContextMessages(exchanges(30), 'next');
  const history = messages.slice(0, -1);

  assert.equal(history.length, MAX_CONTEXT_MESSAGES);
  assert.equal(history[0].content, 'q20');
  assert.equal(history.at(-1)?.content, 'a29');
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
    'look at this\n\n[Attached earlier, not sent again: cat.png, dog.png]'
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
  assert.ok(earlier.content.endsWith('[Attached earlier, not sent again: shot.png]'));
});
