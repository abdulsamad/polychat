// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner
// (see chat-queue.test.ts for the command).
import { setMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { IMessage } from '@/store';
import {
  clearLocalData,
  deleteAllChats,
  getSavedVideo,
  lforage,
  removeVideosOf,
  saveVideo,
  setActiveWorkspaceAccount,
  sweepSavedVideos,
} from '@/utils/lforage';
import type { StoredKey } from '@/utils/storage-keys';
import { stubStores } from './localforage.test-stub';

const clip = (size: number) => new Blob(['x'.repeat(size)], { type: 'video/mp4' });
const reply = (jobId: string) =>
  ({ id: jobId, role: 'assistant', type: 'video_url', video_url: { jobId } }) as IMessage;
const isSaved = async (jobId: string) => Boolean(await getSavedVideo(jobId));

beforeEach(() => {
  stubStores.forEach((store) => store.clear());
  setActiveWorkspaceAccount('account');
});

test('a saved video reads back whole, and only for its own account', async () => {
  assert.equal(await saveVideo('job', clip(10)), 'saved');
  assert.equal(await saveVideo('job', clip(10)), 'saved');
  assert.equal((await getSavedVideo('job'))?.size, 10);
  assert.equal((await getSavedVideo('job'))?.type, 'video/mp4');
  setActiveWorkspaceAccount('account-2');
  assert.equal(await isSaved('job'), false);
});

test('a full store refuses the new video and removes none', async () => {
  assert.equal(await saveVideo('a', clip(6), 10), 'saved');
  assert.equal(await saveVideo('b', clip(5), 10), 'full');
  assert.equal(await saveVideo('c', clip(4), 10), 'saved');
  assert.deepEqual(
    [await isSaved('a'), await isSaved('b'), await isSaved('c')],
    [true, false, true]
  );
});

test('a copy that does not read back whole is not called saved', async () => {
  const { setItem } = lforage;
  lforage.setItem = (async (key: StoredKey, value: { savedAt: number }) =>
    setItem(key, { ...value, blob: clip(3) })) as typeof setItem;
  try {
    assert.equal(await saveVideo('job', clip(10)), 'failed');
  } finally {
    lforage.setItem = setItem;
  }
  assert.equal(await isSaved('job'), false);
  assert.equal(await saveVideo('job', clip(10)), 'saved');
});

test('a browser out of room says so', async () => {
  const { setItem } = lforage;
  lforage.setItem = async () => {
    throw new DOMException('No room', 'QuotaExceededError');
  };
  try {
    assert.equal(await saveVideo('job', clip(10)), 'full');
  } finally {
    lforage.setItem = setItem;
  }
});

test("a deleted chat's videos go, except one a fork still shows", async () => {
  await saveVideo('own', clip(1));
  await saveVideo('shared', clip(1));
  await saveVideo('other', clip(1));
  await setMessages({ fork: [reply('shared')], other: [reply('other')] });
  await removeVideosOf([reply('own'), reply('shared')]);
  assert.deepEqual(
    [await isSaved('own'), await isSaved('shared'), await isSaved('other')],
    [false, true, true]
  );
});

test('a video an open incognito chat still shows is kept', async () => {
  await saveVideo('job', clip(1));
  await removeVideosOf([reply('job')], [reply('job')]);
  assert.equal(await isSaved('job'), true);
  await removeVideosOf([reply('job')]);
  assert.equal(await isSaved('job'), false);
});

test('the sweep removes a video only after a whole day unused, however old it is', async () => {
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  await saveVideo('job', clip(1));
  await saveVideo('used', clip(1));
  const used = [reply('used')];
  await setMessages({ chat: [reply('job'), ...used] });
  await sweepSavedVideos([], now);
  // Its message goes ten days on: the day counts from the first sweep that finds it unused.
  await setMessages({ chat: used });
  await sweepSavedVideos([], now + 240 * hour);
  await sweepSavedVideos([], now + 263 * hour);
  assert.equal(await isSaved('job'), true);
  // Back again, from Undo say, so the count starts over.
  await setMessages({ chat: [reply('job'), ...used] });
  await sweepSavedVideos([], now + 264 * hour);
  await setMessages({ chat: used });
  await sweepSavedVideos([], now + 270 * hour);
  await sweepSavedVideos([], now + 290 * hour);
  assert.equal(await isSaved('job'), true);
  await sweepSavedVideos([], now + 295 * hour);
  assert.deepEqual([await isSaved('job'), await isSaved('used')], [false, true]);
});

test("deleting all chats, or everything, removes this account's videos only", async () => {
  for (const remove of [deleteAllChats, clearLocalData]) {
    setActiveWorkspaceAccount('account-2');
    await saveVideo('theirs', clip(1));
    setActiveWorkspaceAccount('account');
    await saveVideo('mine', clip(1));
    await remove();
    assert.equal(await isSaved('mine'), false);
    setActiveWorkspaceAccount('account-2');
    assert.equal(await isSaved('theirs'), true);
  }
});
