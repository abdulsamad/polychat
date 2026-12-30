// Run with `pnpm test chat-dates`.
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupByDate } from './chat-dates';
import { groupThreadsByRoot } from './thread-forks';

const chat = (id: string, at: Date | number, fork?: { rootId: string }) => ({
  thread: { id, metadata: { timestamp: Number(at), ...(fork && { fork }) } },
});
const show = (chats: ReturnType<typeof chat>[], now: Date) =>
  groupByDate(chats, now.getTime()).map(({ label, groups }) => [
    label,
    groups.map(({ thread }) => thread.id).join(' '),
  ]);

test('chats go under the day they began, and a part without any is left out', () => {
  const now = new Date(2026, 11, 30, 15);
  const at = (day: number, hour = 12) => new Date(2026, 11, day, hour);
  assert.deepEqual(
    show(
      [
        chat('a', at(30)),
        chat('b', at(30, 1)),
        chat('c', at(28)),
        chat('d', at(23)),
        chat('e', at(22)),
        chat('f', new Date(2026, 10, 30)),
        chat('g', new Date(2026, 10, 29)),
        chat('h', new Date(2024, 0, 1)),
      ],
      now
    ),
    [
      ['Today', 'a b'],
      ['Previous 7 days', 'c d'],
      ['Previous 30 days', 'e f'],
      ['Older', 'g h'],
    ]
  );
  assert.deepEqual(show([], now), []);
});

test('days change at midnight where the person is, not after 24 hours', () => {
  const late = chat('late', new Date(2026, 11, 29, 23, 59, 59, 999));
  const early = chat('early', new Date(2026, 11, 30, 0, 0));
  assert.deepEqual(show([early, late], new Date(2026, 11, 30, 0, 0, 1)), [
    ['Today', 'early'],
    ['Yesterday', 'late'],
  ]);
  assert.deepEqual(show([early, late], new Date(2026, 11, 31, 0, 0)), [
    ['Yesterday', 'early'],
    ['Previous 7 days', 'late'],
  ]);
});

test('a day of 23 or 25 hours is still one day', () => {
  // Clocks go forward on 8 March 2026 and back on 1 November 2026.
  for (const [month, day] of [
    [2, 8],
    [10, 1],
  ]) {
    const chats = [
      chat('before', new Date(2026, month, day - 1, 0, 0)),
      chat('week', new Date(2026, month, day - 6, 0, 0)),
      chat('older', new Date(2026, month, day - 7, 23, 59)),
    ];
    assert.deepEqual(show(chats, new Date(2026, month, day, 23, 30)), [
      ['Yesterday', 'before'],
      ['Previous 7 days', 'week older'],
    ]);
    assert.deepEqual(show(chats, new Date(2026, month, day + 1, 0, 0)), [
      ['Previous 7 days', 'before week'],
      ['Previous 30 days', 'older'],
    ]);
  }
});

test('a date still to come is today, and an unreadable one is listed last', () => {
  const now = new Date(2026, 11, 30, 15);
  assert.deepEqual(show([chat('ahead', new Date(2027, 5, 1)), chat('broken', NaN)], now), [
    ['Today', 'ahead'],
    ['Older', 'broken'],
  ]);
});

test('the order of the list stays within a part, and each part shows once', () => {
  const now = new Date(2026, 11, 30, 15);
  const today = (hour: number) => new Date(2026, 11, 30, hour);
  assert.deepEqual(
    show([chat('x', today(9)), chat('old', new Date(2026, 11, 29)), chat('y', today(11))], now),
    [
      ['Today', 'x y'],
      ['Yesterday', 'old'],
    ]
  );
});

test('a fork stays under its root, whatever its own date', () => {
  const now = new Date(2026, 11, 30, 15);
  const root = chat('root', new Date(2026, 11, 1)).thread;
  const fork = chat('fork', now, { rootId: 'root' }).thread;
  const orphan = chat('orphan', now, { rootId: 'gone' }).thread;
  const groups = groupThreadsByRoot([fork, orphan, root] as never);
  assert.deepEqual(
    groupByDate(groups, now.getTime()).map(({ label, groups: [{ thread, forks }] }) => [
      label,
      thread.id,
      forks.map(({ id }) => id),
    ]),
    [
      ['Today', 'orphan', []],
      ['Previous 30 days', 'root', ['fork']],
    ]
  );
});
