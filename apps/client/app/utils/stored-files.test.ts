// Bundle with esbuild, then run node's test runner
// (see chat-queue.test.ts for the command). `save-model.test.ts` tries random orders of all this.
import {
  changeReads,
  failWrites,
  resetStorage,
  setMessages,
  updateMessages,
} from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  activeChatJobsAtom,
  clearThreadMessagesAtom,
  composerAttachmentsAtom,
  deletedCompareRunsAtom,
  fileHoldersAtom,
  forgetCompareRunsAtom,
  forgetProjectFilesAtom,
  getDefaultThread,
  hydrateThreadMessagesAtom,
  incognitoThreadsAtom,
  messageSaveEffect,
  previousRepliesAtom,
  queuedChatJobsAtom,
  readingFilesAtom,
  removeThreadMessageAtom,
  reloadChatFromStorageAtom,
  retryUnsaved,
  restoreThreadMessageAtom,
  shownCompareRunAtom,
  sweepStorageAtom,
  threadMessagesAtom,
  waitForPersistence,
  workspaceReadyAtom,
  type ChatJob,
  type IMessage,
} from '@/store';
import { getMainPicture, readPicture } from '@/utils/chat-images';
import { buildContextMessages } from '@/utils/chat-context';
import { DOCX_MEDIA_TYPE, PDF_MEDIA_TYPE, PPTX_MEDIA_TYPE } from '@/utils';
import {
  addProjectFilesAtom,
  deleteProjectAtom,
  ProjectGoneError,
  removeProjectFileAtom,
  restoreProjectFileAtom,
} from '@/store/projects';
import { getProjectFiles } from '@/utils/projects';
import { requestDataCheck, getDataChecks } from '@/utils/data-check';
import { decodeDataUrl } from '@/utils/data-url';
import {
  clearCompareRuns,
  clearCompareVotes,
  clearLocalData,
  deleteAllChats,
  deleteCompareRuns,
  getChatFile,
  getChatFileIds,
  getCompareRuns,
  getCompareVotes,
  getMessages,
  hashFile,
  readChatFile,
  removeUnusedFiles,
  saveChatFile,
  saveCompareRuns,
  saveCompareVote,
  setActiveWorkspaceAccount,
  type ICompareRun,
  updateProjects,
} from '@/utils/storage';
import { collectPythonFiles, isPythonFile } from '@/utils/python/chat-files';
import { getFailedSaves } from '@/utils/save-status';
import { shareWithFiles } from '@/utils/share-message';
import { parseThreadExport } from '@/utils/thread-import';
import {
  findMissingFiles,
  getMissingFiles,
  fileStore,
  isPointer,
  nameMissingFiles,
  readReferences,
  storeFiles,
  withFile,
  withFiles,
} from './stored-files';
import { stubFileReader } from './stored-files.test-stub';

stubFileReader();

// An open channel would keep the test running.
const { BroadcastChannel: Channel } = globalThis;
globalThis.BroadcastChannel = class extends Channel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref: () => void }).unref();
  }
};

const attach = (id: string, content = id, mediaType = 'text/csv'): ImageAttachment => ({
  id,
  name: `${id}.csv`,
  mediaType: mediaType as ImageAttachment['mediaType'],
  size: content.length,
  dataUrl: `data:${mediaType};base64,${Buffer.from(content).toString('base64')}`,
});
const message = (id: string, ...imageAttachments: ImageAttachment[]) =>
  ({ id, role: 'user', type: 'text', content: id, metadata: {}, imageAttachments }) as IMessage;

/** Saves a file as a message save does, and gives the pointer to it. */
const keep = async (file: ImageAttachment) => {
  let pointer = file;
  await updateMessages(async (stored) => {
    const { stored: kept } = await storeFiles({ chat: [message('m', file)] });
    pointer = kept.chat[0].imageAttachments![0];
    return stored;
  });
  assert.ok(isPointer(pointer));
  return pointer;
};

let account = 0;
let stop = () => {};
/** A tab with the save of its messages running. */
const openTab = () => {
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  const end = store.sub(messageSaveEffect, () => {});
  stop = () => {
    store.set(workspaceReadyAtom, false);
    store.set(clearThreadMessagesAtom);
    end();
  };
  return store;
};
type FileData = { id: string; blob: Blob };
const full = () => new DOMException('Full', 'QuotaExceededError');
const quietly = async <T>(run: () => Promise<T>) => {
  const { error } = console;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = error;
  }
};
const save = () => waitForPersistence().catch(() => undefined);

beforeEach(async () => {
  stop();
  stop = () => {};
  await save();
  await resetStorage();
  fileStore.isWriting = false;
  setActiveWorkspaceAccount(`files-${(account += 1)}`);
});

test('a file comes back exactly as it was attached, and is stored once', async () => {
  const bytes = Buffer.from(Array.from({ length: 5000 }, (_, at) => (at * 7) % 256)).toString(
    'latin1'
  );
  const file = {
    ...attach('a', 'x', 'text/csv'),
    dataUrl: `data:text/csv;base64,${Buffer.from(bytes, 'latin1').toString('base64')}`,
  };
  const pointer = await keep(file);
  assert.equal(pointer.dataUrl, '');
  assert.match(pointer.fileId!, /^[0-9a-f]{64}$/);
  // Without the id, so what is sent to a model or a server is the same too.
  assert.deepEqual(await withFile(pointer), file);

  const again = await keep({ ...file, id: 'b' });
  assert.equal(again.fileId, pointer.fileId);
  assert.equal((await getChatFileIds()).length, 1);
  // The same bytes attached as another type keep their own.
  const json = { ...file, id: 'c', mediaType: 'application/json' as const };
  assert.match(
    (await withFile(await keep({ ...json }))).dataUrl,
    /^data:application\/json;base64,/
  );
});

test('an empty file is kept apart, and what is no file stays as it is', async () => {
  const empty = attach('empty', '');
  assert.deepEqual(await withFile(await keep(empty)), empty);
  const picture = attach('p', '', 'image/png');
  const others = [
    { ...picture, dataUrl: '/demo/photo.webp' },
    { ...picture, dataUrl: 'data:image/png;base64,%%%' },
    { ...picture, dataUrl: '', fileId: 'f'.repeat(64) },
  ];
  const messages = [message('m', ...others), drawn({ url: '/demo/a.webp', alt: '', size: '1x1' })];
  const { stored, fileIds, error } = await storeFiles({ chat: messages });
  assert.equal(error, undefined);
  assert.deepEqual(stored.chat, messages);
  // A file that is not here must not keep its chat from being saved.
  assert.equal(fileIds.chat.size, 0);
});

test('Word, PowerPoint and PDF files are kept apart like data files', async () => {
  for (const mediaType of [DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE, PDF_MEDIA_TYPE]) {
    const file = attach('contract', 'x', mediaType);
    assert.deepEqual(await withFile(await keep(file)), file);
  }
});

test('switched off, a save writes what it always did, and leaves pointers alone', async () => {
  const pointer = await keep(attach('kept'));
  const store = openTab();
  const messages = [message('a', attach('a')), message('b', pointer)];
  store.set(threadMessagesAtom, { chat: messages });
  await save();
  assert.deepEqual(await getMessages(), { chat: messages });
  assert.deepEqual(await getChatFileIds(), [pointer.fileId]);
});

test('switched on, messages are stored with pointers, and memory keeps the files', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  const made = attach('made');
  const messages = [message('a', attach('a')), { ...message('b'), fileAttachments: [made] }];
  store.set(threadMessagesAtom, { chat: messages });
  await save();
  const stored = (await getMessages())!.chat;
  assert.doesNotMatch(JSON.stringify(stored), /base64/);
  assert.deepEqual(await withFiles(stored), messages);
  assert.equal(store.get(threadMessagesAtom).chat, messages);

  // The files aren't written again with the next message.
  let writes = 0;
  failWrites('fileData', () => void (writes += 1));
  store.set(threadMessagesAtom, { chat: [...messages, message('c')] });
  await save();
  assert.equal(writes, 0);
  assert.equal((await getMessages())!.chat.length, 3);
});

test('a file that does not fit holds back its own chat only, until there is room', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  await setMessages({ big: [message('before')] });
  failWrites('fileData', full);
  await quietly(async () => {
    store.set(threadMessagesAtom, {
      big: [message('before'), message('a', attach('a'))],
      small: [message('b')],
    });
    await save();
  });
  assert.deepEqual(await getMessages(), { big: [message('before')], small: [message('b')] });
  assert.equal(getFailedSaves().messages, 'full');
  // Another chat is still saved meanwhile.
  await quietly(async () => {
    store.set(threadMessagesAtom, (all) => ({ ...all, other: [message('c')] }));
    await save();
  });
  assert.ok((await getMessages())!.other);

  failWrites('fileData', null);
  await retryUnsaved();
  assert.deepEqual(getFailedSaves(), {});
  const [, sent] = await withFiles((await getMessages())!.big);
  assert.deepEqual(sent, message('a', attach('a')));
});

test('a browser that cannot keep Blobs keeps the file in its message', async () => {
  fileStore.isWriting = true;
  failWrites('fileData', () => new DOMException('No Blobs here', 'DataCloneError'));
  const store = openTab();
  store.set(threadMessagesAtom, { chat: [message('a', attach('a'))] });
  await quietly(save);
  assert.deepEqual(await getMessages(), { chat: [message('a', attach('a'))] });
  assert.deepEqual(getFailedSaves(), {});
});

test('a disk that is full under another name holds back that chat only, too', async () => {
  fileStore.isWriting = true;
  failWrites('fileData', ([row]) =>
    (row as FileData).blob.size > 100 ? new DOMException('IOError', 'DataError') : undefined
  );
  const store = openTab();
  await quietly(async () => {
    store.set(threadMessagesAtom, {
      big: [message('a', attach('a', 'x'.repeat(200)))],
      small: [message('b')],
    });
    await save();
  });
  assert.deepEqual(await getMessages(), { small: [message('b')] });
  assert.equal(getFailedSaves().messages, 'unknown');
  assert.deepEqual(await getChatFileIds(), []);
});

test('a crash after the file and before its message leaves only a file, which goes', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  const order: string[] = [];
  failWrites('fileData', () => void order.push('file'));
  failWrites('messages', () => {
    order.push('message');
    return full();
  });
  store.set(threadMessagesAtom, { chat: [message('a', attach('a'))] });
  await quietly(save);
  // The file first, so there is no moment with a message that lacks it. A full browser is asked twice.
  assert.deepEqual(order, ['file', 'message', 'message']);
  assert.deepEqual(await getMessages(), {});
  assert.equal((await getChatFileIds()).length, 1);
  await removeUnusedFiles(() => []);
  assert.deepEqual(await getChatFileIds(), []);
});

test('a file deleted by another tab is written again with its chat', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  store.set(threadMessagesAtom, { chat: [message('a', attach('a'))] });
  await save();
  await deleteAllChats();
  assert.deepEqual(await getChatFileIds(), []);
  store.set(threadMessagesAtom, (all) => ({ chat: [...all.chat, message('b')] }));
  await save();
  assert.deepEqual(getMissingFiles(await withFiles((await getMessages())!.chat)), []);
});

test('a change that could not be saved survives a reload of its chat, pointer or not', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  const sent = message('a', attach('a'));
  store.set(threadMessagesAtom, { chat: [sent] });
  await save();
  failWrites('messages', full);
  const edited = { ...sent, metadata: { ...sent.metadata, requestState: 'failed' } } as IMessage;
  store.set(threadMessagesAtom, { chat: [edited] });
  await quietly(save);
  failWrites('messages', null);
  await store.set(reloadChatFromStorageAtom, 'chat' as never);
  assert.deepEqual(store.get(threadMessagesAtom).chat, [edited]);
});

test('the files of an incognito chat are never stored', async () => {
  fileStore.isWriting = true;
  const store = openTab();
  const thread = getDefaultThread();
  store.set(incognitoThreadsAtom, [
    { ...thread, metadata: { ...thread.metadata, incognito: true } },
  ]);
  store.set(threadMessagesAtom, { [thread.id]: [message('a', attach('secret'))] });
  await save();
  assert.deepEqual(await getChatFileIds(), []);
  assert.equal((await getMessages())?.[thread.id], undefined);
});

const runWith = (id: string, { fileId }: ImageAttachment): ICompareRun => ({
  id,
  timestamp: 1,
  prompt: id,
  winner: null,
  outputType: 'image',
  columns: [
    {
      id: 'c',
      model: 'openrouter/free',
      modelLabel: 'Free',
      provider: 'openrouter',
      status: 'done',
      content: '',
      image: { url: '', fileId, alt: '', size: '1x1' },
    },
  ],
});

test('cleanup keeps a file for as long as anything names it', async () => {
  const pointer = await keep(attach('a'));
  const using = [message('m', pointer)];
  const job = { id: 'job', imageAttachments: [pointer], messages: [] } as unknown as ChatJob;
  const sweep = async (store = createStore()) => {
    await removeUnusedFiles(() => store.get(fileHoldersAtom));
    return (await getChatFileIds()).length;
  };
  const holders: Record<string, (store: ReturnType<typeof createStore>) => unknown> = {
    'a stored chat': () => setMessages({ chat: using }),
    'a fork, once its root is gone': () => setMessages({ fork: using }),
    'a generated picture': () =>
      setMessages({ chat: [drawn({ url: '', fileId: pointer.fileId, alt: '', size: '1x1' })] }),
    'a file Python made': () =>
      setMessages({ chat: [{ ...using[0], fileAttachments: [pointer] }] }),
    'an open incognito chat': (store) => store.set(threadMessagesAtom, { incognito: using }),
    'a waiting prompt': (store) => store.set(queuedChatJobsAtom, [job]),
    'the prompt being answered': (store) => store.set(activeChatJobsAtom, [job]),
    'the previous reply': (store) =>
      store.set(previousRepliesAtom, { chat: { messages: using } } as never),
    'the composer': (store) => store.set(composerAttachmentsAtom, [pointer]),
    'the comparison on screen': (store) => store.set(shownCompareRunAtom, runWith('r', pointer)),
    'a deleted comparison Undo can bring back': (store) =>
      store.set(deletedCompareRunsAtom, [runWith('r', pointer)]),
    'a deleted message Undo can bring back': (store) => {
      store.set(threadMessagesAtom, { chat: using });
      const removed = store.set(removeThreadMessageAtom, { threadId: 'chat', id: 'm' });
      assert.ok(removed && !store.get(threadMessagesAtom).chat.length);
      store.set(restoreThreadMessageAtom, { threadId: 'other', ...removed });
    },
  };
  for (const [name, hold] of Object.entries(holders)) {
    await setMessages({});
    const store = createStore();
    await hold(store);
    assert.equal(await sweep(store), 1, name);
  }
  await setMessages({});
  assert.equal(await sweep(), 0);
});

test('the pictures of comparisons go once their Undo is over, but for those still used', async () => {
  const [own, shared, inChat, shown, loose] = await Promise.all(
    ['own', 'shared', 'chat', 'shown', 'loose'].map((id) => keepAsPointer(attach(id)))
  );
  const gone = [own, shared, inChat, shown].map((file, index) => runWith(`r${index}`, file));
  await saveCompareRuns([...gone, runWith('stays', shared)]);
  await setMessages({ chat: [message('m', inChat)] });
  const store = createStore();
  const left = async () => (await getChatFileIds()).sort();
  const idsOf = (...files: ImageAttachment[]) => files.map(({ fileId }) => fileId!).sort();

  store.set(deletedCompareRunsAtom, gone);
  store.set(shownCompareRunAtom, gone[3]);
  await deleteCompareRuns(gone.map(({ id }) => id));
  await store.set(sweepStorageAtom);
  assert.deepEqual(await left(), idsOf(own, shared, inChat, shown));

  await keepAsPointer(attach('loose'));
  await store.set(forgetCompareRunsAtom, gone);
  assert.deepEqual(await left(), idsOf(shared, inChat, shown, loose));

  store.set(shownCompareRunAtom, null);
  await store.set(sweepStorageAtom);
  assert.deepEqual(await left(), idsOf(shared, inChat));
});

test('deleting a chat removes its own files at once, and no others', async () => {
  const [own, shared, loose] = [
    await keep(attach('own')),
    await keep(attach('shared')),
    await keep(attach('loose')),
  ];
  await setMessages({ fork: [message('m', shared)] });
  await removeUnusedFiles(() => [], new Set([own.fileId!, shared.fileId!]));
  assert.deepEqual((await getChatFileIds()).sort(), [shared.fileId!, loose.fileId!].sort());
});

test('while another tab is open nothing is cleaned up, as it may use the file unseen', async () => {
  await keep(attach('a'));
  let close = () => {};
  await new Promise<void>((opened) => {
    void navigator.locks.request(
      `polychat-tab:files-${account}`,
      { mode: 'shared' },
      () =>
        new Promise<void>((done) => {
          close = done;
          opened();
        })
    );
  });
  await removeUnusedFiles(() => []);
  assert.equal((await getChatFileIds()).length, 1);
  close();
  await new Promise(setImmediate);
  await removeUnusedFiles(() => []);
  assert.equal((await getChatFileIds()).length, 0);
});

test('nothing is cleaned up when it cannot be read what is used', async () => {
  const pointer = await keep(attach('a'));
  await updateMessages((stored) => ({ ...stored, chat: [message('m', pointer)] }));
  changeReads('fileUses', () => {
    throw new Error('Unreadable');
  });
  await assert.rejects(removeUnusedFiles(() => []));
  assert.equal((await getChatFileIds()).length, 1);
});

test('a file that cannot be looked up is not removed over it', async () => {
  const pointer = await keep(attach('a'));
  changeReads('fileData', () => {
    throw new Error('Unreadable');
  });
  failWrites('fileData', full);
  await quietly(() => storeFiles({ chat: [message('m', attach('a'))] }));
  changeReads('fileData', null);
  assert.ok(await getChatFile(pointer.fileId!));
});

/** The browser lost a file's data: what reading it gives then differs by browser. */
const damages: Record<string, () => Blob> = {
  // Firefox and Safari: the size it had, and nothing in it.
  hollow: () => {
    const blob = new Blob(['a']);
    blob.arrayBuffer = async () => new ArrayBuffer(0);
    blob.slice = () => new Blob([]);
    return blob;
  },
  // Chrome.
  unreadable: () => {
    const blob = new Blob(['a']);
    const fail = async () => {
      throw new DOMException('Gone', 'NotFoundError');
    };
    blob.arrayBuffer = fail;
    blob.slice = () => Object.assign(new Blob([]), { arrayBuffer: fail });
    return blob;
  },
  // Firefox, once the file is gone.
  'not found': () => {
    throw new DOMException('Failed', 'UnknownError');
  },
};

for (const [name, damage] of Object.entries(damages)) {
  test(`a file whose data was lost (${name}) is missing, not empty, and attaching it again repairs it`, async () => {
    const pointer = await keep(attach('a'));
    let isDamaged = true;
    changeReads('fileData', (row: FileData) => (isDamaged ? { ...row, blob: damage() } : row));
    assert.ok(isPointer(await quietly(() => withFile(pointer))));

    // No room to repair it: the damaged one is not removed, as it may be readable again.
    failWrites('fileData', full);
    const { stored } = await quietly(() => storeFiles({ chat: [message('m', attach('a'))] }));
    assert.deepEqual(stored, {});
    assert.deepEqual(await getChatFileIds(), [pointer.fileId]);

    failWrites('fileData', () => void (isDamaged = false));
    assert.equal((await quietly(() => keep(attach('a')))).fileId, pointer.fileId);
    assert.deepEqual(await withFile(pointer), attach('a'));
  });
}

test('chats load when the browser never gives the lock, and that tab removes no files', async () => {
  const { fileId } = await keep(attach('a'));
  const { request } = navigator.locks;
  navigator.locks.request = ((name: string, options: LockOptions, run: () => unknown) =>
    name.startsWith('polychat-tab:')
      ? new Promise((_, reject) =>
          options.signal?.addEventListener('abort', () => reject(options.signal?.reason))
        )
      : request.call(navigator.locks, name, options, run as never)) as typeof request;
  try {
    const accountId = `files-${account}`;
    setActiveWorkspaceAccount(null);
    setActiveWorkspaceAccount(accountId);
    await quietly(async () => {
      await getMessages();
      await removeUnusedFiles(() => []);
    });
    assert.ok(await readChatFile(fileId!));
  } finally {
    navigator.locks.request = request;
  }
});

test('each account has its own files, and deleting everything removes only its own', async () => {
  const [mine, theirs] = [`files-${account}`, `files-${account}-2`];
  for (const remove of [deleteAllChats, clearLocalData]) {
    setActiveWorkspaceAccount(theirs);
    const { fileId } = await keep(attach('a'));
    setActiveWorkspaceAccount(mine);
    assert.equal(await getChatFile(fileId!), null);
    await keep(attach('a'));
    await remove();
    assert.deepEqual(await getChatFileIds(), []);
    setActiveWorkspaceAccount(theirs);
    assert.deepEqual(await getChatFileIds(), [fileId]);
  }
});

test("clearing Compare's history or its votes leaves the other, and other accounts", async () => {
  const vote = { id: 'v', timestamp: 1, prompt: 'P', results: [], winner: 'tie' as const };
  const counts = async () => [(await getCompareRuns()).length, (await getCompareVotes()).length];
  const accounts = [`cleared-${account}`, `cleared-${account}-2`];
  for (const own of accounts) {
    setActiveWorkspaceAccount(own);
    await saveCompareRuns([runWith('r', await keepAsPointer(attach('a')))]);
    await saveCompareVote(vote);
  }
  await clearCompareRuns();
  assert.deepEqual(await counts(), [0, 1]);
  await clearCompareVotes();
  assert.deepEqual(await counts(), [0, 0]);
  setActiveWorkspaceAccount(accounts[0]);
  assert.deepEqual(await counts(), [1, 1]);
});

test('a tab holds the files of the open account only', async () => {
  const held = async () => {
    await getMessages();
    await new Promise(setImmediate);
    const { held: locks = [] } = await navigator.locks.query();
    return locks.map(({ name }) => name).filter((name) => name?.startsWith('polychat-tab:'));
  };
  assert.deepEqual(await held(), [`polychat-tab:files-${account}`]);
  setActiveWorkspaceAccount('another');
  assert.deepEqual(await held(), ['polychat-tab:another']);
  setActiveWorkspaceAccount(null);
  assert.deepEqual(await held(), []);
});

const gone: ImageAttachment = { ...attach('gone'), dataUrl: '', fileId: 'f'.repeat(64) };

test('a missing file is named to the model, and Python is not told it can open it', async () => {
  const [asked] = await withFiles([message('What is in it?', gone, attach('there'))]);
  const { content, imageAttachments } = nameMissingFiles(asked);
  assert.equal(
    content,
    "[Attached file: gone.csv. It is no longer in the user's browser, so it can't be read.]\n\nWhat is in it?"
  );
  assert.deepEqual(imageAttachments, [attach('there')]);

  const same = { ...attach('newer'), name: gone.name };
  const { files, names } = collectPythonFiles([message('a', gone), message('b', same)]);
  // The one that is there keeps the name earlier code knows it by.
  assert.deepEqual(
    files.map(({ name }) => name),
    ['gone-2.csv']
  );
  assert.deepEqual([...names], [['newer', 'gone-2.csv']]);

  // Two that are gone were still two names, or the third would take the second's.
  const other = { ...gone, id: 'other', fileId: 'e'.repeat(64) };
  const three = collectPythonFiles([message('a', gone, other, { ...gone, id: 'x' }, same)]);
  assert.deepEqual(three.missing, ['gone.csv', 'gone-2.csv']);
  assert.deepEqual([...three.names], [['newer', 'gone-3.csv']]);
});

test('Python gets the same names and bytes from pointers as from the files', async () => {
  const [one, two] = [attach('one', 'a,b\n1,2'), { ...attach('two', 'c\n3'), name: 'one.csv' }];
  const messages = [message('a', one), message('b', two), message('c', { ...one, id: 'three' })];
  const pointers = await Promise.all(
    messages.map(async (item) => message(item.id, await keep(item.imageAttachments![0])))
  );
  const expected = collectPythonFiles(messages);
  const given = collectPythonFiles(await withFiles(pointers));
  assert.deepEqual(given, expected);
  assert.equal(new TextDecoder().decode(decodeDataUrl(given.files[1].dataUrl)), 'c\n3');
});

test('the check of a missing file says so', async () => {
  requestDataCheck({ attachment: gone }, true);
  const until = Date.now() + 2000;
  while (getDataChecks(gone).get(undefined)?.status !== 'done' && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(getDataChecks(gone).get(undefined), {
    status: 'done',
    result: { failure: 'missing' },
  });
});

test('files still being read are left out of the next account', () => {
  const store = createStore();
  store.set(readingFilesAtom, [attach('a', 'content')]);
  store.set(clearThreadMessagesAtom);
  assert.deepEqual(store.get(readingFilesAtom), []);
});

test('sharing sends the files themselves and names a missing one', async (t) => {
  const pointer = await keep(attach('a', 'content'));
  let shared: ShareData = {};
  Object.assign(navigator, {
    canShare: () => true,
    share: async (data: ShareData) => {
      shared = data;
    },
  });
  // As Safari does with a large data URL.
  t.mock.method(globalThis, 'fetch', () => Promise.reject(new TypeError('Load failed')));
  await shareWithFiles('Look', [pointer, gone, attach('b', 'new')], 'Look, a.csv, gone.csv');
  assert.equal(shared.text, 'Look\ngone.csv');
  assert.deepEqual(await Promise.all(shared.files!.map((file) => file.text())), ['content', 'new']);
  assert.equal(shared.files![0].name, 'a.csv');
});

test('an import cannot give a file a wrong id, or one that is not an id', async () => {
  const thread = getDefaultThread();
  const imageAttachments = [
    { ...attach('a'), fileId: 'e'.repeat(64) },
    { ...attach('b'), dataUrl: '', fileId: '../settings' },
    { ...attach('c'), dataUrl: '' },
  ];
  const metadata = { timestamp: 1, model: 'claude-x', profile: null };
  const result = parseThreadExport(
    JSON.stringify({ thread, messages: [{ ...message('m'), metadata, imageAttachments }] })
  );
  assert.ok(result.ok);
  assert.deepEqual(result.chat.messages[0].imageAttachments, [attach('a')]);
});

test('messages read from storage are used as they are when they hold their files', async () => {
  const store = openTab();
  const messages = [message('a', attach('a'))];
  await setMessages({ chat: messages });
  store.set(hydrateThreadMessagesAtom, (await getMessages())!);
  const loaded = store.get(threadMessagesAtom).chat;
  assert.equal((await withFiles(loaded))[0], loaded[0]);
});

/** Puts the file here and gives a pointer to it, without a message that names it. */
const keepAsPointer = async (file: ImageAttachment): Promise<ImageAttachment> => {
  const blob = new Blob([decodeDataUrl(file.dataUrl)], { type: file.mediaType });
  const fileId = await hashFile(blob);
  assert.equal(await saveChatFile(fileId, blob), 'saved');
  return { ...file, dataUrl: '', fileId };
};
const photo = attach('photo', 'picture', 'image/png');
const note = attach('note', 'Hello', 'text/plain');
const drawn = (image_url: object) =>
  ({ ...message('drawn'), role: 'assistant', type: 'image_url', image_url }) as IMessage;
const countReads = () => {
  const reads: string[] = [];
  changeReads('fileData', (row: FileData) => {
    reads.push(row.id);
    return row;
  });
  return reads;
};

/** The start of a PNG, which is all its size is read from. */
const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

test('pictures and text files leave their messages, pictures with the size they show at', async () => {
  fileStore.isWriting = true;
  const url = `data:image/png;base64,${png(40, 30).toString('base64')}`;
  const attached = { ...photo, size: 33, dataUrl: url };
  const messages: IMessage[] = [
    message('m', attached, note),
    drawn({ url, alt: 'A cat', size: '1024x1024' }),
    drawn({ url: '/demo/a.webp', alt: '', size: '1x1' }),
  ];
  messages.forEach((item, at) => Object.assign(item, { id: `${at}` }));
  const store = openTab();
  store.set(threadMessagesAtom, { chat: messages });
  await save();
  const [prompt, picture, example] = (await getMessages()).chat;
  const [{ fileId, ...file }, text] = prompt.imageAttachments!;
  assert.deepEqual(file, { ...attached, dataUrl: '', width: 40, height: 30 });
  assert.equal(text.dataUrl, '');
  assert.ok(!('width' in text));
  assert.deepEqual(picture.type === 'image_url' && picture.image_url, {
    alt: 'A cat',
    size: '1024x1024',
    url: '',
    fileId,
    mediaType: 'image/png',
    bytes: 33,
    width: 40,
    height: 30,
  });
  assert.deepEqual(example, messages[2]);
  // The picture is there twice, and is one file.
  assert.equal((await getChatFileIds()).length, 2);
  assert.deepEqual(await withFiles((await getMessages()).chat), messages);
  assert.equal(store.get(threadMessagesAtom).chat, messages);
});

test('pictures, text files and generated pictures come back from pointers as they were', async () => {
  const { fileId } = await keepAsPointer(photo);
  const picture = { alt: 'A cat', size: '1024x1024' };
  const pointers = [
    message('m', await keepAsPointer(photo), await keepAsPointer(note)),
    drawn({
      ...picture,
      url: '',
      fileId,
      mediaType: 'image/png',
      bytes: 7,
      width: 40,
      height: 30,
    }),
  ];
  Object.assign(pointers[0].imageAttachments![0], { width: 40, height: 30 });
  const whole = [message('m', photo, note), drawn({ ...picture, url: photo.dataUrl })];
  assert.deepEqual(await withFiles(pointers), whole);
  assert.equal((await withFiles(whole))[1], whole[1]);
  // As it is for an export: what is still a pointer then is missing.
  assert.deepEqual(getMissingFiles(await withFiles(pointers)), []);
  await deleteAllChats();
  // The picture is there twice, and is one file.
  assert.deepEqual(
    getMissingFiles(await withFiles(pointers)).map((file) => file.fileId),
    [fileId, pointers[0].imageAttachments![1].fileId]
  );
});

test('a request reads no picture that it does not send', async () => {
  const pictures = await Promise.all(
    Array.from({ length: 30 }, (_, at) => keepAsPointer(attach(`p${at}`, `${at}`, 'image/png')))
  );
  const csv = await keep(attach('a'));
  const document = await keepAsPointer(note);
  const messages = [
    ...pictures.map((picture) => message(picture.id, picture)),
    message('table', csv),
    message('document', document, pictures[0]),
  ];
  const reads = countReads();
  const history = await withFiles(messages, isPythonFile);
  assert.deepEqual(reads, [csv.fileId]);
  const context = buildContextMessages(history, 'And?', undefined, {
    hosted: false,
    pickFilesToSend: (files) => files,
  });
  const sent = (await withFiles(context.map(({ fileAttachments: _none, ...item }) => item))).map(
    nameMissingFiles
  );
  assert.deepEqual(reads.slice(1).sort(), [document.fileId, pictures[0].fileId].sort());
  const files = sent.flatMap(({ imageAttachments = [] }) => imageAttachments);
  assert.ok(files.length && files.every(({ dataUrl }) => dataUrl.startsWith('data:')));
});

test('a missing picture is named to a chat model, and stops one that would work from it', async () => {
  const lost = { ...photo, name: 'photo.png', dataUrl: '', fileId: 'f'.repeat(64) };
  const [asked] = (await withFiles([message('What is this?', lost)])).map(nameMissingFiles);
  assert.match(asked.content, /photo\.png\. It is no longer in the user's browser/);
  assert.deepEqual(asked.imageAttachments, []);

  const kept = await keepAsPointer(photo);
  assert.deepEqual(await readReferences([kept, note]), [photo, note]);
  await assert.rejects(readReferences([kept, lost]), {
    message:
      'photo.png is no longer in this browser, so nothing was sent. Attach it again in a new message.',
  });
});

test('a prompt sent again to a model that works from its files says first which are gone', async () => {
  const [kept, lost, damaged] = [
    await keepAsPointer(photo),
    { ...photo, name: 'wide.png', dataUrl: '', fileId: 'f'.repeat(64) },
    await keepAsPointer(attach('tall', 'tall', 'image/png')),
  ];
  assert.equal(await findMissingFiles([photo, kept]), undefined);
  assert.equal(
    await findMissingFiles([kept, lost, { ...lost, id: 'again' }]),
    'wide.png is no longer in this browser. Attach it again in a new message.'
  );
  // Still there, but not what was attached.
  changeReads('fileData', (row: FileData) =>
    row.id === damaged.fileId ? { ...row, blob: damages.unreadable() } : row
  );
  assert.equal(
    await quietly(() => findMissingFiles([damaged, lost])),
    `${damaged.name}, wide.png are no longer in this browser. Attach them again in a new message.`
  );
});

test('copying gives the same picture from both shapes, and says when it is gone', async () => {
  const kept = await keepAsPointer(photo);
  const shapes = [
    message('m', note, photo),
    message('m', await keepAsPointer(note), kept),
    drawn({ url: photo.dataUrl, alt: '', size: '1x1' }),
    drawn({ url: '', fileId: kept.fileId, mediaType: 'image/png', bytes: 7, alt: '', size: '1x1' }),
  ];
  for (const shape of shapes) {
    const blob = await readPicture(getMainPicture(shape)!);
    assert.equal(blob?.type, 'image/png');
    assert.equal(await blob?.text(), 'picture');
  }
  assert.equal(await readPicture({ ...kept, fileId: 'f'.repeat(64) }), null);
  assert.equal(getMainPicture(message('m', note)), undefined);
});

test('a picture kept apart counts as the same message as one that holds it', async () => {
  // Another tab's copy may be in either shape: neither is a change made there.
  const store = openTab();
  const kept = await keepAsPointer(photo);
  const inside = drawn({ url: photo.dataUrl, alt: 'A cat', size: '1x1' });
  const apart = drawn({
    url: '',
    fileId: kept.fileId,
    alt: 'A cat',
    size: '1x1',
    width: 40,
    height: 30,
  });
  await setMessages({ chat: [apart] });
  store.set(hydrateThreadMessagesAtom, { chat: [inside] });
  await store.set(reloadChatFromStorageAtom, 'chat');
  assert.deepEqual(store.get(threadMessagesAtom).chat, [apart]);
});

test("a project's files stay while a project or its Undo has them, and go after", async () => {
  await updateProjects(() => [
    { id: 'trip', name: 'Trip', instructions: '', createdAt: 1 },
    { id: 'work', name: 'Work', instructions: '', createdAt: 2 },
  ]);
  const store = createStore();
  const left = async () => {
    await store.set(sweepStorageAtom);
    return (await getChatFileIds()).length;
  };
  const files = () =>
    updateProjects().then(([project]) => getProjectFiles(project).map(({ name }) => name));
  const add = (id: string, ...added: ImageAttachment[]) =>
    store.set(addProjectFilesAtom, { id, files: added });

  assert.deepEqual(await add('trip', attach('a'), attach('b')), { duplicates: [], leftOut: [] });
  // The same bytes under another name are the same file.
  const again = await add('trip', { ...attach('c', 'a'), id: 'again' });
  assert.deepEqual(again.duplicates, ['c.csv']);
  await add('work', { ...attach('a'), id: 'other' });
  assert.deepEqual(await files(), ['a.csv', 'b.csv']);
  assert.ok((await updateProjects())[0].files?.every(({ dataUrl, fileId }) => !dataUrl && fileId));
  assert.equal(await left(), 2);

  const removed = await store.set(removeProjectFileAtom, { id: 'trip', fileId: 'b' });
  assert.equal(await left(), 2);
  await store.set(restoreProjectFileAtom, {
    id: 'trip',
    file: removed.file!,
    index: removed.index,
  });
  await store.set(forgetProjectFilesAtom, [removed]);
  assert.deepEqual(await files(), ['a.csv', 'b.csv']);
  assert.equal(await left(), 2);

  // A chat's message keeps what the deleted project had, and so does the other project.
  const [, b] = (await updateProjects())[0].files!;
  await setMessages({ chat: [message('m', b)] });
  const gone = await store.set(deleteProjectAtom, 'trip');
  assert.equal(await left(), 2);
  await store.set(forgetProjectFilesAtom, [gone]);
  assert.equal(await left(), 2);
  await setMessages({});
  assert.equal(await left(), 1);
  await store.set(forgetProjectFilesAtom, [await store.set(deleteProjectAtom, 'work')]);
  assert.equal(await left(), 0);
  await assert.rejects(add('work', attach('late')), ProjectGoneError);
  assert.equal(await left(), 0);
});
