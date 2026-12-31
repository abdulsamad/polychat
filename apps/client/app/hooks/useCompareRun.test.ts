// Runs a comparison with real effects, as in useCompareWorkspace.test.ts, on a faked provider.
import { resetStorage } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ClerkProvider } from '@clerk/react-router';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';

import { waitForPersistence } from '@/store';
import { setSessionProviderKey } from '@/utils/byok-vault';
import {
  loseProviderCode,
  SLOW_LOAD_MS,
  slowProviderCode,
} from '@/utils/provider-code.test-helper';
import {
  getAnonymousWorkspaceAccount,
  getCompareRuns,
  setActiveWorkspaceAccount,
} from '@/utils/storage';
import useCompareRun, { type CompareEntry } from './useCompareRun';

const listening = { addEventListener: () => {}, removeEventListener: () => {} };
const items = new Map<string, string>();
const storage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};
const document = { ...listening, nodeType: 9, nodeName: '#document', visibilityState: 'visible' };
const window = {
  ...listening,
  document,
  localStorage: storage,
  sessionStorage: storage,
  location: { pathname: '/compare', search: '', hash: '', href: 'http://localhost/compare' },
  HTMLIFrameElement: class {},
};
const requestAnimationFrame = (run: () => void) => setTimeout(run, 0);
Object.assign(globalThis, {
  window,
  document,
  localStorage: storage,
  sessionStorage: storage,
  requestAnimationFrame,
});

/** Nobody is signed in. */
const clerk = {
  loaded: true,
  status: 'ready',
  client: {},
  user: null,
  session: null,
  organization: null,
  load: async () => {},
  addListener: (listener: (resources: object) => void) => {
    listener({ client: {}, user: null, session: null, organization: null });
    return () => {};
  },
  on: (_event: string, callback: (status: string) => void, options?: { notify?: boolean }) => {
    if (options?.notify) callback('ready');
  },
  off: () => {},
  __internal_updateProps: () => {},
};
const container = { ...listening, nodeType: 1, tagName: 'DIV', ownerDocument: document };

const accountId = getAnonymousWorkspaceAccount();
let root: Root | undefined;
let page: ReturnType<typeof useCompareRun> | undefined;
const Page = () => {
  page = useCompareRun();
  return null;
};

const reply = `data: ${JSON.stringify({
  id: 'gen-1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'm',
  choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello.' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10 },
})}\n\ndata: [DONE]\n\n`;

const until = async <T>(find: () => Promise<T | undefined> | T | undefined, what: string) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await delay(5)) {
    const found = await find();
    if (found) return found;
  }
  return assert.fail(`Never came: ${what}`);
};

const { fetch } = globalThis;
let sent = 0;
beforeEach(async () => {
  await waitForPersistence();
  await resetStorage();
  setActiveWorkspaceAccount(accountId);
  setSessionProviderKey(accountId, 'openrouter', 'sk-or-fake');
  sent = 0;
  globalThis.fetch = (async (url) => {
    if (!String(url).includes('/chat/completions')) return Response.json({ data: [] });
    sent += 1;
    return new Response(reply, { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof globalThis.fetch;
});
afterEach(async () => {
  root?.unmount();
  root = page = undefined;
  await waitForPersistence();
  globalThis.fetch = fetch;
});

/** The columns of one comparison of two models, as saved once both have ended. */
const compare = async () => {
  root = createRoot(container as never);
  root.render(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ClerkProvider,
        { publishableKey: `pk_test_${btoa('test.clerk.accounts.dev$')}`, Clerk: clerk } as never,
        createElement(Provider, { store: createStore() }, createElement(Page))
      )
    )
  );
  const { start } = await until(() => page, 'the page');
  const entries = ['openai/gpt-5', 'mistralai/mistral-large'].map(
    (name) =>
      ({ model: { name, text: name, provider: 'openrouter', type: 'text' } }) as CompareEntry
  );
  assert.ok(start('Hi', entries), 'It started');
  const run = await until(async () => (await getCompareRuns()).at(0), 'the saved run');
  return run.columns;
};

// First, as the providers' code stays loaded from the second test on.
test("a comparison whose code can't load sends nothing, and says why", async (t) => {
  t.after(loseProviderCode());
  const columns = await compare();
  assert.equal(sent, 0);
  for (const { status, error } of columns) {
    assert.equal(status, 'failed');
    assert.match(error ?? '', /so nothing was sent/);
  }
});

test("code that loads at the second try is waited for, and is not the models' time", async () => {
  slowProviderCode();
  const columns = await compare();
  assert.equal(sent, 2);
  for (const { status, totalMs } of columns) {
    assert.equal(status, 'done');
    assert.ok(totalMs != null && totalMs < SLOW_LOAD_MS, `${totalMs}ms`);
  }
});
