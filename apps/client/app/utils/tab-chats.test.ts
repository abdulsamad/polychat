import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { describeMissingChat, noteOpenChat, noteRemovedChats, wasRemovedHere } from './tab-chats';

const session = new Map<string, string>();
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => void session.set(key, value),
  },
});

beforeEach(() => session.clear());

const describe = (id: string, wasIncognito = false, accountId = 'me') =>
  describeMissingChat(accountId, id, wasIncognito);

test('a chat this tab never opened is explained', () => {
  assert.match(describe('unknown') ?? '', /may have been deleted/);
});

test('a chat with messages that went elsewhere is explained', () => {
  noteOpenChat('me', 'a', true);
  noteOpenChat('me', 'a', false);
  assert.match(describe('a') ?? '', /may have been deleted/);
});

test('a chat left empty is not', () => {
  noteOpenChat('me', 'a', true);
  noteOpenChat('me', 'b', false);
  assert.equal(describe('a'), null);
});

test('chats removed in this tab are not', () => {
  for (const id of ['a', 'b', 'c']) noteOpenChat('me', id, false);
  noteRemovedChats(new Set(['a']));
  assert.equal(describe('a'), null);
  assert.notEqual(describe('b'), null);
  noteRemovedChats();
  assert.equal(describe('b'), null);
  assert.equal(describe('c'), null);
});

test('a chat removed here that this tab never opened is not', () => {
  noteRemovedChats(new Set(['never-opened']));
  assert.equal(describe('never-opened'), null);
});

test('a removed chat stays removed as it empties, until it has messages again', () => {
  noteOpenChat('me', 'a', false);
  noteRemovedChats(new Set(['a']));
  noteOpenChat('me', 'a', true);
  assert.equal(wasRemovedHere('a'), true);
  noteOpenChat('me', 'a', false);
  assert.equal(wasRemovedHere('a'), false);
  assert.notEqual(describe('a'), null);
});

test("another account's chat is not", () => {
  noteOpenChat('before-sign-in', 'a', false);
  assert.equal(describe('a'), null);
});

test('an incognito chat explains itself, unless it was removed by hand', () => {
  noteOpenChat('before-sign-in', 'a', false);
  assert.match(describe('a', true) ?? '', /Incognito/);
  noteRemovedChats(new Set(['a']));
  assert.equal(describe('a', true), null);
});

test('broken storage counts as nothing opened', () => {
  session.set('polychat-tab-chats', '{"a":');
  assert.notEqual(describe('a'), null);
  session.set('polychat-tab-chats', '[null, 3, {"id": 4}]');
  assert.notEqual(describe('a'), null);
});
