import assert from 'node:assert/strict';
import { test } from 'node:test';

import { userSettingsScrollTargets } from '@/store';
import { findSettings, readSettingsPage, settingsPages } from './pages';

const labels = (query: string) => findSettings(query).map(({ label }) => label);

test('an address names a page, or a section of one', () => {
  for (const { id } of settingsPages) assert.equal(readSettingsPage(id), id);
  for (const section of userSettingsScrollTargets) assert.ok(readSettingsPage(section), section);
  assert.equal(readSettingsPage('byok'), 'keys');
  assert.equal(readSettingsPage('custom-instructions'), 'assistants');
  assert.equal(readSettingsPage('start'), undefined);
  assert.equal(readSettingsPage(null), undefined);
});

test('search finds every page and card by the name on screen', () => {
  for (const { label } of settingsPages) assert.equal(labels(label)[0], label);
  for (const card of [
    'Model & assistant',
    'Generation',
    'Memories',
    'Read aloud',
    'Earlier messages',
    'Tools',
    'Preferences',
    'Danger zone',
  ])
    assert.ok(labels(card).length, card);
  for (const word of ['providers', 'storage', 'gpt', 'english', 'system prompt', 'text to speech'])
    assert.ok(labels(word).length, word);
  assert.equal(labels('data')[0], 'Data & storage');
});

test('search finds the language by any name of it', () => {
  for (const query of ['Spanish', 'español', '中文', 'Farsi', 'Tagalog'])
    assert.ok(labels(query).includes('Response language'), query);
});

test('search puts settings with the word in their name first', () => {
  assert.deepEqual(labels('web'), ['Web search', 'Firecrawl key']);
  assert.deepEqual(labels('memory'), ['Memories', 'Remember the chat']);
  assert.deepEqual(labels('claude'), ['Provider keys']);
  assert.deepEqual(labels('delete'), ['Delete all chats', 'Delete everything']);
  assert.deepEqual(labels('legal'), ['Legal Advisor']);
  assert.deepEqual(labels('snarky'), ['Snarky Bot']);
  assert.deepEqual(labels('built-in'), ['Built-in assistants']);
  assert.deepEqual(labels('  '), []);
  assert.deepEqual(labels('- &'), []);
  assert.deepEqual(labels('zzz'), []);
});

test('search finds installing only while the browser offers it', () => {
  assert.ok(!labels('install').includes('Install app'));
  assert.deepEqual(
    findSettings('install', false, true).map(({ label }) => label),
    ['Install app']
  );
});

test('words about unlocking lead to the keys until some are saved', () => {
  for (const query of ['passkey', 'passphrase', 'lock', 'remove saved']) {
    assert.deepEqual(labels(query), ['Provider keys'], query);
    assert.deepEqual(
      findSettings(query, true).map(({ label }) => label),
      ['Ways to unlock'],
      query
    );
  }
});
