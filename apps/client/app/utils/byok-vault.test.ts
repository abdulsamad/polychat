// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/byok-vault.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     --outfile=/tmp/byok-vault.test.mjs
//   node --test /tmp/byok-vault.test.mjs
// WebAuthn is a fake authenticator below: PRF is an HMAC of the salt under a per-passkey secret.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import Dexie from 'dexie';

import {
  addPasskey,
  confirmPasskeyDraft,
  createVault,
  draftPasskey,
  forgetSessionProviderKey,
  getProviderKey,
  getProviderKeyStatus,
  getVaultSnapshot,
  getVaultUnlockMethods,
  hasLockedKeys,
  isVaultUnlocked,
  lockSavedKeys,
  lockVault,
  removePassphrase,
  removePasskey,
  resetVault,
  saveProviderKey,
  setActiveAccount,
  setPassphrase,
  setSessionProviderKey,
  unlockWithPasskey,
  unlockWithPassphrase,
  VaultError,
} from './byok-vault';

const BITWARDEN = 'd548826e-79b4-db40-a3d8-11116f7e8349';
const GPM = 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4';

type Mode = 'prf-at-create' | 'prf-on-get' | 'no-prf';
const authenticator = {
  mode: 'prf-at-create' as Mode,
  aaguid: GPM,
  passkeys: new Map<string, { secret: Uint8Array; userId: Uint8Array }>(),
  creates: [] as CredentialCreationOptions[],
  gets: [] as CredentialRequestOptions[],
  forgotten: [] as string[],
  nextError: null as string | null,
};

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const b64url = (bytes: Uint8Array) =>
  b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytesOf = (value: BufferSource) =>
  value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
const prf = async (secret: Uint8Array, salt: BufferSource) => {
  const key = await crypto.subtle.importKey(
    'raw',
    secret as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, salt));
};
const authenticatorData = (aaguid: string) => {
  const data = new Uint8Array(53);
  data.set(
    aaguid
      .replace(/-/g, '')
      .match(/../g)!
      .map((hex) => parseInt(hex, 16)),
    37
  );
  return data.buffer;
};
const takeError = () => {
  const name = authenticator.nextError;
  authenticator.nextError = null;
  if (name) throw new DOMException('Fake authenticator failure', name);
};
const prfSaltOf = (extensions: unknown) =>
  (extensions as { prf: { eval: { first: BufferSource } } }).prf.eval.first;

Object.assign(globalThis, {
  window: { isSecureContext: true, location: { hostname: 'polychat.test' } },
  sessionStorage: (() => {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
      clear: () => items.clear(),
    };
  })(),
  PublicKeyCredential: {
    getClientCapabilities: async () => ({ 'extension:prf': true }),
    signalUnknownCredential: async ({ credentialId }: { credentialId: string }) => {
      authenticator.forgotten.push(credentialId);
    },
  },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    credentials: {
      create: async (options: CredentialCreationOptions) => {
        authenticator.creates.push(options);
        takeError();
        const publicKey = options.publicKey!;
        const id = crypto.getRandomValues(new Uint8Array(16));
        const secret = crypto.getRandomValues(new Uint8Array(32));
        authenticator.passkeys.set(b64(id), { secret, userId: bytesOf(publicKey.user.id) });
        const output =
          authenticator.mode === 'prf-at-create'
            ? await prf(secret, prfSaltOf(publicKey.extensions))
            : null;
        const prfResult =
          authenticator.mode === 'prf-at-create'
            ? { enabled: true, results: { first: output!.buffer } }
            : authenticator.mode === 'prf-on-get'
              ? { enabled: true }
              : undefined;
        return {
          rawId: id.buffer,
          response: {
            getAuthenticatorData: () => authenticatorData(authenticator.aaguid),
            getTransports: () => ['internal'],
          },
          getClientExtensionResults: () => (prfResult ? { prf: prfResult } : {}),
        };
      },
      get: async (options: CredentialRequestOptions) => {
        authenticator.gets.push(options);
        takeError();
        const publicKey = options.publicKey!;
        const match = publicKey.allowCredentials
          ?.map(({ id }) => b64(bytesOf(id)))
          .find((id) => authenticator.passkeys.has(id));
        if (!match) throw new DOMException('No passkey', 'NotAllowedError');
        const { secret } = authenticator.passkeys.get(match)!;
        const output =
          authenticator.mode === 'no-prf'
            ? null
            : await prf(secret, prfSaltOf(publicKey.extensions));
        return {
          rawId: Uint8Array.from(atob(match), (char) => char.charCodeAt(0)).buffer,
          getClientExtensionResults: () =>
            output ? { prf: { results: { first: output.buffer } } } : {},
        };
      },
    },
  },
});

const rejectsWith = async (promise: Promise<unknown>, code: string) => {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof VaultError, `expected a VaultError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
};
const freshAccount = (() => {
  let count = 0;
  return () => {
    count += 1;
    const accountId = `account-${count}`;
    setActiveAccount(accountId);
    return accountId;
  };
})();
/** A connection of its own to the vault, as localForage left it. */
const openVault = async () => {
  const vault = await new Dexie('polychat-secrets').open();
  return vault.table('byok_vault');
};
const storedEnvelope = async (accountId: string) =>
  (await (await openVault()).get(`byok-vault:${accountId}`)) as
    { version: number; passkeys?: { kdf: string }[]; recovery?: unknown } | undefined;

// Every vault from before Dexie is one that localForage made. All of these tests use it.
before(async () => {
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('polychat-secrets', 2);
    request.onupgradeneeded = () => request.result.createObjectStore('byok_vault');
    request.onsuccess = () => resolve(request.result.close());
    request.onerror = reject;
  });
});
after(async () => {
  const [{ version }] = await indexedDB.databases();
  assert.equal(version, 2, 'the vault was upgraded, not opened as it is');
});

beforeEach(() => {
  authenticator.mode = 'prf-at-create';
  authenticator.aaguid = GPM;
  authenticator.creates.length = 0;
  authenticator.gets.length = 0;
  authenticator.forgotten.length = 0;
  authenticator.nextError = null;
});

test('a passkey that returns PRF at registration saves keys with one prompt', async () => {
  const accountId = freshAccount();
  const draft = await draftPasskey(accountId);
  assert.ok(draft.prfOutput);
  await createVault(accountId, 'openai', 'sk-fake', { passkey: await confirmPasskeyDraft(draft) });
  assert.equal(authenticator.creates.length, 1);
  assert.equal(authenticator.gets.length, 0);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-fake');

  lockVault();
  assert.equal(getProviderKey(accountId, 'openai'), undefined);
  await unlockWithPasskey(accountId);
  assert.equal(authenticator.gets.length, 1);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-fake');
  assert.equal((await storedEnvelope(accountId))?.version, 5);
});

test('every registration gets its own user handle, so passkeys never overwrite each other', async () => {
  const accountId = freshAccount();
  await draftPasskey(accountId);
  await draftPasskey(accountId);
  const [first, second] = authenticator.creates.map(({ publicKey }) =>
    b64(bytesOf(publicKey!.user.id))
  );
  assert.notEqual(first, second);
  assert.ok(!authenticator.creates[0].publicKey!.user.name.includes(accountId));
});

test('a manager that answers PRF only on sign-in waits for a second press', async () => {
  const accountId = freshAccount();
  authenticator.mode = 'prf-on-get';
  const draft = await draftPasskey(accountId);
  assert.equal(draft.prfOutput, null);
  assert.equal(authenticator.gets.length, 0, 'no automatic second prompt');

  const ready = await confirmPasskeyDraft(draft);
  assert.equal(authenticator.gets.length, 1);
  await createVault(accountId, 'google', 'g-fake', { passkey: ready });
  lockVault();
  await unlockWithPasskey(accountId);
  assert.equal(getProviderKey(accountId, 'google'), 'g-fake');
});

test('a known no-PRF manager is refused at registration and hidden', async () => {
  const accountId = freshAccount();
  authenticator.mode = 'no-prf';
  authenticator.aaguid = BITWARDEN;
  await assert.rejects(draftPasskey(accountId), (error: unknown) => {
    assert.ok(error instanceof VaultError);
    assert.equal(error.code, 'no-prf');
    assert.equal(error.managerName, 'Bitwarden');
    return true;
  });
  assert.equal(authenticator.forgotten.length, 1);
  assert.equal(authenticator.gets.length, 0);
});

test('a known no-PRF manager that starts reporting PRF gets the confirming prompt', async () => {
  const accountId = freshAccount();
  authenticator.mode = 'prf-on-get';
  authenticator.aaguid = BITWARDEN;
  const draft = await draftPasskey(accountId);
  assert.equal(draft.prfOutput, null);
  assert.equal(authenticator.forgotten.length, 0);
  assert.ok((await confirmPasskeyDraft(draft)).prfOutput);
});

test('an unknown manager without PRF fails the confirming prompt and is hidden', async () => {
  const accountId = freshAccount();
  authenticator.mode = 'no-prf';
  authenticator.aaguid = '00000000-0000-0000-0000-000000000000';
  const draft = await draftPasskey(accountId);
  await rejectsWith(confirmPasskeyDraft(draft), 'no-prf');
  assert.equal(authenticator.forgotten.length, 1);
});

test('cancelling never asks the manager to forget a passkey', async () => {
  const accountId = freshAccount();
  authenticator.nextError = 'NotAllowedError';
  await rejectsWith(draftPasskey(accountId), 'cancelled');

  authenticator.mode = 'prf-on-get';
  const draft = await draftPasskey(accountId);
  authenticator.nextError = 'NotAllowedError';
  await rejectsWith(confirmPasskeyDraft(draft), 'cancelled');
  assert.equal(authenticator.forgotten.length, 0);
});

test('the passphrase path never starts a passkey prompt', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'anthropic', 'a-fake', { passphrase: 'correct horse' });
  lockVault();
  await rejectsWith(unlockWithPassphrase(accountId, 'wrong horse'), 'wrong-passphrase');
  await unlockWithPassphrase(accountId, 'correct horse');
  assert.equal(getProviderKey(accountId, 'anthropic'), 'a-fake');
  assert.equal(authenticator.creates.length + authenticator.gets.length, 0);
});

test('a passkey whose secret changed reports wrong-secret, not a generic failure', async () => {
  const accountId = freshAccount();
  const draft = await confirmPasskeyDraft(await draftPasskey(accountId));
  await createVault(accountId, 'openai', 'sk-fake', { passkey: draft });
  lockVault();
  const entry = authenticator.passkeys.get(b64(draft.credentialId))!;
  entry.secret = crypto.getRandomValues(new Uint8Array(32));
  await rejectsWith(unlockWithPasskey(accountId), 'wrong-secret');
});

test('a cancelled passphrase check leaves the keys locked, even when it was correct', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-fake', { passphrase: 'correct horse' });
  lockVault();
  // Cancelled at the last moment, once the passphrase has already proved correct.
  const check = new AbortController();
  const decrypt = crypto.subtle.decrypt;
  let decrypted = 0;
  crypto.subtle.decrypt = async (...args) => {
    const plaintext = await decrypt.apply(crypto.subtle, args);
    decrypted += 1;
    if (decrypted === 2) check.abort();
    return plaintext;
  };
  try {
    await rejectsWith(unlockWithPassphrase(accountId, 'correct horse', check.signal), 'cancelled');
  } finally {
    crypto.subtle.decrypt = decrypt;
  }
  assert.equal(decrypted, 2);
  assert.equal(getProviderKey(accountId, 'openai'), undefined);
  assert.equal(sessionStorage.getItem(`byok-session:${accountId}`), null);

  await unlockWithPassphrase(accountId, 'correct horse', new AbortController().signal);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-fake');
});

test('a vault always keeps one way to unlock', async () => {
  const accountId = freshAccount();
  const draft = await confirmPasskeyDraft(await draftPasskey(accountId));
  await createVault(accountId, 'openai', 'sk-fake', { passkey: draft });
  const methods = await getVaultUnlockMethods(accountId);
  assert.equal(methods?.passkeys.length, 1);
  assert.equal(methods?.passkeys[0].label, 'Google Password Manager');
  assert.equal(methods?.hasPassphrase, false);

  await rejectsWith(removePasskey(accountId, methods!.passkeys[0].id), 'last-method');

  const second = await confirmPasskeyDraft(await draftPasskey(accountId));
  await addPasskey(accountId, second);
  await removePasskey(accountId, methods!.passkeys[0].id);
  assert.equal((await getVaultUnlockMethods(accountId))?.passkeys.length, 1);
  assert.equal(authenticator.forgotten.length, 1, 'a removed passkey is hidden in the manager');

  const passphraseOnly = freshAccount();
  await createVault(passphraseOnly, 'openai', 'sk-fake', { passphrase: 'pass' });
  await rejectsWith(removePassphrase(passphraseOnly), 'last-method');
});

test('locking clears the tab session, so a reload stays locked', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-fake', {
    passkey: await confirmPasskeyDraft(await draftPasskey(accountId)),
  });
  assert.ok(sessionStorage.getItem(`byok-session:${accountId}`));
  lockVault();
  assert.equal(sessionStorage.getItem(`byok-session:${accountId}`), null);
});

test('removing saved keys hides their passkeys', async () => {
  const accountId = freshAccount();
  const draft = await confirmPasskeyDraft(await draftPasskey(accountId));
  await createVault(accountId, 'openai', 'sk-fake', { passkey: draft });
  await resetVault(accountId);
  assert.deepEqual(authenticator.forgotten, [b64url(draft.credentialId)]);
  assert.equal(await getVaultUnlockMethods(accountId), null);
});

// Older vaults, written the way the previous code wrote them.
const AAD = (accountId: string, purpose: string) =>
  new TextEncoder().encode(`polychat:byok:v3:${purpose}:${accountId}`);
const seal = async (rawKey: CryptoKey, value: Uint8Array, aad: Uint8Array) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad as BufferSource },
      rawKey,
      value as BufferSource
    )
  );
  return { iv: b64(iv), ciphertext: b64(ciphertext) };
};
const aesKey = (raw: Uint8Array) =>
  crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
const legacyVault = async (accountId: string, version: 3 | 4) => {
  const vaultKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('old passphrase'),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const passphraseKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const envelope: Record<string, unknown> = {
    version,
    cipher: {
      name: 'AES-GCM',
      ...(await seal(
        await aesKey(vaultKeyRaw),
        new TextEncoder().encode(JSON.stringify({ openai: 'sk-old' })),
        AAD(accountId, 'payload')
      )),
    },
    recovery: {
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: b64(salt) },
      wrappedVaultKey: await seal(passphraseKey, vaultKeyRaw, AAD(accountId, 'vault-key')),
    },
  };
  if (version === 4) {
    // The old code registered with user.id = accountId and used the PRF output as the key.
    const id = crypto.getRandomValues(new Uint8Array(16));
    const secret = crypto.getRandomValues(new Uint8Array(32));
    authenticator.passkeys.set(b64(id), { secret, userId: new TextEncoder().encode(accountId) });
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    envelope.device = {
      credentialId: b64(id),
      prfSalt: b64(prfSalt),
      wrappedVaultKey: await seal(
        await aesKey(await prf(secret, prfSalt)),
        vaultKeyRaw,
        AAD(accountId, 'vault-key')
      ),
    };
  } else {
    envelope.device = { credentialId: b64(crypto.getRandomValues(new Uint8Array(16))) };
  }
  const vault = await openVault();
  await vault.put(envelope, `byok-vault:${accountId}`);
  await vault.put(['openai'], `byok-meta:${accountId}`);
};

test('a v4 vault unlocks with its passkey and becomes v5 when it next changes', async () => {
  const accountId = freshAccount();
  await legacyVault(accountId, 4);
  await unlockWithPasskey(accountId);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-old');
  assert.equal((await storedEnvelope(accountId))?.version, 4, 'unlocking alone writes nothing');

  await saveProviderKey(accountId, 'google', 'g-new');
  const upgraded = await storedEnvelope(accountId);
  assert.equal(upgraded?.version, 5);
  assert.equal(upgraded?.passkeys?.[0].kdf, 'raw');

  lockVault();
  await unlockWithPassphrase(accountId, 'old passphrase');
  assert.equal(getProviderKey(accountId, 'google'), 'g-new');
  lockVault();
  await unlockWithPasskey(accountId);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-old');
});

test('a v3 vault unlocks with its passphrase alone and can save again', async () => {
  const accountId = freshAccount();
  await legacyVault(accountId, 3);
  assert.deepEqual(await getVaultUnlockMethods(accountId), {
    passkeys: [],
    hasPassphrase: true,
    canRemovePassphrase: false,
  });
  await unlockWithPassphrase(accountId, 'old passphrase');
  assert.equal(authenticator.gets.length, 0);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-old');
  await saveProviderKey(accountId, 'mistral', 'm-new');
  assert.equal((await storedEnvelope(accountId))?.version, 5);
});

test('a vault from before passkeys could hold secrets can add one', async () => {
  const accountId = freshAccount();
  await legacyVault(accountId, 3);
  await unlockWithPassphrase(accountId, 'old passphrase');
  // Nothing was written since the upgrade, so its salt is new on every read.
  await addPasskey(accountId, await confirmPasskeyDraft(await draftPasskey(accountId)));
  lockVault();
  await unlockWithPasskey(accountId);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-old');
});

test('a migrated passkey is not a sure way back in, so the passphrase stays', async () => {
  const accountId = freshAccount();
  await legacyVault(accountId, 4);
  await unlockWithPassphrase(accountId, 'old passphrase');
  const methods = await getVaultUnlockMethods(accountId);
  assert.equal(methods?.canRemovePassphrase, false);
  await rejectsWith(removePassphrase(accountId), 'last-method');

  await addPasskey(accountId, await confirmPasskeyDraft(await draftPasskey(accountId)));
  assert.equal((await getVaultUnlockMethods(accountId))?.canRemovePassphrase, true);
  await removePassphrase(accountId);
  const [migrated, added] = (await getVaultUnlockMethods(accountId))!.passkeys;
  assert.equal(migrated.canRemove, true);
  assert.equal(added.canRemove, false, 'only the migrated passkey would be left');
});

// Locks the vault in the middle of a change: the next time the store reads or writes its keys.
const lockDuring = (step: 'get' | 'put', accountId: string) => {
  const store = IDBObjectStore.prototype as unknown as Record<string, unknown>;
  const original = store[step] as (...args: unknown[]) => unknown;
  store[step] = function (...args: unknown[]) {
    if (args.includes(`byok-vault:${accountId}`)) {
      store[step] = original;
      lockVault();
    }
    return original.apply(this, args);
  };
};

test('locking in the middle of a change keeps the vault intact', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-fake', { passphrase: 'first' });
  // After the change has taken the vault key, before it wraps it with the new passphrase.
  lockDuring('get', accountId);
  await setPassphrase(accountId, 'second');
  await unlockWithPassphrase(accountId, 'second');
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-fake');

  lockDuring('put', accountId);
  await saveProviderKey(accountId, 'google', 'g-fake');
  assert.equal(isVaultUnlocked(accountId), false);
  assert.equal(getProviderKey(accountId, 'google'), undefined, 'locked keys stay out of memory');
  await unlockWithPassphrase(accountId, 'second');
  assert.equal(getProviderKey(accountId, 'google'), 'g-fake');
});

test('changes made together are all kept', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-fake', { passphrase: 'first' });
  await Promise.all([
    setPassphrase(accountId, 'second'),
    saveProviderKey(accountId, 'google', 'g-fake'),
  ]);
  lockVault();
  await unlockWithPassphrase(accountId, 'second');
  assert.equal(getProviderKey(accountId, 'google'), 'g-fake');
});

test('an unlock that finishes after the account changed stays locked', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-fake', { passphrase: 'pass' });
  lockVault();
  const unlocking = unlockWithPassphrase(accountId, 'pass');
  const other = freshAccount();
  await rejectsWith(unlocking, 'locked');
  assert.equal(isVaultUnlocked(accountId), false);
  assert.equal(isVaultUnlocked(other), false);
});

test('a key used for this session stays after unlocking, until it is forgotten', async () => {
  const accountId = freshAccount();
  await createVault(accountId, 'openai', 'sk-saved', { passphrase: 'correct horse' });
  lockVault();
  setSessionProviderKey(accountId, 'openrouter', 'sk-or-session');
  await unlockWithPassphrase(accountId, 'correct horse');
  assert.equal(getProviderKey(accountId, 'openrouter'), 'sk-or-session');
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-saved');

  forgetSessionProviderKey(accountId, 'openrouter');
  assert.equal(getProviderKey(accountId, 'openrouter'), undefined);
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-saved');
});

test('keys used without saving stay through saving the first key, locking and removing saved keys', async () => {
  const accountId = freshAccount();
  lockVault();
  setSessionProviderKey(accountId, 'openrouter', 'sk-or-session');
  await createVault(accountId, 'openai', 'sk-saved', { passphrase: 'correct horse' });
  assert.equal(getProviderKey(accountId, 'openrouter'), 'sk-or-session');

  lockSavedKeys();
  assert.equal(getProviderKey(accountId, 'openai'), undefined);
  assert.equal(getProviderKey(accountId, 'openrouter'), 'sk-or-session');

  await unlockWithPassphrase(accountId, 'correct horse');
  await resetVault(accountId);
  assert.equal(getProviderKey(accountId, 'openrouter'), 'sk-or-session');

  // A full lock, as for another account or Delete everything, forgets them.
  lockVault();
  assert.equal(getProviderKey(accountId, 'openrouter'), undefined);
});

test('saving a key used without saving puts it under the lock', async () => {
  for (const isFirstKey of [true, false]) {
    const accountId = freshAccount();
    lockVault();
    if (!isFirstKey) {
      await createVault(accountId, 'openai', 'sk-saved', { passphrase: 'correct horse' });
    }
    setSessionProviderKey(accountId, 'firecrawl', 'fc-old');
    if (isFirstKey) {
      await createVault(accountId, 'firecrawl', 'fc-new', { passphrase: 'correct horse' });
    } else {
      await saveProviderKey(accountId, 'firecrawl', 'fc-new');
    }
    assert.equal(getProviderKey(accountId, 'firecrawl'), 'fc-new');
    lockSavedKeys();
    assert.equal(getProviderKeyStatus(accountId, 'firecrawl'), 'locked');
  }
});

test('a tool key shares the vault but never counts as a provider', async () => {
  const accountId = freshAccount();
  lockVault();
  // It can be the first key saved.
  await createVault(accountId, 'firecrawl', 'fc-saved', { passphrase: 'correct horse' });
  assert.deepEqual(getVaultSnapshot(accountId).providers, []);

  lockSavedKeys();
  assert.equal(getProviderKeyStatus(accountId, 'firecrawl'), 'locked');
  // Nothing to chat with is locked, so the home page does not offer to unlock provider keys.
  assert.equal(hasLockedKeys(accountId), false);

  await unlockWithPassphrase(accountId, 'correct horse');
  await saveProviderKey(accountId, 'openai', 'sk-saved');
  assert.deepEqual(getVaultSnapshot(accountId).providers, ['openai']);
  lockSavedKeys();
  assert.equal(hasLockedKeys(accountId), true);
  await unlockWithPassphrase(accountId, 'correct horse');
  assert.equal(getProviderKey(accountId, 'firecrawl'), 'fc-saved');
  assert.equal(getProviderKey(accountId, 'openai'), 'sk-saved');
});
