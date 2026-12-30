// Run like thread-stats.test.ts:
//   esbuild apps/client/app/utils/sent-context.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/sent-context.test.mjs
//   node --test /tmp/sent-context.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageAttachment } from 'utils';
import type { IMessage } from '@/store';
import { describeSentContext, type ContextRules } from './sent-context';

const rules: ContextRules = {
  isHosted: false,
  isMultiTurn: true,
  maxMessages: 20,
  hasProjectFiles: false,
  memoryCount: 0,
  pickFiles: (files) => files,
};
const pdf = { id: 'pdf', name: 'lease.pdf', mediaType: 'application/pdf' } as ImageAttachment;

const say = (id: string, role: IMessage['role'], more: object = {}) =>
  ({ id, role, type: 'text', content: `Text ${id}`, metadata: {}, ...more }) as unknown as IMessage;
const chat = (exchanges: number) =>
  Array.from({ length: exchanges }, (_, at) => [
    say(`q${at}`, 'user'),
    say(`a${at}`, 'assistant'),
  ]).flat();

test('it counts the messages that a request takes', () => {
  assert.equal(describeSentContext(chat(3), [], rules), 'All 6 messages');
  assert.equal(describeSentContext(chat(1).slice(0, 1), [], rules), 'The one message');
  assert.equal(describeSentContext(chat(12), [], rules), 'Your last 14 of 24 messages');
  assert.equal(
    describeSentContext(chat(12), [], { ...rules, maxMessages: 'all' }),
    'All 24 messages'
  );
  // Free models have a limit of their own.
  assert.equal(
    describeSentContext(chat(8), [], { ...rules, isHosted: true }),
    'Your last 10 of 16 messages'
  );
  assert.equal(describeSentContext([], [], rules), undefined);
});

test('what a request leaves out is not counted', () => {
  const picture = say('p', 'assistant', { type: 'image_url', content: '' });
  assert.equal(describeSentContext([...chat(1), picture], [], rules), 'All 2 text messages');
  const unsent = say('u', 'user', { metadata: { requestState: 'unsent' } });
  assert.equal(describeSentContext([...chat(1), unsent], [], rules), 'All 2 messages');
});

test('memories are named, with and without earlier messages', () => {
  const withMemories = { ...rules, memoryCount: 3 };
  assert.equal(
    describeSentContext(chat(2), [], withMemories),
    'All 4 messages, and your 3 memories'
  );
  assert.equal(
    describeSentContext(chat(2), [], { ...withMemories, isMultiTurn: false, memoryCount: 1 }),
    'Only your next message, and your memory'
  );
});

test('three things or more get commas and one "and"', () => {
  const messages = chat(2);
  messages[0] = { ...messages[0], imageAttachments: [pdf] };
  assert.equal(
    describeSentContext(messages, [], { ...rules, memoryCount: 3 }),
    'All 4 messages, your document and your 3 memories'
  );
  assert.equal(
    describeSentContext(messages, [], { ...rules, hasProjectFiles: true, memoryCount: 1 }),
    "All 4 messages, your document, files from this chat's project and your memory"
  );
});

test('without context only the new message goes, with the files of the project', () => {
  const single = { ...rules, isMultiTurn: false };
  assert.equal(describeSentContext(chat(3), [], single), 'Only your next message');
  assert.equal(
    describeSentContext(chat(3), [], { ...single, hasProjectFiles: true }),
    "Only your next message, and files from this chat's project"
  );
  assert.equal(
    describeSentContext(chat(3), [], { ...rules, hasProjectFiles: true }),
    "All 6 messages, and files from this chat's project"
  );
});

test('a document goes again, also once its message is an old one', () => {
  const messages = chat(12);
  messages[0] = { ...messages[0], imageAttachments: [pdf] };
  assert.equal(
    describeSentContext(messages, [], rules),
    'Your last 14 of 24 messages, and your document'
  );
  assert.equal(
    describeSentContext(messages.slice(0, 4), [], rules),
    'All 4 messages, and your document'
  );
  // A new one in the message box takes its place.
  const other = { ...pdf, id: 'other' };
  assert.equal(describeSentContext(messages, [other], rules), 'Your last 14 of 24 messages');
  messages[0] = { ...messages[0], isLeftOut: true };
  assert.equal(describeSentContext(messages, [], rules), 'Your last 14 of 24 messages');
});
