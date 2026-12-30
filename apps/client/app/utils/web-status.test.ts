// Run with: pnpm test web-status
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatStreamPart } from 'utils';

import { getNextWebStatus, NO_WEB_STATUS } from './web-status';

const show = (...parts: ChatStreamPart[]) => {
  let status = NO_WEB_STATUS;
  return parts.map((part) => {
    status = getNextWebStatus(status, part);
    return status.shown?.activity;
  });
};

const search: ChatStreamPart = { type: 'web-activity', activity: 'search', detail: 'news' };
const over: ChatStreamPart = { type: 'web-activity' };
const text: ChatStreamPart = { type: 'text', text: 'Hi' };

test('after a search the line tells of what it found, until the answer begins', () => {
  assert.deepEqual(show(search, over, search, over, text), [
    'search',
    'results',
    'search',
    'results',
    undefined,
  ]);
});

test('a silence finds nothing, and leaves what was found before it', () => {
  const thinking: ChatStreamPart = { type: 'web-activity', activity: 'thinking' };
  assert.deepEqual(show(thinking, over), ['thinking', undefined]);
  assert.deepEqual(show(search, over, thinking, over).at(-1), 'results');
});

test('what was found does not come back once other work has begun', () => {
  const others: [ChatStreamPart, ChatStreamPart][] = [
    [{ type: 'python-progress', progress: { phase: 'writing' } }, { type: 'python-progress' }],
    [{ type: 'project-search', activity: { kind: 'read' } }, { type: 'project-search' }],
    [
      { type: 'image-progress', pending: 1 },
      { type: 'image-progress', pending: 0 },
    ],
  ];
  for (const [begins, ends] of others) {
    assert.deepEqual(show(search, over, begins, ends), ['search', 'results', undefined, undefined]);
  }
});

test('a search goes on beside other work', () => {
  assert.deepEqual(
    show(search, { type: 'python-progress', progress: { phase: 'running' } }, over),
    ['search', 'search', undefined]
  );
});
