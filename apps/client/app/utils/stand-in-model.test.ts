// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import { resetStorage, setThreads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';

import {
  defaultConfig,
  cancelQueuedChatJobAtom,
  enqueueChatJobAtom,
  getDefaultThread,
  getSettingsForModel,
  incognitoThreadsAtom,
  noteStoredChat,
  previousRepliesAtom,
  queuedChatJobsAtom,
  selectThreadModelAtom,
  showPreviousReplyAtom,
  threadAtom,
  threadMessagesAtom,
  threadSaveEffect,
  updateThreadSettingsAtom,
  waitForPersistence,
  withOwnModel,
  withStandIn,
  workspaceReadyAtom,
  type ChatJob,
  type IMessage,
  type IThreads,
} from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { toReplySettings } from '@/utils/previous-reply';
import { getThreads, setActiveWorkspaceAccount } from '@/utils/storage';

const option = (name: string, provider: ModelOption['provider']): ModelOption => ({
  name,
  text: name,
  type: 'text',
  disabled: false,
  provider,
});
const own = option('own-model', 'anthropic');
const other = option('other-model', 'mistral');

const openChat = async (metadata: Partial<IThreads[number]['metadata']> = {}) => {
  const base = getDefaultThread();
  const chat = {
    ...base,
    settings: getSettingsForModel(base.settings, own.name, own),
    metadata: { ...base.metadata, ...metadata },
  };
  const store = createStore();
  if (!metadata.incognito) {
    await setThreads([chat]);
    noteStoredChat(chat.id);
  }
  store.set(workspaceReadyAtom, true);
  store.sub(threadSaveEffect, () => {});
  const message = { id: 'm1', role: 'user', type: 'text', content: 'Hi', metadata: {} };
  store.set(threadMessagesAtom, { [chat.id]: [message as unknown as IMessage] });
  store.set(threadAtom, withStandIn(chat, other));
  const send = () => {
    const thread = store.get(threadAtom)!;
    return store.set(enqueueChatJobAtom, {
      id: 'q1',
      accountId: 'account-1',
      threadId: thread.id,
      prompt: 'Next',
      imageAttachments: [],
      userMessageId: 'q1',
      assistantMessageId: 'q1-reply',
      thread,
      messages: [],
      config: defaultConfig,
      createdAt: 1,
    } as unknown as ChatJob);
  };
  return { store, chat, send, shown: () => store.get(threadAtom)!.settings };
};
const saved = async () => {
  await waitForPersistence();
  return (await getThreads())[0];
};

beforeEach(async () => {
  await waitForPersistence();
  await resetStorage();
  setActiveWorkspaceAccount('account-1');
});

test('a chat opened with a stand-in keeps its own model in storage, also when it is renamed', async () => {
  const { store, chat, shown } = await openChat();
  assert.equal(shown().model, other.name);
  assert.deepEqual((await saved()).settings, chat.settings);

  store.set(threadAtom, (open) => open && { ...open, metadata: { ...open.metadata, name: 'New' } });
  const { metadata, settings } = await saved();
  assert.equal(metadata.name, 'New');
  assert.deepEqual(settings, chat.settings);
  assert.equal(shown().model, other.name);
});

test('sending something moves the chat to the stand-in', async () => {
  const { send, shown } = await openChat();
  assert.equal(send(), true);
  assert.deepEqual((await saved()).settings, shown());
  assert.equal(shown().model, other.name);
});

test("settings changed beside a stand-in are saved, but not the model's own", async () => {
  const { store, chat, send, shown } = await openChat();
  store.set(updateThreadSettingsAtom, { assistant: { id: 'a', name: 'Chef' } });
  store.set(updateThreadSettingsAtom, {
    modelConfig: { ...shown().modelConfig, webSearch: true },
  });
  const before = (await saved()).settings;
  assert.deepEqual(before, { ...chat.settings, assistant: { id: 'a', name: 'Chef' } });

  send();
  const after = (await saved()).settings;
  assert.equal(after.model, other.name);
  assert.equal(after.modelConfig.webSearch, true);
  assert.equal(after.assistant?.name, 'Chef');
});

test('a model picked by hand is saved at once, the stand-in too', async () => {
  const { store } = await openChat();
  store.set(selectThreadModelAtom, { name: other.name, option: other });
  assert.equal((await saved()).settings.model, other.name);
});

test('one stand-in after another still leads back to the own model', async () => {
  const { store, chat, shown } = await openChat();
  store.set(threadAtom, (open) => open && withStandIn(open, option('third', 'openai')));
  assert.equal(shown().model, 'third');
  assert.equal(withOwnModel(store.get(threadAtom)!).settings, chat.settings);
  store.set(threadAtom, (open) => open && withOwnModel(open));
  assert.equal(shown(), chat.settings);
  assert.deepEqual((await saved()).settings, chat.settings);
});

test('an incognito chat keeps its own model too, until something is sent', async () => {
  const { store, send } = await openChat({ incognito: true });
  const listed = () => store.get(incognitoThreadsAtom)[0].settings.model;
  assert.equal(listed(), own.name);
  send();
  assert.equal(listed(), other.name);
  assert.equal(await saved(), undefined);
});

test('choices about the chat made beside a stand-in stay with its own model', async () => {
  const { store, chat, shown } = await openChat();
  const change = (update: object) =>
    store.set(updateThreadSettingsAtom, { modelConfig: { ...shown().modelConfig, ...update } });
  const own = async () => (await saved()).settings.modelConfig;
  change({ webSearch: false, pythonTool: false, maxTokens: 500 });
  assert.deepEqual(await own(), {
    ...chat.settings.modelConfig,
    webSearch: false,
    pythonTool: false,
    maxTokens: 500,
  });
  // On again is the default again: it must not turn on a search that costs money.
  change({ webSearch: true, pythonTool: undefined });
  assert.deepEqual(await own(), { ...chat.settings.modelConfig, maxTokens: 500 });
  assert.equal((await saved()).settings.model, chat.settings.model);
});

test('cancelling a waiting regeneration gives the chat its own model back', async () => {
  const { store, chat, send, shown } = await openChat();
  const replaces = {
    messages: store.get(threadMessagesAtom)[chat.id],
    settings: toReplySettings(withOwnModel(store.get(threadAtom)!).settings),
  };
  send();
  assert.equal((await saved()).settings.model, other.name);
  store.set(queuedChatJobsAtom, (jobs) => jobs.map((job) => ({ ...job, replaces })));
  store.set(cancelQueuedChatJobAtom, store.get(queuedChatJobsAtom)[0].id);
  assert.equal(shown().model, own.name);
  assert.equal((await saved()).settings.model, own.name);
});

test('the other version of a reply comes with its own model, and back, beside a stand-in', async () => {
  const { store, chat, shown } = await openChat();
  const third = toReplySettings(
    getSettingsForModel(chat.settings, 'third', option('third', 'openai'))
  );
  const reply = (id: string) =>
    ({ id, role: 'assistant', type: 'text', content: id, metadata: {} }) as unknown as IMessage;
  const [question] = store.get(threadMessagesAtom)[chat.id];
  store.set(threadMessagesAtom, { [chat.id]: [question, reply('old')] });
  store.set(previousRepliesAtom, {
    [chat.id]: {
      messages: [question, reply('new')],
      settings: third,
      shownFrom: question.id,
      shownSettings: toReplySettings(chat.settings),
      isNewer: true,
    },
  });
  assert.equal(store.set(showPreviousReplyAtom), true);
  assert.equal(shown().model, 'third');
  assert.equal((await saved()).settings.model, 'third');
  assert.equal(store.set(showPreviousReplyAtom), true);
  assert.equal(shown().model, own.name);
});
