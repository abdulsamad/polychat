// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchesWords } from '@/utils/match-words';
import { isPaletteShortcut } from '@/utils/palette-shortcut';

const press = (keys: Partial<Parameters<typeof isPaletteShortcut>[0]>) => ({
  key: 'k',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...keys,
});

test('a Mac opens the palette with Cmd+K and keeps Ctrl+K for editing text', () => {
  assert.equal(isPaletteShortcut(press({ metaKey: true }), true), true);
  assert.equal(isPaletteShortcut(press({ ctrlKey: true }), true), false);
  assert.equal(isPaletteShortcut(press({ metaKey: true, ctrlKey: true }), true), false);
});

test('elsewhere it is Ctrl+K, with Caps Lock on too', () => {
  assert.equal(isPaletteShortcut(press({ ctrlKey: true }), false), true);
  assert.equal(isPaletteShortcut(press({ key: 'K', ctrlKey: true }), false), true);
  assert.equal(isPaletteShortcut(press({ metaKey: true }), false), false);
});

test('a plain K, other modifiers and an input method are left alone', () => {
  for (const isMac of [true, false]) {
    const held = isMac ? { metaKey: true } : { ctrlKey: true };
    assert.equal(isPaletteShortcut(press({}), isMac), false);
    assert.equal(isPaletteShortcut(press({ ...held, key: 'j' }), isMac), false);
    assert.equal(isPaletteShortcut(press({ ...held, shiftKey: true }), isMac), false);
    assert.equal(isPaletteShortcut(press({ ...held, altKey: true }), isMac), false);
    assert.equal(isPaletteShortcut(press({ ...held, isComposing: true }), isMac), false);
  }
});

test('every word must be there, in any case and order', () => {
  assert.equal(matchesWords('Anthropic Claude Sonnet 4.5', 'sonn'), true);
  assert.equal(matchesWords('Anthropic Claude Sonnet 4.5', '4.5 SONNET'), true);
  assert.equal(matchesWords('Anthropic Claude Sonnet 4.5', 'sonnet 5.5'), false);
  // Not letter by letter, which would find a model nobody asked for.
  assert.equal(matchesWords('Anthropic Claude Sonnet 4.5', 'cst'), false);
  assert.equal(matchesWords('Anything', ''), true);
});
