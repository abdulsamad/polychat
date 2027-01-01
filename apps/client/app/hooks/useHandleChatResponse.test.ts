import { resetStorage } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ClerkProvider } from '@clerk/react-router';
import { createStore, Provider } from 'jotai';
import { createElement, type ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import {
  defaultConfig,
  getDefaultThread,
  messagesAtom,
  threadAtom,
  waitForPersistence,
  workspaceReadyAtom,
  type ChatJob,
  type IConfig,
  type IMessage,
} from '@/store';
import { setSessionProviderKey } from '@/utils/byok-vault';
import {
  loseProviderCode,
  SLOW_LOAD_MS,
  slowProviderCode,
} from '@/utils/provider-code.test-helper';
import {
  getAnonymousWorkspaceAccount,
  setActiveWorkspaceAccount,
  setConfig,
  updateMemories,
} from '@/utils/storage';
import useHandleChatResponse from './useHandleChatResponse';

const accountId = getAnonymousWorkspaceAccount();
const clerk = {
  loaded: true,
  session: { getToken: async () => 'token' },
  addListener: () => () => {},
  on: (_event: string, listen: (status: string) => void) => listen('ready'),
  off: () => {},
};
const store = createStore();

/** Rendered once, for the function it returns: what a reply sends and saves is decided in there. */
const getHandler = () => {
  let handler!: ReturnType<typeof useHandleChatResponse>['handleChatResponse'];
  const Probe = () => {
    handler = useHandleChatResponse().handleChatResponse;
    return null;
  };
  const clerkProps = {
    publishableKey: `pk_test_${btoa('polychat.clerk.accounts.dev$')}`,
    Clerk: clerk,
  } as unknown as ComponentProps<typeof ClerkProvider>;
  renderToString(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ClerkProvider,
        clerkProps,
        createElement(Provider, { store }, createElement(Probe))
      )
    )
  );
  return handler;
};
Object.assign(globalThis, {
  window: {
    localStorage: { getItem: () => accountId, setItem: () => {}, removeItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  },
});
const handleChatResponse = getHandler();

const ownKeyReply = [
  `data: ${JSON.stringify({
    id: 'gen-1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'm',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello.' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10 },
  })}\n\n`,
  'data: [DONE]\n\n',
].join('');
const hostedReply = [
  { type: 'text', text: 'Hello.' },
  { type: 'metadata', metadata: { finishReason: 'stop' } },
]
  .map((part) => `${JSON.stringify(part)}\n`)
  .join('');

/** The request body and the saved reply's metadata of one prompt. */
const ask = async (
  settings: Partial<ChatJob['thread']['settings']>,
  { signal, ends = 'completed' }: { signal?: AbortSignal; ends?: string } = {}
) => {
  let body = '';
  const { fetch } = globalThis;
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith('/v1/models')) {
      return Response.json({
        data: [{ id: own.model, pricing: { prompt: '1', completion: '1' } }],
      });
    }
    body = String(init?.body);
    return settings.modelProvider
      ? new Response(ownKeyReply, { headers: { 'content-type': 'text/event-stream' } })
      : new Response(hostedReply);
  }) as typeof globalThis.fetch;
  try {
    const thread = getDefaultThread();
    const promptId = crypto.randomUUID();
    Object.assign(thread.settings, { modelType: 'text', ...settings });
    store.set(threadAtom, thread);
    const outcome = await handleChatResponse({
      job: {
        id: promptId,
        accountId,
        threadId: thread.id,
        prompt: 'Hi',
        imageAttachments: [],
        userMessageId: promptId,
        assistantMessageId: crypto.randomUUID(),
        thread,
        messages: [],
        config: defaultConfig,
        createdAt: 1,
      },
      signal,
    });
    assert.equal(outcome.status, ends, JSON.stringify(outcome));
    return {
      body,
      outcome,
      metadata: store.get(messagesAtom).at(-1)?.metadata ?? ({} as IMessage['metadata']),
    };
  } finally {
    globalThis.fetch = fetch;
  }
};
const own = { model: 'openai/gpt-5', modelProvider: 'openrouter' } as const;
const hosted = { model: 'gemini-3.5-flash-lite' } as const;
const share = (isOn: boolean): IConfig => ({
  ...defaultConfig,
  sharesMemoriesWithFreeModels: isOn,
});

beforeEach(async () => {
  await waitForPersistence();
  await resetStorage();
  setActiveWorkspaceAccount(accountId);
  store.set(workspaceReadyAtom, true);
  setSessionProviderKey(accountId, 'openrouter', 'sk-or-fake');
  await updateMemories(() => [{ id: 'tea', text: 'I drink tea.', createdAt: 1 }]);
});

// These two come first, as the providers' code stays loaded from then on.
test("a message whose code can't load isn't sent, and says why", async (t) => {
  t.after(loseProviderCode());
  const { body, outcome } = await ask(own, { ends: 'failed' });
  assert.equal(body, '');
  assert.match(('error' in outcome && outcome.error?.message) || '', /so nothing was sent/);
});

test("code that loads at the second try is waited for, and is not the model's time", async () => {
  slowProviderCode();
  const { body, metadata } = await ask(own);
  assert.match(body, /Hi/);
  assert.ok(metadata.timing, 'It has a time');
  assert.ok(metadata.timing.totalMs < SLOW_LOAD_MS, `${metadata.timing.totalMs}ms`);
});

test('a reply on an own key gets the memories, and says so', async () => {
  const { body, metadata } = await ask(own);
  assert.match(body, /I drink tea\./);
  assert.equal(metadata.hadMemories, true);

  await updateMemories(() => []);
  const plain = await ask(own);
  assert.doesNotMatch(plain.body, /I drink tea|saved these memories/);
  assert.ok(!('hadMemories' in plain.metadata));
});

test('a free model gets them only with its switch on', async () => {
  const off = await ask(hosted);
  assert.ok(!('memories' in JSON.parse(off.body)));
  assert.ok(!('hadMemories' in off.metadata));

  await setConfig(share(true));
  const on = await ask(hosted);
  assert.deepEqual(JSON.parse(on.body).memories, ['I drink tea.']);
  assert.equal(on.metadata.hadMemories, true);
});

test('Stop ends a request that waits for its token, and nothing is sent', async (t) => {
  const { getToken } = clerk.session;
  t.after(() => void (clerk.session.getToken = getToken));
  const stop = new AbortController();
  clerk.session.getToken = () => {
    setTimeout(() => stop.abort(), 5);
    return new Promise<string>(() => {});
  };
  const { body } = await ask(hosted, { signal: stop.signal, ends: 'cancelled' });
  assert.equal(body, '');
});

test("the wait for a token is not the model's time", async (t) => {
  const { getToken } = clerk.session;
  t.after(() => void (clerk.session.getToken = getToken));
  const WAIT_MS = 1000;
  clerk.session.getToken = () =>
    new Promise((resolve) => setTimeout(() => resolve('token'), WAIT_MS));
  const { metadata } = await ask(hosted);
  assert.ok(metadata.timing, 'It has a time');
  assert.ok(metadata.timing.totalMs < WAIT_MS, `${metadata.timing.totalMs}ms`);
});
