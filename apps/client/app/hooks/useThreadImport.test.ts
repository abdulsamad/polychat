// Run with `pnpm test useThreadImport`. The hook only needs a store and a router around it.
import { failWrites } from '@/utils/storage.test-helper';
import { stubFileReader } from '@/utils/stored-files.test-stub';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import {
  getDefaultThread,
  messageSaveEffect,
  threadMessagesAtom,
  workspaceReadyAtom,
  type IMessage,
} from '@/store';
import { getMessages, getThreads, setActiveWorkspaceAccount } from '@/utils/storage';
import { makeThreadJson } from '@/utils/thread-export';
import { createFork, groupThreadsByRoot } from '@/utils/thread-forks';
import { useThreadImport } from './useThreadImport';

const say = (id: string, role: IMessage['role']) =>
  ({
    id,
    role,
    type: 'text',
    content: id,
    metadata: { timestamp: 1, model: 'claude-x', profile: null },
  }) as unknown as IMessage;

/** The hook's function, in a workspace of its own whose messages are saved. */
const setUp = (account: string) => {
  const globals = globalThis as { window?: unknown; matchMedia?: unknown };
  globals.window ??= globalThis;
  globals.matchMedia ??= () => ({ matches: false });
  setActiveWorkspaceAccount(account);
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  const stopSaving = store.sub(messageSaveEffect, () => {});
  let importFiles: ReturnType<typeof useThreadImport> | undefined;
  const Import = () => {
    importFiles = useThreadImport();
    return null;
  };
  renderToString(
    createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(Import)))
  );
  return { store, stopSaving, importFiles: importFiles! };
};

test('a family is stored under its chat, and one that fails to store leaves nothing', async () => {
  const { store, stopSaving, importFiles } = setUp('import-account');

  const root = getDefaultThread();
  root.metadata.name = 'Trip';
  const messages = [say('q1', 'user'), say('a1', 'assistant'), say('q2', 'user')];
  const first = createFork(root, messages, 'a1', { name: 'Hotels' })!;
  const nested = createFork(first.thread, first.messages, 'a1', { name: 'Food' })!;
  const { file } = await makeThreadJson({ thread: root, messages }, [nested, first]);
  const exported = new File([file], 'trip.json', { type: 'application/json' });

  await importFiles([exported]);
  const threads = await getThreads();
  const groups = groupThreadsByRoot(threads);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].thread.metadata.name, 'Trip (imported)');
  assert.deepEqual(
    groups[0].forks.map(({ metadata }) => [metadata.name, metadata.fork?.depth]),
    [
      ['Food', 2],
      ['Hotels', 1],
    ]
  );
  const stored = await getMessages();
  assert.deepEqual(
    threads.map(({ id }) => stored[id].length),
    [3, 2, 2]
  );

  failWrites('messages', () => new DOMException('full', 'QuotaExceededError'));
  try {
    await importFiles([exported]);
  } finally {
    failWrites('messages', null);
    stopSaving();
  }
  const ids = threads.map(({ id }) => id).sort();
  assert.deepEqual((await getThreads()).map(({ id }) => id).sort(), ids);
  assert.deepEqual(Object.keys(store.get(threadMessagesAtom)).sort(), ids);
});

test("an example's file is read once for all the messages and forks that name it", async () => {
  const { store, stopSaving, importFiles } = setUp('example-account');
  stubFileReader();
  const { fetch } = globalThis;
  const read: string[] = [];
  globalThis.fetch = (async (address: string) => {
    read.push(address);
    return new Response(new Blob(['poster'], { type: 'image/jpeg' }));
  }) as typeof fetch;
  try {
    const picture = { name: 'a.jpg', mediaType: 'image/jpeg', size: 6, dataUrl: '/demo/a.jpg' };
    const asked = {
      ...say('q1', 'user'),
      imageAttachments: [
        { ...picture, id: 'one' },
        { ...picture, id: 'two' },
        // A page answers for a missing file, so another type than it says stays as it was.
        { ...picture, id: 'three', mediaType: 'image/png' },
      ],
    } as IMessage;
    const root = getDefaultThread();
    const messages = [asked, say('a1', 'assistant')];
    const fork = createFork(root, messages, 'a1')!;
    const json = JSON.stringify({
      thread: root,
      messages,
      forks: [{ ...fork, messages: ['q1', 'a1'] }],
    });
    await importFiles([new File([json], 'example.json')]);
    assert.deepEqual(read, ['/demo/a.jpg']);
    const chats = Object.values(store.get(threadMessagesAtom));
    assert.equal(chats.length, 2);
    for (const [{ imageAttachments = [] }] of chats) {
      const [one, two, three] = imageAttachments;
      assert.ok(!one.dataUrl.startsWith('/demo/') && !two.dataUrl.startsWith('/demo/'));
      assert.equal(three.dataUrl, '/demo/a.jpg');
    }
  } finally {
    globalThis.fetch = fetch;
    stopSaving();
  }
});
