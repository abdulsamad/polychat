// Run with: pnpm test compare-setup
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import { setActiveWorkspaceAccount } from '@/utils/storage';
import type { CompareSlot } from '@/utils/compare-slots';
import {
  compareSetupResetsAtom,
  keepCompareSetupAtom,
  readCompareSetupAtom,
  resetCompareSetupAtom,
} from './compare-setup';

const KEY = 'polychat-compare-drafts:account';
const items = new Map<string, string>();
const sessionStorage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};
Object.assign(globalThis, { sessionStorage });

const slots: CompareSlot[] = [
  { id: 'a', model: 'gpt-a', settings: { temperature: 0.9, profile: 'teacher' }, samples: 2 },
  { id: 'b', model: 'claude-a', settings: { pythonTool: false } },
];
const file = { id: 'f', name: 'sales.csv', dataUrl: 'data:text/csv,a' } as ImageAttachment;
const setup = { accountId: 'account', prompt: 'Why?', slots, files: [file], readingNames: [] };

beforeEach(() => items.clear());

test('leaving the page and coming back keeps the prompt, models, settings and files', () => {
  const store = createStore();
  store.set(keepCompareSetupAtom, setup);
  assert.deepEqual(store.set(readCompareSetupAtom, 'account'), {
    prompt: 'Why?',
    slots,
    files: [file],
    lostFiles: [],
  });
});

test('a reload keeps the prompt and models, and names the files that are gone', () => {
  createStore().set(keepCompareSetupAtom, { ...setup, readingNames: ['big.pdf'] });
  assert.ok(!items.get(KEY)!.includes('data:'));
  const reloaded = createStore().set(readCompareSetupAtom, 'account');
  assert.deepEqual(reloaded, {
    prompt: 'Why?',
    slots,
    files: [],
    lostFiles: ['sales.csv', 'big.pdf'],
  });
});

test('another account gets nothing of it', () => {
  const store = createStore();
  store.set(keepCompareSetupAtom, setup);
  const other = store.set(readCompareSetupAtom, 'other');
  assert.deepEqual(other, { prompt: '', slots: [], files: [], lostFiles: [] });
});

test("the example run's models never replace the person's", () => {
  const store = createStore();
  store.set(keepCompareSetupAtom, setup);
  const { slots: _slots, ...withoutSlots } = setup;
  store.set(keepCompareSetupAtom, { ...withoutSlots, prompt: 'Typed beside the example' });
  const kept = store.set(readCompareSetupAtom, 'account');
  assert.equal(kept.prompt, 'Typed beside the example');
  assert.deepEqual(kept.slots, slots);
});

test('what an older version wrote is checked', () => {
  items.set(
    KEY,
    JSON.stringify({
      prompt: 5,
      fileNames: 'x',
      slots: [
        null,
        { id: 'no-model' },
        { id: 'a', model: 'gpt-a', samples: 99, settings: { profile: 'gone', unknown: 1 } },
        { id: 'a', model: 'same-id' },
        { id: 'b', model: 'm', samples: 3 },
        { id: 'c', model: 'past-the-limit', samples: 3 },
      ],
    })
  );
  assert.deepEqual(createStore().set(readCompareSetupAtom, 'account'), {
    prompt: '',
    slots: [
      { id: 'a', model: 'gpt-a', samples: 3 },
      { id: 'b', model: 'm', samples: 3 },
    ],
    files: [],
    lostFiles: [],
  });
  items.set(KEY, '{broken');
  assert.deepEqual(createStore().set(readCompareSetupAtom, 'account').slots, []);
});

test('deleting everything takes it, from the tab too, and tells an open page', () => {
  setActiveWorkspaceAccount('account');
  const store = createStore();
  store.set(keepCompareSetupAtom, setup);
  store.set(resetCompareSetupAtom);
  assert.equal(items.has(KEY), false);
  assert.equal(store.get(compareSetupResetsAtom), 1);
  assert.equal(store.set(readCompareSetupAtom, 'account').prompt, '');
});
