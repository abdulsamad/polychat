// Bundle with esbuild, then run node's test runner
// (see saved-videos.test.ts for the command).
import { setThreads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { createStore } from 'jotai';

import {
  defaultConfig,
  getDefaultThread,
  getSettingsForModel,
  moveWaitingPromptsAtom,
  queuedChatJobsAtom,
  threadAtom,
  type ChatJob,
  type IMessage,
  type IThreads,
} from '@/store';
import { forgetSessionProviderKey, setSessionProviderKey } from '@/utils/byok-vault';
import {
  getThreads,
  getUserSettings,
  setActiveWorkspaceAccount,
  setUserSettings,
} from '@/utils/storage';
import {
  describeWebHeldBack,
  getAllowedWebAccess,
  getProjectSearchUnavailable,
  getWebAccess,
  getWebSearchService,
  isLinkHeldBack,
  isWebHeldBack,
  isWebSearchOn,
  toWebSearchChange,
} from '@/utils/model-capabilities';
import { projectsAtom, projectWithFilesAtom } from '@/store/projects';
import { getProjectWithFiles } from '@/utils/projects';
import {
  readQueuedPrompts,
  restoreQueuedMessages,
  saveQueuedPrompts,
} from '@/utils/queued-prompts-session';
import { createFork } from '@/utils/thread-forks';
import { parseThreadExport } from '@/utils/thread-import';
import {
  canFindImages,
  canRunPython,
  getJobTools,
  getRequestKeys,
  getShownKeys,
} from '@/utils/request-keys';

beforeEach(() => setActiveWorkspaceAccount('account'));

const settingsOf = (modelProvider: string, model: string, modelConfig = {}) =>
  ({
    ...getDefaultThread().settings,
    model,
    modelProvider,
    modelType: 'text',
    modelConfig,
  }) as never;

test('search is on where the model has its own, and Firecrawl waits to be picked', () => {
  const on = (provider: Parameters<typeof getWebAccess>[0], model: string, config = {}) =>
    isWebSearchOn(config, getWebAccess(provider, model), 'normal', undefined);
  assert.equal(on('google', 'gemini-3.8-flash'), true);
  assert.equal(on('anthropic', 'claude-opus-5-5'), true);
  assert.equal(on('openai', 'gpt-5.2'), true);
  assert.equal(on('openrouter', 'some/model'), true);
  assert.equal(on('deepseek', 'deepseek-v4-pro'), true);
  assert.equal(on('mistral', 'mistral-large-latest'), false);
  assert.equal(on('ollama', 'qwen3'), false);
  assert.equal(on('ollama', 'qwen3', { searchWith: 'firecrawl' }), true);
  assert.equal(on('openai', 'gpt-5.2', { webSearch: false }), false);
  assert.equal(on('openai', 'gpt-5.2', { webSearch: false, searchWith: 'firecrawl' }), false);
});

test('the translator searches only when asked to', () => {
  const webAccess = getWebAccess('openai', 'gpt-5.2');
  assert.equal(isWebSearchOn({}, webAccess, 'grammar-corrector', undefined), false);
  assert.equal(
    isWebSearchOn({ searchWith: 'firecrawl' }, webAccess, 'grammar-corrector', undefined),
    false
  );
  assert.equal(isWebSearchOn({ webSearch: true }, webAccess, 'grammar-corrector', undefined), true);
});

test('only a chat that picked Firecrawl asks for its key', () => {
  setSessionProviderKey('account', 'openai', 'test-not-a-real-key');
  setSessionProviderKey('account', 'mistral', 'test-not-a-real-key');
  const keys = (...args: Parameters<typeof settingsOf>) =>
    getRequestKeys('account', settingsOf(...args), true, undefined);
  assert.deepEqual(keys('openai', 'gpt-5.2'), ['openai']);
  assert.deepEqual(keys('mistral', 'mistral-large-latest'), ['mistral']);
  assert.deepEqual(keys('openai', 'gpt-5.2', { searchWith: 'firecrawl' }), ['openai', 'firecrawl']);
});

test('Gemini 2 runs Python only once search is off', () => {
  setSessionProviderKey('account', 'google', 'test-not-a-real-key');
  const runs = (model: string, config = {}) =>
    canRunPython('account', settingsOf('google', model, config), true, undefined);
  assert.equal(runs('gemini-2.5-flash'), false);
  assert.equal(runs('gemini-2.5-flash', { webSearch: false }), true);
  assert.equal(runs('gemini-3.8-flash'), true);
});

test('turned off, or handed to Firecrawl, it stays so on the next model', () => {
  const next = (modelConfig: object) =>
    getSettingsForModel(settingsOf('openai', 'gpt-5.2', modelConfig), 'next').modelConfig;
  assert.deepEqual(next({ webSearch: false }), { webSearch: false });
  assert.deepEqual(next({ searchWith: 'firecrawl' }), { searchWith: 'firecrawl' });
  // On goes back to the default, so a model without a search of its own doesn't ask for a key.
  assert.deepEqual(next({ webSearch: true }), {});
});

test('thinking and the reply limit survive a model change, past an image model too', () => {
  // null is Max. Temperature and top P go back to the profile's.
  const kept = { reasoning: 'high', maxTokens: null };
  const chosen = settingsOf('openai', 'gpt-5.2', { ...kept, temperature: 1, topP: 0.5 });
  assert.deepEqual(getSettingsForModel(chosen, 'next').modelConfig, kept);
  const image = getSettingsForModel(chosen, 'dall-e-3', { provider: 'openai', type: 'image' });
  assert.deepEqual(getSettingsForModel(image, 'next').modelConfig, kept);
});

test('chats saved before search was on by default keep it as it was', async () => {
  const chat = (id: string, version: number, modelConfig: object) => {
    const thread = getDefaultThread({ modelConfig } as never);
    return { ...thread, id, metadata: { ...thread.metadata, version } };
  };
  await setThreads([
    chat('old', 4, {}),
    chat('old-on', 4, { webSearch: true }),
    chat('new', 5, {}),
  ] as unknown as IThreads);
  const read = async () => (await getThreads())!.map(({ settings }) => settings.modelConfig);
  assert.deepEqual(await read(), [{ webSearch: false }, { webSearch: true }, {}]);
  // Saved back and read again, nothing changes.
  await setThreads((await getThreads())!);
  assert.deepEqual(await read(), [{ webSearch: false }, { webSearch: true }, {}]);
});

test('defaults saved before get search on in new chats, unless they turned it off', async () => {
  const saved = async (modelConfig: object) => {
    await setUserSettings(settingsOf('openai', 'gpt-5.2', modelConfig));
    return (await getUserSettings())?.modelConfig;
  };
  assert.deepEqual(await saved({}), {});
  assert.deepEqual(await saved({ webSearch: false }), { webSearch: false });
});

test('DeepSeek Flash, once offered a search it ignores, does not turn to Firecrawl', async () => {
  const flash = (modelConfig: object) => settingsOf('deepseek', 'deepseek-flash', modelConfig);
  const thread = getDefaultThread(flash({ webSearch: true }));
  const picked = getDefaultThread(flash({ webSearch: true, searchWith: 'firecrawl' }));
  await setThreads(
    [thread, picked].map((chat) => ({
      ...chat,
      metadata: { ...chat.metadata, version: 4 },
    })) as IThreads
  );
  setSessionProviderKey('account', 'deepseek', 'test-not-a-real-key');
  assert.deepEqual(
    (await getThreads())!.map(({ settings }) =>
      getRequestKeys('account', settings, true, undefined)
    ),
    [['deepseek'], ['deepseek', 'firecrawl']]
  );
  await setUserSettings(flash({ webSearch: true }));
  assert.equal((await getUserSettings())?.modelConfig?.webSearch, undefined);
});

const file = { id: 'f1', name: 'lease.txt', mediaType: 'text/plain', size: 10, dataUrl: '' };
const inP1 = getProjectWithFiles('p1', [file]);
const openAi = getWebAccess('openai', 'gpt-5.2');
const claude = getWebAccess('anthropic', 'claude-opus-5-5');
const mistral = getWebAccess('mistral', 'mistral-large-latest');

test("a project's files hold search back until it is turned on for that project", () => {
  // Never chosen, picked with Firecrawl, or on from before the chat was in the project.
  for (const config of [{}, { searchWith: 'firecrawl' }, { webSearch: true }] as const) {
    assert.equal(isWebSearchOn(config, openAi, 'normal', undefined), true);
    assert.equal(isWebSearchOn(config, openAi, 'normal', inP1), false);
    assert.equal(isWebSearchOn(config, openAi, 'custom', inP1), false);
  }
  const on = toWebSearchChange(true, 'normal', inP1);
  assert.equal(isWebSearchOn(on, openAi, 'normal', inP1), true);
  // Moved to another project with files, it waits again. Out of any project it doesn't.
  assert.equal(isWebSearchOn(on, openAi, 'normal', getProjectWithFiles('p2', [file])), false);
  assert.equal(isWebSearchOn(on, openAi, 'normal', undefined), true);
  const off = { ...on, ...toWebSearchChange(false, 'normal', inP1) };
  assert.equal(isWebSearchOn(off, openAi, 'normal', inP1), false);
  assert.equal(isWebHeldBack(off, 'normal', inP1), true);
});

test('turned on before the project had files, search waits once it has', () => {
  const on = toWebSearchChange(true, 'normal', getProjectWithFiles('p1', undefined));
  assert.equal(on.searchAllowedIn, undefined);
  assert.equal(isWebSearchOn(on, openAi, 'normal', getProjectWithFiles('p1', [])), true);
  assert.equal(isWebSearchOn(on, openAi, 'normal', getProjectWithFiles('p1', [file])), false);
});

test('a file added later makes search wait again, and one removed does not', () => {
  const hash = (letter: string) => ({ ...file, id: `row-${letter}`, fileId: letter.repeat(64) });
  const [a, b, c] = ['a', 'b', 'c'].map(hash);
  const on = toWebSearchChange(true, 'normal', getProjectWithFiles('p1', [a, b]));
  const isOnBeside = (files: (typeof file)[]) =>
    isWebSearchOn(on, openAi, 'normal', getProjectWithFiles('p1', files));
  assert.equal(isOnBeside([a, b]), true);
  assert.equal(isOnBeside([b, a]), true);
  assert.equal(isOnBeside([b]), true);
  assert.equal(isOnBeside([a, b, c]), false);
  assert.equal(isOnBeside([a, c]), false);
  assert.equal(isOnBeside([c]), false);
  // The same file, removed and added again, was allowed. Another under its name was not.
  assert.equal(isOnBeside([{ ...a, id: 'again' }]), true);
  assert.equal(isOnBeside([{ ...c, id: a.id }]), false);
  // Links and what a queued prompt may use follow.
  const added = getProjectWithFiles('p1', [a, b, c]);
  assert.equal(getAllowedWebAccess(on, claude, 'normal', added).links, false);
  setSessionProviderKey('account', 'openai', 'test-not-a-real-key');
  assert.equal(jobSearches(jobOf(on, [a, b])), true);
  assert.equal(jobSearches(jobOf(on, [a, b, c])), false);
  // A choice kept with the project alone, as before, names no file.
  assert.equal(
    isWebSearchOn({ webSearch: true, searchAllowedIn: 'p1' }, openAi, 'normal', inP1),
    false
  );
});

test('search turned off is off for good: every way back on beside the files asks again', () => {
  const allowed = toWebSearchChange(true, 'normal', inP1);
  const off = { ...allowed, ...toWebSearchChange(false, 'normal', inP1) };
  const isOnBesideFiles = (config: object) => isWebSearchOn(config, openAi, 'normal', inP1);
  // Turned on in the translator, then back to another profile.
  const inTranslator = { ...off, ...toWebSearchChange(true, 'grammar-corrector', inP1) };
  assert.equal(isWebSearchOn(inTranslator, openAi, 'grammar-corrector', inP1), true);
  assert.equal(isOnBesideFiles(inTranslator), false);
  // Turned on while the chat was out of the project, then moved back.
  const outside = { ...off, ...toWebSearchChange(true, 'normal', undefined) };
  assert.equal(isWebSearchOn(outside, openAi, 'normal', undefined), true);
  assert.equal(isOnBesideFiles(outside), false);
  // Turned on while the project had no files, which then came back.
  const withoutFiles = {
    ...off,
    ...toWebSearchChange(true, 'normal', getProjectWithFiles('p1', [])),
  };
  assert.equal(isWebSearchOn(withoutFiles, openAi, 'normal', getProjectWithFiles('p1', [])), true);
  assert.equal(isOnBesideFiles(withoutFiles), false);
  // Another model doesn't bring it back either.
  const next = getSettingsForModel(settingsOf('openai', 'gpt-5.2', outside), 'next').modelConfig;
  assert.equal(isOnBesideFiles(next), false);
  assert.equal(isOnBesideFiles({ ...off, ...allowed }), true);
});

test('a link is reported as not opened only where the files are why', () => {
  const held = (config: { webSearch?: boolean; searchWith?: 'firecrawl' }, access = claude) =>
    isLinkHeldBack(
      config,
      access,
      getWebSearchService(access, config.searchWith, true),
      'normal',
      inP1
    );
  assert.equal(held({}), true);
  // Claude opens links with search off too, but not beside the files.
  assert.equal(held({ webSearch: false }), true);
  assert.equal(held({}, openAi), true);
  assert.equal(held({ webSearch: false }, openAi), false);
  assert.equal(held({ searchWith: 'firecrawl' }, mistral), true);
  assert.equal(held({}, mistral), false);
  assert.equal(held({}, getWebAccess('openrouter', 'openai/gpt-5', true)), false);
  assert.equal(held(toWebSearchChange(true, 'normal', inP1)), false);
  assert.equal(isLinkHeldBack({}, claude, 'built-in', 'normal', undefined), false);
  assert.equal(isLinkHeldBack({}, claude, 'built-in', 'grammar-corrector', inP1), false);
});

test('the warning names links only where they could be opened', () => {
  assert.match(describeWebHeldBack(claude, 'built-in'), /links aren't opened.*search or link\./);
  assert.match(describeWebHeldBack(openAi, 'built-in'), /links aren't opened/);
  assert.match(describeWebHeldBack(mistral, 'firecrawl'), /links aren't opened/);
  assert.doesNotMatch(
    describeWebHeldBack(getWebAccess('openrouter', 'openai/gpt-5', true), 'built-in'),
    /link/
  );
});

test("only Perplexity's Sonar models on OpenRouter are known to always search", () => {
  const always = (...args: Parameters<typeof getWebAccess>) =>
    Boolean(getWebAccess(...args).alwaysSearches);
  for (const id of ['sonar', 'sonar-pro', 'sonar-pro-search', 'sonar-deep-research']) {
    assert.equal(always('openrouter', `perplexity/${id}`, false), true, id);
  }
  assert.equal(always('openrouter', 'relace/relace-search', true), false);
  assert.equal(always('openrouter', 'x-ai/grok-4.7', true), false);
  assert.equal(always('ollama', 'perplexity/sonar'), false);
});

test('a model that may search by itself never searches the project', () => {
  const canSearch = (provider: Parameters<typeof getWebAccess>[0], id: string) =>
    !getProjectSearchUnavailable({
      hasOwnKey: true,
      webAccess: getWebAccess(provider, id, true),
      supportsTools: true,
      profile: 'normal',
    });
  for (const id of [
    'perplexity/sonar-pro',
    'openai/o3-deep-research',
    'openai/gpt-4o-search-preview',
    'openai/gpt-5:online',
    'sakana/fugu-ultra-v2',
    'openrouter/auto',
    'openrouter/fusion',
  ]) {
    assert.equal(canSearch('openrouter', id), false, id);
  }
  assert.equal(canSearch('openai', 'gpt-4o-mini-search-preview'), false);
  assert.equal(canSearch('openai', 'o4-mini-deep-research'), false);
  for (const id of ['openai/gpt-5', 'relace/relace-search', 'x-ai/grok-4.7']) {
    assert.equal(canSearch('openrouter', id), true, id);
  }
  assert.equal(canSearch('openai', 'gpt-5'), true);
  assert.equal(canSearch('ollama', 'sakana/fugu'), true);
  // The rest of what they can do on the web stays as it was.
  assert.equal(getWebAccess('openrouter', 'sakana/fugu-max', true).search, true);
});

test('the translator gets no project files, so nothing changes for it', () => {
  assert.equal(isWebSearchOn({}, claude, 'grammar-corrector', inP1), false);
  assert.equal(isWebHeldBack({}, 'grammar-corrector', inP1), false);
  assert.equal(getAllowedWebAccess({}, claude, 'grammar-corrector', inP1), claude);
  const on = toWebSearchChange(true, 'grammar-corrector', inP1);
  assert.equal(isWebSearchOn(on, claude, 'grammar-corrector', inP1), true);
  // On there says nothing about the files, which the next profile sends.
  assert.equal(isWebSearchOn(on, claude, 'normal', inP1), false);
});

test('links are opened beside project files only with search on', () => {
  const links = (config: object, project?: string) =>
    getAllowedWebAccess(config, claude, 'normal', project).links;
  assert.equal(links({}), true);
  assert.equal(links({ webSearch: false }), true);
  assert.equal(links({}, inP1), false);
  const on = toWebSearchChange(true, 'normal', inP1);
  assert.equal(links(on, inP1), true);
  assert.equal(links({ ...on, webSearch: false }, inP1), false);
});

test('keys and Python follow the search that project files hold back', () => {
  setSessionProviderKey('account', 'openai', 'test-not-a-real-key');
  setSessionProviderKey('account', 'google', 'test-not-a-real-key');
  const firecrawl = settingsOf('openai', 'gpt-5.2', { searchWith: 'firecrawl' });
  assert.deepEqual(getRequestKeys('account', firecrawl, true, inP1), ['openai']);
  const allowed = { searchWith: 'firecrawl', ...toWebSearchChange(true, 'normal', inP1) };
  assert.deepEqual(
    getRequestKeys('account', settingsOf('openai', 'gpt-5.2', allowed), true, inP1),
    ['openai', 'firecrawl']
  );
  const gemini = settingsOf('google', 'gemini-2.5-flash');
  assert.equal(canRunPython('account', gemini, true, undefined), false);
  assert.equal(canRunPython('account', gemini, true, inP1), true);
});

test('on another model the choice stays, and Firecrawl still waits to be picked', () => {
  const on = toWebSearchChange(true, 'normal', inP1);
  const next = getSettingsForModel(settingsOf('openai', 'gpt-5.2', on), 'next').modelConfig;
  assert.equal(isWebSearchOn(next, claude, 'normal', inP1), true);
  assert.equal(isWebSearchOn(next, mistral, 'normal', inP1), false);
  const held = getSettingsForModel(settingsOf('openai', 'gpt-5.2'), 'next').modelConfig;
  assert.equal(isWebSearchOn(held, claude, 'normal', inP1), false);
});

const message = (id: string, role: 'user' | 'assistant') =>
  ({
    id,
    role,
    type: 'text',
    content: id,
    metadata: { model: 'gpt-5.2', profile: null, timestamp: 1 },
  }) as unknown as IMessage;

const inProject = (modelConfig: object) => {
  const thread = getDefaultThread(settingsOf('openai', 'gpt-5.2', modelConfig));
  return { ...thread, metadata: { ...thread.metadata, projectId: 'p1' } };
};

test('a fork, an import and new chats from saved defaults start with it held back', async () => {
  const on = toWebSearchChange(true, 'normal', inP1);
  const source = inProject(on);
  const fork = createFork(source, [message('u1', 'user'), message('a1', 'assistant')], 'a1');
  assert.ok(fork);
  assert.equal(fork.thread.metadata.projectId, 'p1');
  assert.equal(isWebSearchOn(fork.thread.settings.modelConfig, openAi, 'normal', inP1), false);
  assert.equal(isWebSearchOn(source.settings.modelConfig, openAi, 'normal', inP1), true);

  const read = parseThreadExport(
    JSON.stringify({ thread: source, messages: [message('u1', 'user')] }),
    () => 'new'
  );
  assert.ok(read.ok);
  assert.deepEqual(read.chat.settings.modelConfig, { webSearch: true });

  await setUserSettings(settingsOf('openai', 'gpt-5.2', { webSearch: true }));
  const { settings } = getDefaultThread((await getUserSettings()) || undefined);
  assert.equal(isWebSearchOn(settings.modelConfig, openAi, 'normal', inP1), false);
});

test('only an open chat that gets the files of a project is held back', () => {
  const store = createStore();
  const project = { id: 'p1', name: 'Flat', instructions: '', createdAt: 1 };
  const thread = inProject({});
  store.set(threadAtom, thread);
  store.set(projectsAtom, [project]);
  assert.equal(store.get(projectWithFilesAtom), undefined);
  store.set(projectsAtom, [{ ...project, files: [file] }]);
  assert.equal(store.get(projectWithFilesAtom), inP1);
  store.set(threadAtom, { ...thread, metadata: { ...thread.metadata, incognito: true } });
  assert.equal(store.get(projectWithFilesAtom), undefined);
  store.set(threadAtom, getDefaultThread());
  assert.equal(store.get(projectWithFilesAtom), undefined);
});

const jobSearches = (job: ChatJob) => getJobTools('account', job, true).webSearch;
const jobOf = (modelConfig: object, projectFiles?: ChatJob['projectFiles']) => {
  const thread = inProject(modelConfig);
  return {
    id: crypto.randomUUID(),
    accountId: 'account',
    threadId: thread.id,
    prompt: 'Hi',
    imageAttachments: [],
    userMessageId: crypto.randomUUID(),
    assistantMessageId: crypto.randomUUID(),
    thread,
    messages: [],
    config: defaultConfig,
    createdAt: 1,
    projectFiles,
  } as unknown as ChatJob;
};

test('a prompt brought back by a reload is decided by the files it was queued with', () => {
  const kept = new Map<string, string>();
  Object.assign(globalThis, {
    sessionStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  });
  const on = toWebSearchChange(true, 'normal', inP1);
  saveQueuedPrompts('account', [jobOf({}, [file]), jobOf({}), jobOf(on, [file])]);
  const { jobs } = restoreQueuedMessages({}, readQueuedPrompts('account'));
  assert.deepEqual(jobs.map(jobSearches), [false, true, true]);
});

test('a request gets the web tools and keys that its own files leave it', () => {
  for (const provider of ['anthropic', 'google'] as const) {
    setSessionProviderKey('account', provider, 'test-not-a-real-key');
  }
  const toolsOf = (
    provider: string,
    model: string,
    modelConfig: object,
    files?: ChatJob['projectFiles']
  ) => {
    const job = jobOf(modelConfig, files);
    const settings = settingsOf(provider, model, modelConfig);
    return getJobTools('account', { ...job, thread: { ...job.thread, settings } }, true);
  };
  const on = toWebSearchChange(true, 'normal', inP1);
  const opus = (config: object, files?: ChatJob['projectFiles']) => {
    const { webSearch, webAccess, searchesWithFirecrawl } = toolsOf(
      'anthropic',
      'claude-opus-5-5',
      config,
      files
    );
    return [webSearch, webAccess.search, webAccess.links, searchesWithFirecrawl];
  };
  assert.deepEqual(opus({}), [true, true, true, false]);
  assert.deepEqual(opus({}, [file]), [false, true, false, false]);
  assert.deepEqual(opus(on, [file]), [true, true, true, false]);
  const firecrawl = { searchWith: 'firecrawl' };
  assert.deepEqual(opus(firecrawl), [true, false, true, true]);
  assert.deepEqual(opus(firecrawl, [file]), [false, true, false, false]);
  assert.deepEqual(opus({ ...firecrawl, ...on }, [file]), [true, false, true, true]);
  // Gemini 2 runs Python only while it doesn't search.
  assert.equal(toolsOf('google', 'gemini-2.5-flash', {}).runsPython, false);
  assert.equal(toolsOf('google', 'gemini-2.5-flash', {}, [file]).runsPython, true);
});

test('pictures need the Firecrawl key, are on unless turned off, and wait beside project files', () => {
  setSessionProviderKey('account', 'anthropic', 'test-not-a-real-key');
  setSessionProviderKey('account', 'google', 'test-not-a-real-key');
  const finds = (modelConfig = {}, files?: string, model = ['anthropic', 'claude-opus-5-5']) =>
    canFindImages('account', settingsOf(model[0], model[1], modelConfig), true, files);
  forgetSessionProviderKey('account', 'firecrawl');
  assert.equal(finds(), false);
  setSessionProviderKey('account', 'firecrawl', 'fc-not-a-real-key');
  assert.equal(finds(), true);
  assert.equal(finds({ webSearch: false }), true);
  assert.equal(finds({ imageSearch: false }), false);
  assert.equal(finds({}, inP1), false);
  assert.equal(finds(toWebSearchChange(true, 'normal', inP1), inP1), true);
  assert.equal(finds({}, undefined, ['google', 'gemini-2.5-flash']), false);
  assert.equal(finds({ webSearch: false }, undefined, ['google', 'gemini-2.5-flash']), true);
  // Without a key of its own, the model runs on the server's.
  forgetSessionProviderKey('account', 'mistral');
  assert.equal(finds({}, undefined, ['mistral', 'mistral-large-latest']), false);
  const opus = settingsOf('anthropic', 'claude-opus-5-5', { imageSearch: false });
  assert.equal(getSettingsForModel(opus, 'gpt-5.2').modelConfig.imageSearch, false);
  // Finding pictures is no reason to ask for the key before every message.
  assert.deepEqual(
    getRequestKeys('account', settingsOf('anthropic', 'claude-opus-5-5'), true, undefined),
    ['anthropic']
  );
  // The composer still shows when it is locked.
  const shown = (config = {}) =>
    getShownKeys('account', settingsOf('anthropic', 'claude-opus-5-5', config), true, undefined);
  assert.deepEqual(shown(), ['anthropic', 'firecrawl']);
  assert.deepEqual(shown({ imageSearch: false }), ['anthropic']);
});

test('waiting prompts moved to another model keep to their own files', () => {
  const store = createStore();
  const option = { name: 'claude-opus-5-5', provider: 'anthropic', type: 'text' } as never;
  const moved = (modelConfig: object) => {
    const job = jobOf({}, [file]);
    store.set(queuedChatJobsAtom, [job]);
    store.set(moveWaitingPromptsAtom, {
      threadId: job.threadId,
      from: 'gpt-5.2',
      option,
      settings: getSettingsForModel(
        settingsOf('openai', 'gpt-5.2', modelConfig),
        'claude-opus-5-5',
        option
      ),
      runsPython: true,
    });
    const [waiting] = store.get(queuedChatJobsAtom);
    assert.equal(waiting.thread.settings.model, 'claude-opus-5-5');
    return jobSearches(waiting);
  };
  assert.equal(moved({}), false);
  assert.equal(moved({ webSearch: true }), false);
  assert.equal(moved(toWebSearchChange(true, 'normal', inP1)), true);
});
