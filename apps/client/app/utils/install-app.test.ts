import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canInstallApp,
  installApp,
  subscribeToInstallOffer,
  watchInstallOffer,
} from './install-app';

const browser = new EventTarget();
watchInstallOffer(browser);

const offerInstall = (prompt: () => Promise<unknown>) =>
  browser.dispatchEvent(
    Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })
  );

test('an offer opens the dialog once', async () => {
  let prompts = 0;
  let changes = 0;
  const stop = subscribeToInstallOffer(() => (changes += 1));
  assert.equal(canInstallApp(), false);
  // Not prevented, so the browser's own ways to install stay.
  assert.equal(
    offerInstall(async () => (prompts += 1)),
    true
  );
  assert.equal(canInstallApp(), true);
  await Promise.all([installApp(), installApp()]);
  assert.equal(prompts, 1);
  assert.equal(canInstallApp(), false);
  assert.equal(changes, 2);
  stop();
});

test('a new offer after a refused one works again', async () => {
  let prompts = 0;
  offerInstall(async () => (prompts += 1));
  await installApp();
  offerInstall(async () => (prompts += 1));
  await installApp();
  assert.equal(prompts, 2);
});

test('installing another way ends the offer', () => {
  offerInstall(async () => {});
  browser.dispatchEvent(new Event('appinstalled'));
  assert.equal(canInstallApp(), false);
});

test('a dialog that does not open is no error', async (t) => {
  t.mock.method(console, 'warn', () => {});
  offerInstall(async () => {
    throw new Error('no press');
  });
  await installApp();
  assert.equal(canInstallApp(), false);
});
