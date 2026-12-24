// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';

import {
  assistantsAtom,
  configAtom,
  defaultConfig,
  deleteAssistantAtom,
  enqueueChatJobAtom,
  getDefaultThread,
  getSettingsForModel,
  loadAssistantsAtom,
  moveWaitingPromptsAtom,
  queuedChatJobsAtom,
  restoreAssistantAtom,
  saveAssistantAtom,
  type ChatJob,
} from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { readAssistantDrafts, saveAssistantDrafts } from '@/utils/assistant-drafts-session';
import {
  AssistantProblemError,
  findAssistant,
  getActiveProfile,
  getAssistantProblems,
  getDeletedAssistantName,
  getPreferredModelBlocker,
  getRowAssistants,
  LEGACY_ASSISTANT_ID,
  MAX_ASSISTANTS,
  toAssistantSettings,
  type Assistant,
} from '@/utils/assistants';
import { getConfig, setActiveWorkspaceAccount, setConfig, updateAssistants } from '@/utils/lforage';
import { stubStores } from '@/utils/localforage.test-stub';
import { parseThreadExport } from '@/utils/thread-import';

const writer: Assistant = {
  id: 'w',
  name: 'Email writer',
  instructions: 'Be brief.',
  createdAt: 1,
};
const legacyChat = { ...getDefaultThread().settings, profile: 'custom' as const };

beforeEach(() => {
  for (const store of stubStores.values()) store.clear();
  setActiveWorkspaceAccount('account-1');
});

test('a chat finds its assistant, and answers as Normal once it is deleted', () => {
  const settings = { ...getDefaultThread().settings, ...toAssistantSettings(writer) };
  assert.equal(findAssistant([writer], settings), writer);
  assert.equal(getActiveProfile([writer], settings), 'custom');
  assert.equal(getActiveProfile([], settings), 'normal');
  assert.equal(getDeletedAssistantName([], settings), 'Email writer');
  // A built-in profile ignores a reference left from before.
  assert.equal(findAssistant([writer], { ...settings, profile: 'chef' }), undefined);
  assert.equal(getActiveProfile([], { ...settings, profile: 'chef' }), 'chef');
});

test('the old custom instructions become an assistant that old Custom chats use', async () => {
  await setConfig({ ...defaultConfig, customInstructions: '  Use metric units.  ' });
  const assistants = await updateAssistants();
  assert.deepEqual(
    assistants.map(({ id, name, instructions }) => ({ id, name, instructions })),
    [{ id: LEGACY_ASSISTANT_ID, name: 'Custom', instructions: 'Use metric units.' }]
  );
  assert.equal(findAssistant(assistants, legacyChat)?.name, 'Custom');
  // Made once: later changes to the old text don't bring it back.
  await updateAssistants(() => []);
  assert.deepEqual(await updateAssistants(), []);
  assert.equal((await getConfig())?.customInstructions, '  Use metric units.  ');
});

test('with no old instructions, Custom chats answer as Normal without a notice', async () => {
  const assistants = await updateAssistants();
  assert.deepEqual(assistants, []);
  assert.equal(getActiveProfile(assistants, legacyChat), 'normal');
  assert.equal(getDeletedAssistantName(assistants, legacyChat), undefined);
});

test('with storage full the workspace still loads, old instructions included', async () => {
  await setConfig({ ...defaultConfig, customInstructions: 'Use metric units.' });
  for (const stub of stubStores.values()) {
    stub.set = () => {
      throw new DOMException('Full', 'QuotaExceededError');
    };
  }
  try {
    const store = createStore();
    await store.set(loadAssistantsAtom);
    assert.equal(store.get(assistantsAtom)[0].instructions, 'Use metric units.');
    await assert.rejects(async () => store.set(saveAssistantAtom, { draft: writer }));
  } finally {
    for (const stub of stubStores.values()) stub.set = Map.prototype.set;
  }
});

test('reading writes nothing for someone without assistants', async () => {
  await updateAssistants();
  assert.ok([...stubStores.values()].every(({ size }) => size === 0));
});

test('without a workspace a save is refused, not dropped', async () => {
  setActiveWorkspaceAccount(null);
  await assert.rejects(async () => createStore().set(saveAssistantAtom, { draft: writer }));
  assert.deepEqual(await updateAssistants(), []);
});

test('unsaved text is kept per account', () => {
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    },
  });
  try {
    saveAssistantDrafts('account-1', { '': writer });
    saveAssistantDrafts('account-2', {});
    assert.deepEqual(readAssistantDrafts('account-2'), {});
    assert.equal(readAssistantDrafts('account-1')[''].name, 'Email writer');
    saveAssistantDrafts('account-1', {});
    assert.equal(entries.size, 0);
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('an edit keeps what another tab changed in the fields it left alone', async () => {
  const store = createStore();
  const model = { name: 'm', provider: 'google', text: 'Gemini' } as const;
  await updateAssistants(() => [writer]);
  await updateAssistants(() => [{ ...writer, instructions: 'Be kind.', model }]);
  await store.set(saveAssistantAtom, {
    id: 'w',
    draft: { ...writer, name: 'Writer', base: writer },
  });
  assert.deepEqual(await updateAssistants(), [
    { ...writer, name: 'Writer', instructions: 'Be kind.', model },
  ]);
  // Clearing the model is a change of its own.
  const [now] = await updateAssistants();
  await store.set(saveAssistantAtom, { id: 'w', draft: { ...now, model: undefined, base: now } });
  assert.equal((await updateAssistants())[0].model, undefined);
});

test('undoing a delete never makes a second name or goes over the limit', async () => {
  const store = createStore();
  const long = { ...writer, name: 'x'.repeat(30) };
  await updateAssistants(() => [{ ...long, id: 'other' }]);
  const restored = await store.set(restoreAssistantAtom, long);
  assert.equal(restored.name, `${'x'.repeat(26)} (2)`);
  assert.equal(restored.id, 'w');
  // Back already, such as through a saved edit: that version stays.
  await store.set(restoreAssistantAtom, { ...long, name: 'Old' });
  assert.equal((await updateAssistants()).length, 2);

  const full = Array.from({ length: MAX_ASSISTANTS }, (_, i) => ({
    ...writer,
    id: `${i}`,
    name: `${i}`,
  }));
  await updateAssistants(() => full);
  await assert.rejects(async () => store.set(restoreAssistantAtom, writer), AssistantProblemError);
  assert.equal((await updateAssistants()).length, MAX_ASSISTANTS);
});

test('each account has its own assistants', async () => {
  const store = createStore();
  await store.set(saveAssistantAtom, { draft: writer });
  setActiveWorkspaceAccount('account-2');
  await store.set(loadAssistantsAtom);
  assert.deepEqual(store.get(assistantsAtom), []);
});

test('saving, editing, deleting and restoring keep the id chats refer to', async () => {
  const store = createStore();
  const saved = await store.set(saveAssistantAtom, {
    draft: { name: ' Email writer ', instructions: ' Be brief. ' },
  });
  assert.equal(saved.name, 'Email writer');
  assert.equal(saved.instructions, 'Be brief.');
  const edited = await store.set(saveAssistantAtom, {
    id: saved.id,
    draft: { name: 'EMAIL WRITER', instructions: 'Be kind.' },
  });
  assert.equal(edited.id, saved.id);
  assert.equal(edited.createdAt, saved.createdAt);
  assert.equal(store.get(assistantsAtom).length, 1);

  await store.set(deleteAssistantAtom, saved.id);
  assert.deepEqual(store.get(assistantsAtom), []);
  await store.set(restoreAssistantAtom, edited);
  assert.deepEqual(await updateAssistants(), [edited]);
});

test('an edit is saved even if another tab deleted the assistant meanwhile', async () => {
  const store = createStore();
  const saved = await store.set(saveAssistantAtom, { draft: writer });
  await updateAssistants(() => []);
  await store.set(saveAssistantAtom, { id: saved.id, draft: { ...writer, name: 'Writer' } });
  assert.deepEqual(
    (await updateAssistants()).map(({ id, name }) => [id, name]),
    [[saved.id, 'Writer']]
  );
});

test('a save checks the stored list, not the one in memory', async () => {
  const store = createStore();
  await updateAssistants(() => [writer]);
  await assert.rejects(
    async () => store.set(saveAssistantAtom, { draft: { ...writer, name: 'email WRITER' } }),
    AssistantProblemError
  );
  assert.deepEqual(await updateAssistants(), [writer]);
});

test('deleting the migrated assistant deletes the text it was made from', async () => {
  const store = createStore();
  store.set(configAtom, { ...defaultConfig, customInstructions: 'Old text' });
  await setConfig(store.get(configAtom));
  await store.set(loadAssistantsAtom);
  await store.set(deleteAssistantAtom, LEGACY_ASSISTANT_ID);
  assert.equal(store.get(configAtom).customInstructions, '');
});

test('a draft says what is missing, too long, taken or too many', () => {
  assert.deepEqual(getAssistantProblems({ name: ' ', instructions: ' ' }, []), {
    name: 'Add a name.',
    instructions: 'Add instructions.',
  });
  assert.deepEqual(getAssistantProblems({ name: 'A', instructions: 'x'.repeat(4000) }, []), {});
  assert.equal(
    getAssistantProblems({ name: 'A', instructions: 'x'.repeat(4300) }, []).instructions,
    'Too long. Shorten it to save.'
  );
  assert.ok(getAssistantProblems({ name: 'x'.repeat(31), instructions: 'x' }, []).name);
  assert.ok(getAssistantProblems({ name: 'EMAIL writer', instructions: 'x' }, [writer]).name);
  assert.deepEqual(getAssistantProblems(writer, [writer], writer.id), {});
  const full = Array.from({ length: MAX_ASSISTANTS }, (_, i) => ({
    ...writer,
    id: `${i}`,
    name: `${i}`,
  }));
  assert.ok(getAssistantProblems(writer, full).form);
  assert.equal(getAssistantProblems({ ...writer, name: '3' }, full, '3').form, undefined);
});

test('a preferred model is used, or says why not', () => {
  const model = { name: 'm', provider: 'google', text: 'Gemini' } as const;
  const base = {
    isListLoaded: true,
    isHosted: false,
    isSignedIn: true,
    keyStatus: 'ready',
  } as const;
  assert.equal(getPreferredModelBlocker(model, base), null);
  assert.equal(
    getPreferredModelBlocker(model, { ...base, isHosted: true, keyStatus: 'missing' }),
    null
  );
  assert.equal(
    getPreferredModelBlocker(model, { ...base, keyStatus: 'missing' })?.text,
    'Gemini needs your Google Gemini key.'
  );
  assert.match(
    getPreferredModelBlocker(model, {
      isListLoaded: true,
      isHosted: true,
      isSignedIn: false,
      keyStatus: 'missing',
    })!.text,
    /^Sign in or add your/
  );
  assert.match(getPreferredModelBlocker(model, { ...base, keyStatus: 'locked' })!.text, /locked/);
  assert.match(
    getPreferredModelBlocker(model, { ...base, listedType: 'image' })!.text,
    /isn't available/
  );
  // Ollama lists what is installed, once it has answered.
  const local = { ...model, provider: 'ollama' } as const;
  assert.match(getPreferredModelBlocker(local, base)!.text, /isn't on your Ollama server/);
  assert.equal(getPreferredModelBlocker(local, { ...base, isListLoaded: false }), null);
  assert.equal(getPreferredModelBlocker(local, { ...base, listedType: 'text' }), null);
});

test('the row shows the newest five, and the one in use when it is older', () => {
  const all = Array.from({ length: 8 }, (_, i) => ({ ...writer, id: `${i}` }));
  const ids = (keptId?: string) => getRowAssistants(all, keptId).map(({ id }) => id);
  assert.deepEqual(ids(), ['0', '1', '2', '3', '4']);
  assert.deepEqual(ids('2'), ['0', '1', '2', '3', '4']);
  assert.deepEqual(ids('6'), ['0', '1', '2', '3', '6']);
});

test('a waiting prompt moved to another model keeps the assistant it was sent to', () => {
  const store = createStore();
  const base = getDefaultThread();
  const thread = { ...base, settings: { ...base.settings, ...toAssistantSettings(writer) } };
  store.set(enqueueChatJobAtom, {
    id: 'job',
    accountId: 'account-1',
    threadId: thread.id,
    prompt: 'Hi',
    imageAttachments: [],
    userMessageId: 'job',
    assistantMessageId: 'reply',
    thread,
    messages: [],
    config: defaultConfig,
    assistant: writer,
    createdAt: 1,
  } as unknown as ChatJob);
  store.set(moveWaitingPromptsAtom, {
    threadId: thread.id,
    from: thread.settings.model,
    option: { name: 'new', type: 'text' } as ModelOption,
    // The chat has moved on to a built-in profile since.
    settings: { ...getSettingsForModel(base.settings, 'new'), profile: 'chef' },
    runsPython: false,
  });
  const [job] = store.get(queuedChatJobsAtom);
  assert.equal(job.thread.settings.model, 'new');
  assert.equal(job.thread.settings.profile, 'custom');
  assert.equal(job.assistant?.instructions, 'Be brief.');
});

test('an exported chat keeps its assistant by reference, and the name on its replies', () => {
  const thread = getDefaultThread(toAssistantSettings(writer));
  const metadata = { timestamp: 1, model: 'm', profile: 'custom', assistantName: 'Email writer' };
  const file = JSON.stringify({
    thread,
    messages: [{ id: 'a', role: 'assistant', type: 'text', content: 'Hi', metadata }],
  });
  assert.ok(!file.includes(writer.instructions));
  const result = parseThreadExport(file);
  assert.ok(result.ok);
  assert.deepEqual(result.chat.settings.assistant, { id: 'w', name: 'Email writer' });
  assert.equal(result.chat.messages[0].metadata.assistantName, 'Email writer');
});
