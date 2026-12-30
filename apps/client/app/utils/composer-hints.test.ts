// Run with `pnpm test composer-hints`.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  getComposerHints,
  getHintLine,
  getHintWait,
  HINT_TIMING,
  PLAIN_PLACEHOLDER,
} from './composer-hints';

const free = { profile: 'normal', searchesWeb: false } as const;
const able = { profile: 'normal', searchesWeb: true } as const;

test('a round starts and ends on the plain text, and shows each hint once', () => {
  const hints = getComposerHints({ ...able, paletteShortcut: 'Cmd+K' });
  const seen: string[] = [];
  let total = 0;
  let step = 0;
  for (; ; step++) {
    seen.push(getHintLine(hints, step));
    const wait = getHintWait(hints, step);
    if (wait === undefined) break;
    total += wait;
  }
  assert.deepEqual(seen, [PLAIN_PLACEHOLDER, ...hints, PLAIN_PLACEHOLDER]);
  assert.equal(total, HINT_TIMING.firstAfter + hints.length * HINT_TIMING.stay);
});

test('a round that was stopped stays on the plain text', () => {
  const hints = getComposerHints(able);
  assert.equal(getHintLine(hints, Infinity), PLAIN_PLACEHOLDER);
  assert.equal(getHintWait(hints, Infinity), undefined);
});

test('the palette is only named with a shortcut to press', () => {
  assert.match(getComposerHints({ ...free, paletteShortcut: 'Ctrl+K' })[0], /^Press Ctrl\+K /);
  assert.doesNotMatch(getComposerHints(free).join(), /Press/);
});

test('news is only offered where the chat searches the web', () => {
  assert.doesNotMatch(getComposerHints(free).join(), /news/);
  assert.match(getComposerHints(able).join(), /news/);
});

test('other assistants get no examples', () => {
  assert.deepEqual(getComposerHints({ ...able, profile: 'grammar-corrector' }), [
    'Type /model to switch models',
  ]);
});

test('hints are short enough for one line', () => {
  for (const facts of [free, able])
    for (const hint of getComposerHints({ ...facts, paletteShortcut: 'Ctrl+K' }))
      assert.ok(hint.length <= 40, hint);
});
