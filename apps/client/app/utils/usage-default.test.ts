import { setThreads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { getDefaultThread } from '@/store';
import {
  getThreads,
  getUserSettings,
  setActiveWorkspaceAccount,
  setUserSettings,
} from '@/utils/storage';

beforeEach(() => setActiveWorkspaceAccount('account'));

const withUsage = (showDetailedUsage: boolean) => getDefaultThread({ showDetailedUsage });

test('a new chat shows its usage, unless the saved defaults turn it off', async () => {
  assert.equal(getDefaultThread().settings.showDetailedUsage, true);
  await setUserSettings(withUsage(false).settings);
  const saved = (await getUserSettings()) || undefined;
  assert.equal(getDefaultThread(saved).settings.showDetailedUsage, false);
});

test('a saved chat keeps its own setting', async () => {
  const chat = withUsage(false);
  await setThreads([chat]);
  assert.equal((await getThreads())?.[0].settings.showDetailedUsage, false);
});
