// Bundle with esbuild, then run node's test runner
// (see chat-queue.test.ts for the command).
import { failWrites, resetStorage } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  clearThreadMessagesAtom,
  composerAttachmentsAtom,
  composerDraftSessionEffect,
  editorAtom,
  getDefaultThread,
  leaveAccountDraftAtom,
  messageSaveEffect,
  readingFilesAtom,
  restoreComposerDraftAtom,
  sweepStorageAtom,
  threadAtom,
  threadMessagesAtom,
  threadSaveEffect,
  waitForPersistence,
  workspaceReadyAtom,
  type IMessage,
} from '@/store';
import { deleteStoredChatsAtom } from '@/store/delete-chats';
import {
  deleteAllChats,
  getAnonymousWorkspaceAccount,
  getChatFileIds,
  setActiveWorkspaceAccount,
} from '@/utils/storage';
import { withFile } from '@/utils/stored-files';
import { stubFileReader } from './stored-files.test-stub';

stubFileReader();

const session = new Map<string, string>();
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
    removeItem: (key: string) => session.delete(key),
  },
});

const attach = (id: string): ImageAttachment => ({
  id,
  name: `${id}.csv`,
  mediaType: 'text/csv' as ImageAttachment['mediaType'],
  size: id.length,
  dataUrl: `data:text/csv;base64,${Buffer.from(id).toString('base64')}`,
});

/** The effect runs, and what it queued is stored. */
const settle = async () => {
  await new Promise(setImmediate);
  await waitForPersistence().catch(() => undefined);
  await new Promise(setImmediate);
};

let close = () => {};
/** A page of this tab: opening one closes the one before, as a reload does. */
const openPage = async () => {
  close();
  const store = createStore();
  const problem = await store.set(restoreComposerDraftAtom);
  store.set(workspaceReadyAtom, true);
  const end = store.sub(composerDraftSessionEffect, () => {});
  close = () => {
    end();
    close = () => {};
  };
  await settle();
  return { store, problem };
};

let account = 0;
beforeEach(async () => {
  close();
  await settle();
  await resetStorage();
  session.clear();
  setActiveWorkspaceAccount(`draft-${(account += 1)}`);
});

test('text and files come back after a reload, and a sweep leaves the files', async () => {
  const { store } = await openPage();
  store.set(editorAtom, '<p>Hello</p>');
  store.set(composerAttachmentsAtom, [attach('a')]);
  await settle();
  // Opening Compare sweeps while the composer still holds the file itself.
  await store.set(sweepStorageAtom);
  assert.doesNotMatch([...session.values()].join(), /base64/);

  const { store: next, problem } = await openPage();
  assert.equal(problem, undefined);
  assert.equal(next.get(editorAtom), '<p>Hello</p>');
  await next.set(sweepStorageAtom);
  const [file] = next.get(composerAttachmentsAtom);
  assert.deepEqual(await withFile(file), attach('a'));

  // And again, from the pointer.
  const { store: third } = await openPage();
  assert.equal(third.get(composerAttachmentsAtom).length, 1);
});

test('a sent draft does not come back, and its file is swept', async () => {
  const { store } = await openPage();
  store.set(editorAtom, '<p>Hello</p>');
  store.set(composerAttachmentsAtom, [attach('a')]);
  await settle();
  store.set(editorAtom, '');
  store.set(composerAttachmentsAtom, []);
  await settle();
  assert.equal(session.size, 0);
  const { store: next } = await openPage();
  assert.equal(next.get(editorAtom), '');
  await next.set(sweepStorageAtom);
  assert.deepEqual(await getChatFileIds(), []);
});

test('nothing of an incognito chat is kept', async () => {
  const { store } = await openPage();
  store.set(editorAtom, '<p>Before</p>');
  await settle();
  const thread = getDefaultThread();
  store.set(threadAtom, { ...thread, metadata: { ...thread.metadata, incognito: true } });
  store.set(editorAtom, '<p>Secret</p>');
  store.set(composerAttachmentsAtom, [attach('secret')]);
  await settle();
  assert.equal(session.size, 0);
  assert.deepEqual(await getChatFileIds(), []);

  // Moved to a chat that is kept, the draft is too.
  store.set(threadAtom, thread);
  await settle();
  assert.equal((await getChatFileIds()).length, 1);
});

test('files that are gone or were never stored are named, and the text stays', async () => {
  const { store } = await openPage();
  store.set(editorAtom, '<p>Hello</p>');
  store.set(composerAttachmentsAtom, [attach('a')]);
  store.set(readingFilesAtom, [attach('slow')]);
  await settle();
  await deleteAllChats();
  const { store: next, problem } = await openPage();
  assert.equal(problem, "slow.csv, a.csv weren't kept in the reload. Attach them again.");
  assert.equal(next.get(editorAtom), '<p>Hello</p>');
  assert.deepEqual(next.get(composerAttachmentsAtom), []);
});

test('a file that does not fit stays in the composer and is named after a reload', async (t) => {
  t.mock.method(console, 'error', () => {});
  failWrites('fileData', () => new DOMException('Full', 'QuotaExceededError'));
  const { store } = await openPage();
  store.set(composerAttachmentsAtom, [attach('a')]);
  await settle();
  assert.equal(store.get(composerAttachmentsAtom).length, 1);
  const { problem } = await openPage();
  assert.equal(problem, "a.csv wasn't kept in the reload. Attach it again.");
});

test("another account doesn't get the draft, and newer text is not replaced", async () => {
  const { store } = await openPage();
  store.set(editorAtom, '<p>Mine</p>');
  await settle();
  close();

  const typed = createStore();
  typed.set(editorAtom, '<p>Newer</p>');
  await typed.set(restoreComposerDraftAtom);
  assert.equal(typed.get(editorAtom), '<p>Newer</p>');

  setActiveWorkspaceAccount('someone-else');
  const other = createStore();
  await other.set(restoreComposerDraftAtom);
  assert.equal(other.get(editorAtom), '');
});

test('a damaged draft is ignored', async () => {
  for (const saved of ['{', '1', JSON.stringify({ accountId: `draft-${account}`, html: 5 })]) {
    session.set('polychat-composer-draft', saved);
    const store = createStore();
    assert.equal(await store.set(restoreComposerDraftAtom), undefined);
    assert.equal(store.get(editorAtom), '');
  }
});

test('a sent file goes with its chat, and one put back in the composer is kept again', async () => {
  const { store } = await openPage();
  const ends = [store.sub(messageSaveEffect, () => {}), store.sub(threadSaveEffect, () => {})];
  const thread = getDefaultThread();
  const file = attach('a');
  store.set(threadAtom, thread);
  store.set(composerAttachmentsAtom, [file]);
  await settle();
  store.set(threadMessagesAtom, {
    [thread.id]: [
      {
        id: crypto.randomUUID(),
        role: 'user',
        type: 'text',
        content: 'Hello',
        imageAttachments: [file],
        metadata: { model: thread.settings.model, profile: null, timestamp: 1 },
      } as IMessage,
    ],
  });
  store.set(composerAttachmentsAtom, []);
  await settle();
  assert.equal((await getChatFileIds()).length, 1);
  await store.set(deleteStoredChatsAtom, () => [thread.id]);
  await settle();
  assert.deepEqual(await getChatFileIds(), []);

  store.set(composerAttachmentsAtom, [file]);
  await settle();
  assert.equal((await getChatFileIds()).length, 1);
  ends.forEach((end) => end());
});

test('turning on incognito removes a file already kept for the draft', async () => {
  const { store } = await openPage();
  const thread = getDefaultThread();
  store.set(threadAtom, thread);
  store.set(composerAttachmentsAtom, [attach('secret')]);
  await settle();
  assert.equal((await getChatFileIds()).length, 1);
  store.set(threadAtom, { ...thread, metadata: { ...thread.metadata, incognito: true } });
  await settle();
  assert.deepEqual(await getChatFileIds(), []);
  assert.equal(store.get(composerAttachmentsAtom).length, 1);
});

test('coming back to a chat while a file is read does not call it lost', async () => {
  const { store } = await openPage();
  store.set(readingFilesAtom, [attach('slow')]);
  await settle();
  store.set(workspaceReadyAtom, false);
  assert.equal(await store.set(restoreComposerDraftAtom), undefined);
});

test('text is cleared when an account is left, and stays when someone signs in', async () => {
  for (const [from, text] of [
    ['signed-in', ''],
    [getAnonymousWorkspaceAccount(), '<p>Mine</p>'],
  ]) {
    setActiveWorkspaceAccount(from);
    const { store } = await openPage();
    store.set(editorAtom, '<p>Mine</p>');
    await settle();
    store.set(workspaceReadyAtom, false);
    store.set(clearThreadMessagesAtom);
    store.set(leaveAccountDraftAtom, from);
    setActiveWorkspaceAccount('next');
    await store.set(restoreComposerDraftAtom);
    store.set(workspaceReadyAtom, true);
    await settle();
    assert.equal(store.get(editorAtom), text);
    assert.equal([...session.values()].join().includes('Mine'), Boolean(text));
  }
});

test('leaving the workspace clears the files with it', async () => {
  const { store } = await openPage();
  store.set(composerAttachmentsAtom, [attach('a')]);
  await settle();
  store.set(clearThreadMessagesAtom);
  await store.set(sweepStorageAtom);
  assert.deepEqual(await getChatFileIds(), []);
});
