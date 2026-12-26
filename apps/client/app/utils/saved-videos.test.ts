// Bundle with esbuild, then run node's test runner
// (see chat-queue.test.ts for the command).
import { changeReads, failWrites, resetStorage, setMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { IMessage } from '@/store';
import {
  clearLocalData,
  deleteAllChats,
  getSavedVideo,
  getShownSavedVideos,
  removeVideosOf,
  saveVideo,
  setActiveWorkspaceAccount,
  sweepSavedVideos,
} from '@/utils/storage';

const clip = (size: number) => new Blob(['x'.repeat(size)], { type: 'video/mp4' });
const reply = (jobId: string) =>
  ({ id: jobId, role: 'assistant', type: 'video_url', video_url: { jobId } }) as IMessage;
const isSaved = async (jobId: string) => Boolean(await getSavedVideo(jobId));

beforeEach(async () => {
  await resetStorage();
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
  changeReads('videoData', (row: object) => row && { ...row, blob: clip(3) });
  assert.equal(await saveVideo('job', clip(10)), 'failed');
  changeReads('videoData', null);
  assert.equal(await isSaved('job'), false);
  assert.equal(await saveVideo('job', clip(10)), 'saved');
});

test('two saves of one video at once keep it, and count it once', async () => {
  let writes = 0;
  failWrites('videoData', () =>
    (writes += 1) > 1 ? new DOMException('No room', 'QuotaExceededError') : undefined
  );
  const both = () => Promise.all([saveVideo('job', clip(10), 15), saveVideo('job', clip(10), 15)]);
  assert.deepEqual(await both(), ['saved', 'saved']);
  assert.equal((await getSavedVideo('job'))?.size, 10);
  assert.equal(writes, 1);
});

test('a copy written elsewhere is called saved only once it can be read, and is never removed', async () => {
  await saveVideo('job', clip(10));
  const unreadable = () => {
    throw new Error('Lost its data');
  };
  changeReads(
    'videoData',
    (row: { blob: Blob } | null) =>
      row && { ...row, blob: Object.assign(clip(10), { slice: unreadable }) }
  );
  assert.equal(await saveVideo('job', clip(10)), 'failed');
  changeReads('videoData', null);
  assert.equal(await isSaved('job'), true);
});

test('a browser out of room says so', async () => {
  failWrites('videoData', () => new DOMException('No room', 'QuotaExceededError'));
  assert.equal(await saveVideo('job', clip(10)), 'full');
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

test('only the saved videos that a stored message shows are listed', async () => {
  for (const jobId of ['shown', 'unused']) await saveVideo(jobId, clip(10));
  await setMessages({ chat: [reply('shown'), reply('not saved')] });
  assert.deepEqual(await getShownSavedVideos(), [{ jobId: 'shown', bytes: 10 }]);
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
