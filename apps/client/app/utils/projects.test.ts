// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import { failWrites, resetStorage, setMessages, setThreads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';
import { chatRequestSchema, getAssistantConfig, profiles } from 'utils';

import {
  chatsBusyElsewhereAtom,
  getDefaultThread,
  incognitoThreadsAtom,
  noteStoredChat,
  threadAtom,
  threadMessagesAtom,
  threadSaveEffect,
  waitForPersistence,
  workspaceReadyAtom,
  type IMessage,
  type IThreads,
} from '@/store';
import { deleteStoredChatsAtom } from '@/store/delete-chats';
import {
  deleteProjectAtom,
  deleteProjectChatsAtom,
  loadProjectsAtom,
  moveToProjectAtom,
  projectsAtom,
  projectsSyncEffect,
  restoreProjectAtom,
  saveProjectAtom,
  setProjectSearchAtom,
  undoMoveAtom,
} from '@/store/projects';
import {
  clearLocalData,
  deleteAllChats,
  getChatFileIds,
  getMessages,
  getThreads,
  setActiveWorkspaceAccount,
  updateProjects,
  updateThreads,
} from '@/utils/storage';
import { storeFiles } from '@/utils/stored-files';
import { stubFileReader } from './stored-files.test-stub';
import {
  findProject,
  getProjectInstructions,
  getProjectProblems,
  MAX_PROJECT_INSTRUCTIONS,
  MAX_PROJECT_NAME,
  saveProjectDraft,
  sortProjectChats,
  type Project,
  addFilesToProject,
  getProjectFiles,
  isProjectSearchOn,
  setProjectFiles,
} from './projects';

// An open channel would keep node running after the last test.
const { BroadcastChannel: Channel } = globalThis;
globalThis.BroadcastChannel = class extends Channel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref: () => void }).unref();
  }
};

const trip: Project = { id: 'trip', name: 'Trip', instructions: 'Two weeks.', createdAt: 1 };
const work: Project = { id: 'work', name: 'Work', instructions: '', createdAt: 2 };

type Metadata = IThreads[number]['metadata'];
const chat = (id: string, metadata: Partial<Metadata> = {}) => {
  const thread = getDefaultThread();
  return {
    ...thread,
    id: id as typeof thread.id,
    metadata: { ...thread.metadata, name: id, ...metadata },
  };
};
const forkOf = (rootId: string, sourceId = rootId): Partial<Metadata> => ({
  fork: { rootId, parentId: sourceId, sourceId, messageId: 'm', depth: 1 },
});
const message = (id: string) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content: id,
    metadata: { timestamp: 1, model: 'm', profile: null },
  }) as unknown as IMessage;
const projectOf = async () =>
  Object.fromEntries(
    (await getThreads()).map(({ id, metadata }) => [id, metadata.projectId ?? null])
  );
/** Not for a fixed time, which a busy machine can use up before anything has happened. */
const waitUntil = async (isDone: () => boolean) => {
  for (let tries = 0; !isDone() && tries < 400; tries += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
};

const openTab = (thread?: IThreads[number]) => {
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  store.sub(threadSaveEffect, () => {});
  if (thread) {
    noteStoredChat(thread.id);
    store.set(threadMessagesAtom, { [thread.id]: [message(`${thread.id}-1`)] });
    store.set(threadAtom, thread);
  }
  return store;
};

beforeEach(async () => {
  await waitForPersistence();
  await resetStorage();
  setActiveWorkspaceAccount('account-1');
});

test('a chat is in its project unless it is incognito, an example, or the project is gone', () => {
  assert.equal(findProject([trip, work], { projectId: 'trip' }), trip);
  assert.equal(findProject([work], { projectId: 'trip' }), undefined);
  assert.equal(findProject([trip], { projectId: 'trip', incognito: true }), undefined);
  assert.equal(findProject([trip], { projectId: 'trip', isDemo: true }), undefined);
  assert.equal(findProject([trip], {}), undefined);
  assert.equal(getProjectInstructions(trip), 'Two weeks.');
  assert.equal(getProjectInstructions(work), undefined);
  assert.equal(getProjectInstructions(undefined), undefined);
});

test('pinned chats come first, and the rest keep their order', () => {
  const chats = [chat('a'), chat('b', { pinned: true }), chat('c'), chat('d', { pinned: true })];
  assert.deepEqual(
    sortProjectChats(chats).map(({ id }) => `${id}`),
    ['b', 'd', 'a', 'c']
  );
});

test('a draft needs a name, and both texts fit', () => {
  assert.deepEqual(getProjectProblems({ name: ' ', instructions: '' }), { name: 'Add a name.' });
  assert.deepEqual(getProjectProblems({ name: 'Trip', instructions: '' }), {});
  const long = getProjectProblems({
    name: 'x'.repeat(MAX_PROJECT_NAME + 1),
    instructions: 'x'.repeat(MAX_PROJECT_INSTRUCTIONS + 1),
  });
  assert.ok(long.name && long.instructions);
});

test('an edit keeps what another tab changed meanwhile, and saves trimmed text', () => {
  const base = { name: 'Trip', instructions: 'Two weeks.' };
  const here = [work, { ...trip, name: 'Japan' }];
  const draft = { name: 'Trip', instructions: ' Three weeks. \n', base };
  const { projects, saved } = saveProjectDraft(here, draft, { id: 'trip', now: 9 });
  assert.deepEqual(saved, { ...trip, name: 'Japan', instructions: 'Three weeks.' });
  assert.deepEqual(projects, [work, saved]);
  // Deleted there, it is kept as it is written here.
  const back = saveProjectDraft([work], draft, { id: 'trip', now: 9 });
  assert.deepEqual(back.projects[0], {
    ...trip,
    instructions: 'Three weeks.',
    createdAt: 9,
  });
});

test('projects are stored per account, and a failed save changes nothing', async () => {
  const store = createStore();
  const saved = await store.set(saveProjectAtom, { draft: { name: 'Trip', instructions: '' } });
  assert.deepEqual(await updateProjects(), [saved]);
  failWrites('projects', () => new Error('No'));
  await assert.rejects(store.set(saveProjectAtom, { draft: { name: 'B', instructions: '' } }));
  failWrites('projects', null);
  assert.deepEqual(store.get(projectsAtom), [saved]);
  setActiveWorkspaceAccount('account-2');
  await store.set(loadProjectsAtom);
  assert.deepEqual(store.get(projectsAtom), []);
});

test('a chat moves with its whole fork family, and out again', async () => {
  await setThreads([
    chat('f2', forkOf('root', 'f1')),
    chat('f1', forkOf('root')),
    chat('root'),
    chat('other'),
  ]);
  const store = openTab();
  store.set(incognitoThreadsAtom, [chat('hidden', { ...forkOf('root'), incognito: true })]);
  const before = await store.set(moveToProjectAtom, { threadId: 'f2', projectId: 'trip' });
  assert.equal(before?.size, 4);
  assert.deepEqual(await projectOf(), { f2: 'trip', f1: 'trip', root: 'trip', other: null });
  // Not in it while it is incognito, and with its family once it is saved.
  const [hidden] = store.get(incognitoThreadsAtom);
  assert.equal(findProject([trip], hidden.metadata), undefined);
  assert.equal(hidden.metadata.projectId, 'trip');
  await store.set(moveToProjectAtom, { threadId: 'root', projectId: undefined });
  assert.deepEqual(await projectOf(), { f2: null, f1: null, root: null, other: null });
});

test('nothing moves while another tab is sending in one of the family', async () => {
  await setThreads([chat('fork', forkOf('root')), chat('root')]);
  const store = openTab();
  store.set(chatsBusyElsewhereAtom, { fork: true });
  assert.equal(await store.set(moveToProjectAtom, { threadId: 'root', projectId: 'trip' }), null);
  assert.deepEqual(await projectOf(), { fork: null, root: null });
});

test('the open chat stays moved when it is changed and saved afterwards', async () => {
  const open = chat('open');
  await setThreads([open]);
  await setMessages({ open: [message('open-1')] });
  const store = openTab(open);
  // Changed while the move is being written, too.
  const moving = store.set(moveToProjectAtom, { threadId: 'open', projectId: 'trip' });
  store.set(threadAtom, (thread) => ({
    ...thread!,
    settings: { ...thread!.settings, showDetailedUsage: true },
  }));
  await moving;
  store.set(threadAtom, (thread) => ({
    ...thread!,
    metadata: { ...thread!.metadata, name: 'Renamed', nameSource: 'custom' },
  }));
  await waitForPersistence();
  const [stored] = await getThreads();
  assert.equal(stored.metadata.projectId, 'trip');
  assert.equal(stored.metadata.name, 'Renamed');
  assert.equal(stored.settings.showDetailedUsage, true);
});

test('another tab with the chat open follows a move, and its later saves keep it', async () => {
  const open = chat('open');
  await setThreads([open]);
  await updateProjects(() => [trip]);
  const store = openTab(open);
  store.sub(projectsSyncEffect, () => {});
  // As the other tab writes it.
  await updateThreads((chats) =>
    chats.map((item) => ({ ...item, metadata: { ...item.metadata, projectId: 'trip' } }))
  );
  store.set(threadAtom, (thread) => ({
    ...thread!,
    metadata: { ...thread!.metadata, name: 'Mine', nameSource: 'custom' },
  }));
  const channel = new BroadcastChannel('polychat-projects');
  channel.postMessage('account-1');
  await waitUntil(() => store.get(threadAtom)?.metadata.projectId === 'trip');
  assert.equal(store.get(threadAtom)?.metadata.projectId, 'trip');
  assert.deepEqual(store.get(projectsAtom), [trip]);
  await waitForPersistence();
  const [stored] = await getThreads();
  assert.deepEqual([stored.metadata.name, stored.metadata.projectId], ['Mine', 'trip']);
  channel.close();
});

test('deleting a project keeps its chats, and bringing it back has them in it', async () => {
  await updateProjects(() => [work, trip]);
  await setThreads([chat('a', { projectId: 'trip' })]);
  const store = createStore();
  await store.set(deleteProjectAtom, 'trip');
  const [kept] = await getThreads();
  assert.equal(findProject(store.get(projectsAtom), kept.metadata), undefined);
  await store.set(restoreProjectAtom, trip);
  await store.set(restoreProjectAtom, trip);
  assert.deepEqual(store.get(projectsAtom), [work, trip]);
  assert.equal(findProject(store.get(projectsAtom), kept.metadata)?.id, 'trip');
});

test('undoing a move puts each chat back where it was, unless it moved again since', async () => {
  await setThreads([
    chat('f2', { ...forkOf('root'), projectId: 'work' }),
    chat('f1', forkOf('root')),
    chat('root', { projectId: 'old' }),
    chat('other', { projectId: 'trip' }),
  ]);
  const store = openTab();
  const before = await store.set(moveToProjectAtom, { threadId: 'root', projectId: 'trip' });
  assert.ok(before);
  await updateThreads((chats) =>
    chats.map((item) =>
      `${item.id}` === 'f1' ? { ...item, metadata: { ...item.metadata, projectId: 'new' } } : item
    )
  );
  store.set(chatsBusyElsewhereAtom, { f2: true });
  assert.equal(await store.set(undoMoveAtom, { before, movedTo: 'trip' }), null);
  store.set(chatsBusyElsewhereAtom, {});
  assert.equal((await store.set(undoMoveAtom, { before, movedTo: 'trip' }))?.size, 2);
  assert.deepEqual(await projectOf(), { f2: 'work', f1: 'new', root: 'old', other: 'trip' });
  assert.equal((await store.set(undoMoveAtom, { before, movedTo: 'trip' }))?.size, 0);
});

test('undoing a removal puts the open chat back in its project', async () => {
  const open = chat('open', { projectId: 'trip' });
  await setThreads([open]);
  const store = openTab(open);
  const before = await store.set(moveToProjectAtom, { threadId: 'open', projectId: undefined });
  assert.equal(store.get(threadAtom)?.metadata.projectId, undefined);
  await store.set(undoMoveAtom, { before: before!, movedTo: undefined });
  await waitForPersistence();
  assert.equal(store.get(threadAtom)?.metadata.projectId, 'trip');
  assert.deepEqual(await projectOf(), { open: 'trip' });
});

test('only the chats confirmed go with a project, with the files no other chat has', async () => {
  const inTrip = { projectId: 'trip' };
  await setThreads([chat('a', inTrip), chat('new', inTrip), chat('left'), chat('b')]);
  const attach = (name: string) => ({
    id: name,
    name,
    mediaType: 'text/csv',
    size: name.length,
    dataUrl: `data:text/csv;base64,${btoa(name)}`,
  });
  stubFileReader();
  const { stored } = await storeFiles({
    a: [{ ...message('a1'), imageAttachments: [attach('own.csv'), attach('shared.csv')] }],
    b: [{ ...message('b1'), imageAttachments: [attach('shared.csv')] }],
  } as Record<string, IMessage[]>);
  await setMessages({ ...stored, new: [message('new1')], left: [message('left1')] });
  const [own, shared] = stored.a[0].imageAttachments!.map(({ fileId }) => fileId!);
  const store = openTab();
  const deleted = await store.set(deleteProjectChatsAtom, {
    project: trip,
    ids: ['a', 'left', 'gone'] as unknown as IThreads[number]['id'][],
  });
  assert.deepEqual([...deleted], ['a']);
  assert.deepEqual(Object.keys(await getMessages()).sort(), ['b', 'left', 'new']);
  assert.deepEqual((await getThreads()).map(({ id }) => `${id}`).sort(), ['b', 'left', 'new']);
  const kept: string[] = await getChatFileIds();
  assert.ok(!kept.includes(own));
  assert.ok(kept.includes(shared));
});

test('a deleted chat is no longer the open one, unless its page still shows it', async () => {
  for (const pageId of [undefined, 'open'] as const) {
    const open = chat('open', { projectId: 'trip' });
    await setThreads([open]);
    await setMessages({ open: [message('open-1')] });
    const store = openTab(open);
    await store.set(deleteStoredChatsAtom, () => [open.id], pageId as typeof open.id | undefined);
    assert.equal(store.get(threadAtom)?.id, pageId);
    assert.deepEqual(await getThreads(), []);
  }
});

test('deleting all chats keeps projects, and deleting everything does not', async () => {
  await updateProjects(() => [trip]);
  await setThreads([chat('a', { projectId: 'trip' })]);
  await deleteAllChats();
  assert.deepEqual(await updateProjects(), [trip]);
  Object.assign(globalThis, {
    window: { localStorage: { removeItem: () => {} } },
    localStorage: { removeItem: () => {} },
  });
  await clearLocalData();
  assert.deepEqual(await updateProjects(), []);
});

test("a project's instructions follow the assistant's, and nothing changes without them", () => {
  const today = '2026-12-27';
  for (const { code } of profiles) {
    const plain = getAssistantConfig(code, 'en-US', 'Be brief.', {}, today);
    for (const none of [undefined, '', ' \n']) {
      assert.deepEqual(getAssistantConfig(code, 'en-US', 'Be brief.', {}, today, none), plain);
    }
    const { prompt, ...rest } = getAssistantConfig(
      code,
      'en-US',
      'Be brief.',
      {},
      today,
      'Two weeks.'
    );
    if (code === 'grammar-corrector') {
      assert.equal(prompt, plain.prompt);
      continue;
    }
    assert.ok(prompt.startsWith(plain.prompt), code);
    assert.ok(prompt.endsWith('\nTwo weeks.'), code);
    // Over the assistant, and not over what keeps every answer safe and true.
    const added = prompt.slice(plain.prompt.length);
    assert.match(added, /do not conflict with safety, accuracy, or the user's current request/);
    assert.match(added, /disagree with the assistant role or the custom instructions/);
    assert.doesNotMatch(added, /anything above/);
    assert.deepEqual({ prompt: plain.prompt, ...rest }, plain);
  }
});

test('the server takes instructions up to the limit, and none', () => {
  const request = { model: 'openrouter/free', prompt: 'Hi' };
  const parse = (projectInstructions?: unknown) =>
    chatRequestSchema.safeParse({ ...request, projectInstructions });
  assert.ok(chatRequestSchema.safeParse(request).success);
  assert.ok(parse('x'.repeat(MAX_PROJECT_INSTRUCTIONS)).success);
  assert.ok(!parse('x'.repeat(MAX_PROJECT_INSTRUCTIONS + 1)).success);
  assert.ok(!parse(7).success);
});

test('a project holds 200 MB, takes each file once, and an edit keeps its files', () => {
  const file = (id: string, mb: number) => ({
    id,
    name: `${id}.csv`,
    mediaType: 'text/csv' as const,
    size: mb * 1024 * 1024,
    dataUrl: '',
    fileId: id.repeat(64).slice(0, 64),
  });
  const { project, duplicates, leftOut } = addFilesToProject(trip, [
    file('a', 150),
    file('b', 60),
    file('a', 150),
    file('c', 50),
  ]);
  assert.deepEqual(
    getProjectFiles(project).map(({ id }) => id),
    ['a', 'c']
  );
  assert.deepEqual([duplicates, leftOut], [['a.csv'], ['b.csv']]);
  const draft = { name: 'Trip 2', instructions: '', base: trip };
  const { saved } = saveProjectDraft([project], draft, { id: 'trip', now: 9 });
  assert.deepEqual(getProjectFiles(saved), getProjectFiles(project));
  assert.ok(!('files' in setProjectFiles(project, [])));
});

test('models may search a project until that is turned off, and its row says only that', async () => {
  await updateProjects(() => [trip]);
  const store = createStore();
  assert.equal(isProjectSearchOn(trip), true);
  await store.set(setProjectSearchAtom, { id: 'trip', isOn: false });
  assert.deepEqual(await updateProjects(), [{ ...trip, isSearchOff: true }]);
  assert.equal(isProjectSearchOn(store.get(projectsAtom)[0]), false);
  await store.set(setProjectSearchAtom, { id: 'trip', isOn: true });
  assert.deepEqual(await updateProjects(), [trip]);
  await assert.rejects(store.set(setProjectSearchAtom, { id: 'gone', isOn: false }));
});
