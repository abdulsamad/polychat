import { resetStorage } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { getDefaultThread, type IThreads } from '@/store';
import { DEMO_SET_VERSION } from './demo-threads';
import { updateExampleChats } from './example-chats';
import {
  dismissDemoThreads,
  getMessages,
  getThreads,
  setActiveWorkspaceAccount,
  updateThreads,
} from './storage';

beforeEach(async () => {
  await resetStorage();
  setActiveWorkspaceAccount('me');
});

const makeExample = (id: string, demoVersion: number) => {
  const thread = getDefaultThread();
  return {
    ...thread,
    id,
    metadata: { ...thread.metadata, isDemo: true, demoVersion },
  } as unknown as IThreads[number];
};

test('an account without chats gets the examples, with their messages', async () => {
  const added = await updateExampleChats([]);
  const stored = await getThreads();
  assert.ok(stored.length > 5);
  assert.ok(stored.every(({ metadata }) => metadata.isDemo));
  assert.deepEqual(added?.chats.map(({ id }) => id).sort(), stored.map(({ id }) => id).sort());
  const messages = await getMessages();
  assert.ok(stored.every(({ id }) => messages[id]?.length));
  // Nothing more to do on the next page.
  assert.equal(await updateExampleChats(stored), null);
});

test('examples someone removed stay away, for that account only', async () => {
  await dismissDemoThreads();
  assert.equal(await updateExampleChats([]), null);
  assert.deepEqual(await getThreads(), []);
  setActiveWorkspaceAccount('someone else');
  assert.ok(await updateExampleChats([]));
});

test('an account that changes meanwhile gets nothing written', async () => {
  const update = updateExampleChats([]);
  setActiveWorkspaceAccount('someone else');
  assert.equal(await update, null);
  assert.deepEqual(await getThreads(), []);
});

test('chats another tab saved since are kept', async () => {
  const own = getDefaultThread();
  await updateThreads(() => [own]);
  await updateExampleChats([]);
  assert.ok((await getThreads()).some(({ id }) => id === own.id));
});

test('an older set is swapped, and own chats stay', async () => {
  const own = getDefaultThread();
  const old = [makeExample('demo-sketch', 13), makeExample('demo-cup', 13)];
  await updateThreads(() => [own, ...old]);
  const updated = await updateExampleChats(await getThreads());
  assert.deepEqual([...(updated?.removedIds ?? [])].sort(), ['demo-cup', 'demo-sketch']);
  const stored = await getThreads();
  assert.deepEqual(updated?.chats.map(({ id }) => id).sort(), stored.map(({ id }) => id).sort());
  assert.ok(stored.some(({ id }) => id === own.id));
  assert.ok(!stored.some(({ id }) => (id as string) === 'demo-cup'));
  assert.ok(
    stored.every(({ metadata }) => !metadata.isDemo || metadata.demoVersion === DEMO_SET_VERSION)
  );
});
