// What waits for Clerk while the last account stands in. Real effects and a stand-in for Clerk, as in
// useCompareWorkspace.test.ts.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ClerkProvider } from '@clerk/react-router';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';

import {
  endOfflineAccount,
  getOfflineAccount,
  rememberAccount,
  startEarlyAccount,
  startOfflineAccount,
} from '@/utils/offline-account';
import { useAccountKeeper, useAuth, useSignIn } from './useAccount';

const items = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
};
const document = Object.assign(new EventTarget(), {
  nodeType: 9,
  nodeName: '#document',
  cookie: '',
  visibilityState: 'visible',
});
const window = Object.assign(new EventTarget(), {
  document,
  localStorage,
  location: { pathname: '/', search: '', hash: '', href: 'http://localhost/' },
  HTMLIFrameElement: class {},
});
const requestAnimationFrame = (run: () => void) => setTimeout(run, 0);
Object.assign(globalThis, { window, document, localStorage, requestAnimationFrame });

const createClerk = () => {
  const listeners = new Set<(resources: object) => void>();
  let resources: object = {};
  const loading = Promise.withResolvers<void>();
  const clerk = {
    loaded: false,
    status: 'loading',
    redirects: 0,
    tokens: 0,
    load: () => loading.promise,
    /** Clerk has loaded, and this is who is here. */
    answer: (userId: string | null) => {
      const user = userId && { id: userId };
      const session = user && {
        id: `session-${userId}`,
        status: 'active',
        user,
        lastActiveToken: { jwt: { claims: { sub: userId } } },
        factorVerificationAge: null,
        getToken: async () => {
          clerk.tokens += 1;
          return `token of ${userId}`;
        },
      };
      resources = { client: {}, user, session, organization: null };
      Object.assign(clerk, resources, {
        loaded: true,
        status: 'ready',
        __internal_lastEmittedResources: resources,
      });
      listeners.forEach((listener) => listener(resources));
      loading.resolve();
    },
    redirectToSignIn: async () => void (clerk.redirects += 1),
    addListener: (listener: (resources: object) => void) => {
      listeners.add(listener);
      listener(resources);
      return () => listeners.delete(listener);
    },
    on: (_event: string, callback: (status: string) => void, options?: { notify?: boolean }) => {
      if (options?.notify) callback(clerk.status);
    },
    off: () => {},
    __internal_updateProps: () => {},
  };
  return clerk;
};

const container = {
  addEventListener: () => {},
  removeEventListener: () => {},
  nodeType: 1,
  tagName: 'DIV',
  ownerDocument: document,
};
let root: Root | undefined;
let page: {
  signIn: () => void;
  getToken: () => Promise<string | null>;
  navigate: NavigateFunction;
};
let drawn = 0;
const Page = () => {
  useAccountKeeper();
  page = {
    signIn: useSignIn(),
    getToken: useAuth().getToken,
    navigate: useNavigate(),
  };
  drawn += 1;
  return null;
};

const until = async (isTrue: () => boolean, what: string) => {
  for (const end = Date.now() + 5000; Date.now() < end;) {
    if (isTrue()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Never came true: ${what}`);
};
/** Opens the app as the last account, with Clerk still loading. */
const open = async (last: string | null) => {
  rememberAccount(last);
  startEarlyAccount();
  const clerk = createClerk();
  drawn = 0;
  root = createRoot(container as never);
  root.render(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ClerkProvider,
        {
          publishableKey: `pk_test_${btoa('test.clerk.accounts.dev$')}`,
          Clerk: clerk,
        } as never,
        createElement(Page)
      )
    )
  );
  await until(() => drawn > 0, 'the page is there');
  // Its effects.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return clerk;
};
/** Clerk answers, and the app has heard it. */
const answer = async (clerk: ReturnType<typeof createClerk>, userId: string | null) => {
  clerk.answer(userId);
  await until(() => !getOfflineAccount(), 'the account no longer stands in');
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  endOfflineAccount();
  items.clear();
});
afterEach(() => {
  root?.unmount();
  root = undefined;
});

test('a request made early gets one token, once Clerk names the same account', async () => {
  const clerk = await open('ann');
  const token = page.getToken();
  await answer(clerk, 'ann');
  assert.equal(await token, 'token of ann');
  assert.equal(clerk.tokens, 1);
});

test('what one account asked for never gets the token of another, or of nobody', async () => {
  for (const other of ['ben', null]) {
    const clerk = await open('ann');
    const refused = assert.rejects(page.getToken(), /account has changed/);
    await answer(clerk, other);
    await refused;
    assert.equal(clerk.tokens, 0);
    root?.unmount();
  }
});

test('early presses on Sign in open it once, when Clerk has loaded', async () => {
  const clerk = await open(null);
  page.signIn();
  page.signIn();
  assert.equal(clerk.redirects, 0);
  await answer(clerk, null);
  assert.equal(clerk.redirects, 1);
});

test('an early press on Sign in is dropped once the person moves on', async () => {
  const moves = {
    'another page': async () => void (await page.navigate('/compare')),
    typing: async () => void document.dispatchEvent(new Event('input')),
  };
  for (const [what, moveOn] of Object.entries(moves)) {
    const clerk = await open(null);
    page.signIn();
    await moveOn();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await answer(clerk, null);
    assert.equal(clerk.redirects, 0, what);
    root?.unmount();
  }
});

test("the app's own change of address keeps the press", async () => {
  const clerk = await open(null);
  page.signIn();
  await page.navigate('/a-new-chat', { replace: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await answer(clerk, null);
  assert.equal(clerk.redirects, 1);
});

test('when sign-in turns out to be out of reach, the press ends there', async () => {
  const clerk = await open(null);
  page.signIn();
  startOfflineAccount();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await answer(clerk, null);
  assert.equal(clerk.redirects, 0);
});
