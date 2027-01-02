// Run with: pnpm test python/places
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getAdmitted } from './places';

const place = (name: string, { isIn = false, isCompare = false } = {}) => ({
  name,
  isIn,
  isCompare,
});
const names = (...args: Parameters<typeof getAdmitted<ReturnType<typeof place>>>) =>
  getAdmitted(...args).map(({ name }) => name);

test('chats hold as many places as there are, in the order they asked', () => {
  assert.deepEqual(names([place('a'), place('b'), place('c')], 2), ['a', 'b']);
  assert.deepEqual(names([place('a', { isIn: true }), place('b'), place('c')], 2), ['b']);
  assert.deepEqual(names([place('a'), place('b')], 1), ['a']);
  assert.deepEqual(names([place('a', { isIn: true }), place('b')], 1), []);
});

test('Compare takes turns, and the next one goes in once the first has left', () => {
  const first = place('first', { isCompare: true });
  const second = place('second', { isCompare: true });
  assert.deepEqual(names([first, second], 2), ['first']);
  first.isIn = true;
  assert.deepEqual(names([first, second], 2), []);
  assert.deepEqual(names([second], 2), ['second']);
});

test('a chat behind a waiting Compare reply does not wait for it', () => {
  const running = place('running', { isIn: true, isCompare: true });
  const waiting = place('waiting', { isCompare: true });
  assert.deepEqual(names([running, waiting, place('chat')], 2), ['chat']);
  assert.deepEqual(names([place('chat', { isIn: true }), waiting], 2), ['waiting']);
});
