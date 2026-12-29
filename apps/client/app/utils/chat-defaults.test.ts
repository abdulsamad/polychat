// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import { failWrites, resetStorage } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { getDefaultThread } from '@/store';
import { changeSavedDefaults } from '@/utils/chat-defaults';
import { getUserSettings, setActiveWorkspaceAccount, setUserSettings } from '@/utils/storage';

beforeEach(async () => {
  await resetStorage();
  setActiveWorkspaceAccount('account-1');
});

test('picking an assistant keeps a default model that has no key now', async () => {
  const base = getDefaultThread().settings;
  await setUserSettings({ ...base, model: 'gpt-5.2' as never, modelProvider: 'openai' });
  await changeSavedDefaults((saved) => ({ ...saved, profile: 'chef', assistant: undefined }));
  const saved = await getUserSettings();
  assert.equal(saved?.model, 'gpt-5.2');
  assert.equal(saved?.modelProvider, 'openai');
  assert.equal(saved?.profile, 'chef');
});

test('changes made at the same moment are both kept', async () => {
  await Promise.all([
    changeSavedDefaults((saved) => ({ ...saved, profile: 'teacher' })),
    changeSavedDefaults((saved) => ({ ...saved, model: 'gpt-5.2' as never })),
  ]);
  const saved = await getUserSettings();
  assert.equal(saved?.profile, 'teacher');
  assert.equal(saved?.model, 'gpt-5.2');
});

test('a change that cannot be stored is reported', async () => {
  failWrites('settings', () => new Error('no storage'));
  await assert.rejects(changeSavedDefaults((saved) => ({ ...saved, profile: 'chef' })));
});
