// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner:
//   esbuild apps/client/app/utils/thread-forks.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     --alias:localforage=./apps/client/app/utils/localforage.test-stub.ts \
//     --outfile=/tmp/thread-forks.test.mjs
//   node --test /tmp/thread-forks.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDefaultThread, type IMessage } from '@/store';
import {
  MAX_FORK_DEPTH,
  createFork,
  getForkLineage,
  getForkLinksByMessage,
  groupThreadsByRoot,
} from './thread-forks';

const message = (
  id: string,
  role: IMessage['role'],
  extra: Partial<IMessage['metadata']> = {}
): IMessage => ({
  id: id as IMessage['id'],
  role,
  type: 'text',
  content: `${role} ${id}`,
  metadata: { model: getDefaultThread().settings.model, profile: null, timestamp: 1, ...extra },
});

const chat = [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user'), message('a2', 'assistant')];

const named = (name: string) => {
  const thread = getDefaultThread();
  return { ...thread, metadata: { ...thread.metadata, name } };
};

test('a fork copies up to and including the reply, without live-stream fields', () => {
  const root = named('Trip');
  const withActivity = [...chat];
  withActivity[1] = { ...withActivity[1], webActivity: { activity: 'searching' } as never };
  const fork = createFork(root, withActivity, 'a1');
  assert.ok(fork);
  assert.deepEqual(
    fork.messages.map(({ id }) => id),
    ['u1', 'a1']
  );
  assert.equal(fork.messages[1].webActivity, undefined);
  assert.equal(fork.thread.metadata.name, 'Fork of Trip');
  assert.deepEqual(fork.thread.metadata.fork, {
    rootId: root.id,
    parentId: root.id,
    messageId: 'a1',
    depth: 1,
  });
  assert.notEqual(fork.thread.id, root.id);
  assert.equal(fork.thread.metadata.incognito, undefined);
});

test('only finished replies in non-demo chats can be forked', () => {
  const root = named('Trip');
  assert.equal(createFork(root, chat, 'u1'), null);
  assert.equal(createFork(root, chat, 'missing'), null);
  const streaming = [...chat.slice(0, 3), message('a2', 'assistant', { requestState: 'streaming' })];
  assert.equal(createFork(root, streaming, 'a2'), null);
  const demo = { ...root, metadata: { ...root.metadata, isDemo: true } };
  assert.equal(createFork(demo, chat, 'a1'), null);
});

test('lineage goes three deep, then a fork becomes a sibling', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a2')!.thread;
  const two = createFork(one, chat, 'a2')!.thread;
  const three = createFork(two, chat, 'a2')!.thread;
  const four = createFork(three, chat, 'a2')!.thread;

  assert.equal(one.metadata.name, 'Fork of Trip');
  assert.equal(three.metadata.name, 'Fork of Trip');
  assert.equal(three.metadata.fork?.depth, MAX_FORK_DEPTH);
  assert.equal(three.metadata.fork?.parentId, two.id);
  // The fourth is a sibling of the third: same parent, same depth, same root.
  assert.equal(four.metadata.fork?.depth, MAX_FORK_DEPTH);
  assert.equal(four.metadata.fork?.parentId, two.id);
  assert.equal(four.metadata.fork?.rootId, root.id);
});

test('a fork of an incognito chat is incognito', () => {
  const root = named('Trip');
  const incognito = createFork(root, chat, 'a1', { incognito: true })!.thread;
  assert.equal(incognito.metadata.incognito, true);
  assert.equal(createFork(incognito, chat, 'a1')!.thread.metadata.incognito, true);
});

test('forks group under their root, and list alone when the root is gone', () => {
  const root = named('Trip');
  const other = named('Other');
  const one = createFork(root, chat, 'a1')!.thread;
  const two = { ...createFork(one, chat, 'a1')!.thread };
  two.metadata = { ...two.metadata, timestamp: one.metadata.timestamp + 1 };

  const groups = groupThreadsByRoot([two, root, other, one]);
  assert.deepEqual(
    groups.map(({ thread, forks }) => [thread.id, forks.map(({ id }) => id)]),
    [
      [root.id, [two.id, one.id]],
      [other.id, []],
    ]
  );

  const orphaned = groupThreadsByRoot([one, two, other]);
  assert.deepEqual(
    orphaned.map(({ thread }) => thread.id),
    [one.id, two.id, other.id]
  );
});

test('lineage runs root first and marks a missing ancestor', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a1')!.thread;
  const two = createFork(one, chat, 'a1')!.thread;

  assert.deepEqual(
    getForkLineage(two, [root, one, two]).map((link) => link?.name),
    ['Trip', 'Fork of Trip']
  );
  assert.deepEqual(getForkLineage(two, [root, two]), [null]);
  assert.deepEqual(getForkLineage(root, [root]), []);
});

test('a reply links to the other chats that branch there', () => {
  const root = named('Trip');
  const atFirst = createFork(root, chat, 'a1')!.thread;
  const alsoAtFirst = createFork(root, chat, 'a1')!.thread;
  const atSecond = createFork(root, chat, 'a2')!.thread;
  const family = [root, atFirst, alsoAtFirst, atSecond];

  const fromRoot = getForkLinksByMessage(root, family);
  assert.deepEqual(
    fromRoot.get('a1')?.map(({ id }) => id),
    [atFirst.id, alsoAtFirst.id]
  );
  assert.deepEqual(
    fromRoot.get('a2')?.map(({ id }) => id),
    [atSecond.id]
  );

  // From a fork: its parent and its sibling at the fork point, never itself.
  const fromFork = getForkLinksByMessage(atFirst, family);
  assert.deepEqual(
    fromFork.get('a1')?.map(({ id }) => id),
    [root.id, alsoAtFirst.id]
  );
});
