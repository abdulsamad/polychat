// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the
// command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assignListedAt, assignOrders, moveListed, withOthers } from './message-order';

const shown = (orders: ReadonlyMap<string, number>) =>
  [...orders].sort(([, a], [, b]) => a - b).map(([id]) => id);
const isRising = (orders: ReadonlyMap<string, number>, ids: readonly string[]) =>
  ids.every((id, index) => !index || orders.get(id)! > orders.get(ids[index - 1])!);

test('messages at the end, in the middle and at the start get a place without moving others', () => {
  const known = assignOrders(['a', 'b', 'c'], new Map());
  assert.deepEqual([...known.values()], [1024, 2048, 3072]);
  for (const ids of [
    ['a', 'b', 'c', 'd', 'e'],
    ['a', 'x', 'y', 'b', 'c'],
    ['x', 'y', 'a', 'b', 'c'],
    ['a', 'c', 'z'],
  ]) {
    const orders = assignOrders(ids, known);
    assert.deepEqual(shown(orders), ids);
    for (const [id, order] of known) if (ids.includes(id)) assert.equal(orders.get(id), order);
  }
});

test('a place that ran out of room numbers the chat again', () => {
  let known: Map<string, number> = assignOrders(['first', 'last'], new Map());
  const ids = ['first', 'last'];
  for (let at = 0; at < 200; at += 1) {
    ids.splice(1, 0, `m${at}`);
    known = assignOrders(ids, known);
    assert.ok(isRising(known, ids), `after ${at}`);
  }
});

test('messages only another tab has keep their places among the rest', () => {
  const known = new Map([
    ['a', 1],
    ['theirs', 2],
    ['b', 3],
    ['last', 4],
  ]);
  assert.deepEqual(withOthers(['a', 'b'], known), ['a', 'theirs', 'b', 'last']);
  assert.deepEqual(withOthers(['a', 'b', 'mine'], known), ['a', 'theirs', 'b', 'last', 'mine']);
  assert.deepEqual(withOthers([], known), ['a', 'theirs', 'b', 'last']);
});

test('random changes always keep the order shown', () => {
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  let ids: string[] = [];
  let known = new Map<string, number>();
  for (let step = 0; step < 5000; step += 1) {
    const at = random(ids.length + 1);
    if (random(3) || !ids.length) ids.splice(at, 0, `m${step}`);
    else if (random(2)) ids.splice(at, 1);
    else ids.push(...ids.splice(at, 1));
    if (ids.length > 40) ids = ids.slice(0, 20);
    known = assignOrders(ids, known);
    assert.ok(isRising(known, ids), `step ${step}`);
  }
});

const chat = (id: string, timestamp: number) => ({ id, metadata: { timestamp } });
const listed = (chats: ReturnType<typeof chat>[], places: ReadonlyMap<string, number>) =>
  [...chats].sort((a, b) => places.get(b.id)! - places.get(a.id)!).map(({ id }) => id);

test("chats in another order take each other's places, also two in the same one", () => {
  const known = new Map([
    ['c', 200],
    ['a', 100],
    ['b', 100],
  ]);
  assert.deepEqual([...moveListed(['c', 'a'], known)], [...known].slice(0, 2));
  for (const ids of [
    ['c', 'b', 'a'],
    ['b', 'c', 'a'],
  ]) {
    const places = moveListed(ids, known);
    assert.deepEqual(
      [...ids].sort((a, b) => places.get(b)! - places.get(a)!),
      ids
    );
    assert.equal(new Set(places.values()).size, 3);
  }
});

test('chats put anywhere in the list are listed there', () => {
  const known = new Map([
    ['b', 200],
    ['a', 100],
  ]);
  for (const chats of [
    [chat('new', 5), chat('newer', 5), chat('b', 200), chat('a', 100)],
    [chat('b', 200), chat('between', 150), chat('a', 100)],
    [chat('b', 200), chat('x', 900), chat('y', 900), chat('a', 100)],
    [chat('b', 200), chat('a', 100), chat('old', 50), chat('odd', 700)],
  ]) {
    const places = new Map([...known, ...assignListedAt(chats, known, 1000)]);
    assert.deepEqual(
      listed(chats, places),
      chats.map(({ id }) => id)
    );
  }
  assert.equal(
    assignListedAt([chat('b', 0), chat('m', 150), chat('a', 0)], known, 9).get('m'),
    150
  );
  // A clock that was set back.
  assert.ok(assignListedAt([chat('new', 5), chat('b', 200)], known, 50).get('new')! > 200);
});
