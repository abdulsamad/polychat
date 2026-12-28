// Run: pnpm test offline-account
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  endOfflineAccount,
  getOfflineAccount,
  getRequestProblem,
  onOfflineAccountChange,
  rememberAccount,
  startOfflineAccount,
} from './offline-account';

const stored = new Map<string, string>();
let isBlocked = false;
const localStorage = {
  getItem: (key: string) => {
    if (isBlocked) throw new Error('Blocked');
    return stored.get(key) ?? null;
  },
  setItem: (key: string, value: string) => {
    if (isBlocked) throw new Error('Blocked');
    stored.set(key, value);
  },
};
Object.assign(globalThis, { window: { localStorage } });
const setOnline = (onLine: boolean) =>
  Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true });

beforeEach(() => {
  endOfflineAccount();
  stored.clear();
  isBlocked = false;
  setOnline(true);
});

test('the account last here stands in, until sign-in answers', () => {
  rememberAccount('user_1');
  startOfflineAccount();
  assert.deepEqual(getOfflineAccount(), { userId: 'user_1' });
  endOfflineAccount();
  assert.equal(getOfflineAccount(), null);
});

test('after signing out nobody stands in for the account that left', () => {
  rememberAccount('user_1');
  rememberAccount(null);
  startOfflineAccount();
  assert.deepEqual(getOfflineAccount(), { userId: null });
});

test('with no account known, or storage blocked, none stands in', () => {
  startOfflineAccount();
  assert.equal(getOfflineAccount(), null);
  isBlocked = true;
  rememberAccount('user_1');
  startOfflineAccount();
  assert.equal(getOfflineAccount(), null);
});

test('one that stands in stays the same object, and is not swapped by another tab', () => {
  rememberAccount('user_1');
  startOfflineAccount();
  const first = getOfflineAccount();
  let changes = 0;
  const stop = onOfflineAccountChange(() => (changes += 1));
  rememberAccount('user_2');
  startOfflineAccount();
  assert.equal(getOfflineAccount(), first);
  assert.equal(changes, 0);
  stop();
});

test('offline only Ollama is asked, own key or not', () => {
  setOnline(false);
  assert.match(getRequestProblem('openai', true) ?? '', /offline/);
  assert.match(getRequestProblem('google', false) ?? '', /offline/);
  assert.equal(getRequestProblem('ollama', true), undefined);
});

test('online without sign-in, own keys work and free models wait', () => {
  assert.equal(getRequestProblem('google', false), undefined);
  rememberAccount('user_1');
  startOfflineAccount();
  assert.match(getRequestProblem('google', false) ?? '', /sign-in/);
  assert.equal(getRequestProblem('google', true), undefined);
});
