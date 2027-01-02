import { failWrites, resetStorage } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import {
  configAtom,
  configSaveEffect,
  defaultConfig,
  retryUnsaved,
  waitForPersistence,
  workspaceReadyAtom,
} from '@/store';
import { memoriesAtom, memoryDraftAtom } from '@/store/memories';
import { getFailedSaves } from '@/utils/save-status';
import { getConfig, setActiveWorkspaceAccount, setConfig, updateMemories } from '@/utils/storage';
import { useDangerActions } from './useDangerActions';

const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.assign(globalThis, { window: { localStorage: storage }, localStorage: storage });

/** Presses a button of the danger zone. Gives whether Settings closed, as it does when all went well. */
const runAction = async (
  store: ReturnType<typeof createStore>,
  dangerAction: 'delete-chats' | 'reset-data'
) => {
  let run!: () => Promise<void>;
  let isClosed = false;
  const Probe = () => {
    run = useDangerActions({
      accountId: 'account',
      onOpenChange: () => (isClosed = true),
      confirm: {
        dangerAction,
        setDangerAction: () => {},
        providerToRemove: null,
        setProviderToRemove: () => {},
        isPending: false,
        setIsPending: () => {},
      },
      setThreadSettings: () => {},
      clearVaultState: () => {},
    }).handleDangerAction;
    return null;
  };
  renderToString(createElement(Provider, { store }, createElement(Probe)));
  await run();
  return isClosed;
};

test('deleting all chats saves the settings there was no room for', async () => {
  await resetStorage();
  setActiveWorkspaceAccount('account');
  await setConfig({ ...defaultConfig, language: 'fr' });
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  store.sub(configSaveEffect, () => {});
  const { error } = console;
  console.error = () => {};
  failWrites('settings', () => new Error('No'));
  store.set(configAtom, { ...defaultConfig, language: 'de', usesMemories: false });
  await assert.rejects(waitForPersistence());
  failWrites('settings', null);
  console.error = error;

  assert.ok(await runAction(store, 'delete-chats'));
  assert.deepEqual(await getConfig(), { ...defaultConfig, language: 'de', usesMemories: false });
  assert.deepEqual(getFailedSaves(), {});
});

test('deleting everything takes the memories and the free switch, even an unsaved one', async () => {
  await resetStorage();
  setActiveWorkspaceAccount('account');
  await updateMemories(() => [{ id: 'tea', text: 'I drink tea.', createdAt: 1 }]);
  await setConfig(defaultConfig);

  const store = createStore();
  store.set(workspaceReadyAtom, true);
  store.sub(configSaveEffect, () => {});
  store.set(memoriesAtom, await updateMemories());
  store.set(memoryDraftAtom, 'Half a thought');
  const { error } = console;
  console.error = () => {};
  failWrites('settings', () => new Error('No'));
  store.set(configAtom, { ...defaultConfig, sharesMemoriesWithFreeModels: true });
  await assert.rejects(waitForPersistence());
  failWrites('settings', null);
  console.error = error;

  assert.ok(await runAction(store, 'reset-data'));
  assert.deepEqual(await updateMemories(), []);
  assert.deepEqual(store.get(memoriesAtom), []);
  assert.equal(store.get(memoryDraftAtom), '');
  await retryUnsaved();
  assert.ok(!(await getConfig())?.sharesMemoriesWithFreeModels);
});
