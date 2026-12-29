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

test('search puts settings with the word in their name first', () => {
  assert.deepEqual(labels('web'), ['Web search', 'Firecrawl key']);
  assert.deepEqual(labels('claude'), ['Provider keys']);
  assert.deepEqual(labels('delete'), ['Delete all chats', 'Delete everything']);
  assert.deepEqual(labels('legal'), ['Legal Advisor']);
  assert.deepEqual(labels('snarky'), ['Snarky Bot']);
  assert.deepEqual(labels('built-in'), ['Built-in assistants']);
  assert.deepEqual(labels('  '), []);
  assert.deepEqual(labels('-'), []);
  assert.deepEqual(labels('zzz'), []);
});
