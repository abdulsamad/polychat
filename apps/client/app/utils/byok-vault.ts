import Dexie, { type Table } from 'dexie';

import type { modelProviderType } from 'utils';

import type { StoredKey } from '@/utils/storage-keys';

import {
  createPasskey,
  forgetPasskey,
  getPasskeyManagerName,
  getPasskeySecret,
  noPrfError,
  VaultError,
} from './byok-passkey';

export {
  cancelPasskeyPrompt,
  canOfferPasskey,
  getPasskeyFallback,
  isPasskeySupported,
  unsupportedPasskeyTitle,
  VaultError,
  type VaultErrorCode,
} from './byok-passkey';

export type ByokProvider = modelProviderType;
/** Services models use as tools. Their keys sit in the same vault, but they offer no models. */
export type ToolKeyId = 'firecrawl';
export type VaultKeyId = ByokProvider | ToolKeyId;
export type ProviderKeys = Partial<Record<VaultKeyId, string>>;

const toolKeyIds: ReadonlySet<string> = new Set<ToolKeyId>(['firecrawl']);
export const isToolKey = (id: VaultKeyId): id is ToolKeyId => toolKeyIds.has(id);

type Sealed = { iv: string; ciphertext: string };

interface PasskeyEntry {
  credentialId: string;
  wrappedVaultKey: Sealed;
  /** 'raw' uses the PRF output as the key (vaults set up before v5); 'hkdf' derives it. */
  kdf: 'raw' | 'hkdf';
  transports?: string[];
  aaguid?: string | null;
  createdAt: number;
}

interface PassphraseRecovery {
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  wrappedVaultKey: Sealed;
}

/**
 * Provider keys are encrypted with a random vault key. That key is wrapped once per unlock
 * method: each passkey's PRF secret, and the passphrase if one is set. A vault always keeps at
 * least one method.
 */
interface VaultEnvelope {
  version: 5;
  cipher: { name: 'AES-GCM' } & Sealed;
  /** Shared by every passkey; each passkey's PRF still yields its own secret. */
  prfSalt: string;
  passkeys: PasskeyEntry[];
  recovery?: PassphraseRecovery;
}

// Older shapes, upgraded on read and written as v5 the next time the vault changes.
interface V4Envelope {
  version: 4;
  cipher: { name: 'AES-GCM' } & Sealed;
  device?: { credentialId: string; prfSalt: string; wrappedVaultKey?: Sealed };
  recovery: PassphraseRecovery;
}
interface V3Envelope {
  version: 3;
  cipher: { name: 'AES-GCM' } & Sealed;
  recovery: PassphraseRecovery;
}
type StoredEnvelope = VaultEnvelope | V4Envelope | V3Envelope | { version: 1 | 2 };

export interface VaultPasskey {
  id: string;
  label: string;
  createdAt: number;
  /** False when removing it would leave no sure way to unlock. */
  canRemove: boolean;
}
export interface VaultUnlockMethods {
  passkeys: VaultPasskey[];
  hasPassphrase: boolean;
  canRemovePassphrase: boolean;
}

/** A newly registered passkey, ready to be added to a vault once it has a PRF secret. */
export interface PasskeyDraft {
  credentialId: Uint8Array;
  transports: string[];
  aaguid: string | null;
  prfSalt: Uint8Array;
  /** Null until a confirming prompt, for managers that evaluate PRF only on sign-in. */
  prfOutput: Uint8Array | null;
}
export type ReadyPasskeyDraft = PasskeyDraft & { prfOutput: Uint8Array };

const ITERATIONS = 600_000;
const PASSKEY_WRAP_INFO = new TextEncoder().encode('polychat:byok:v5:passkey-wrap');
// localForage made this database, at version 1 or 2. Declared below those, Dexie opens it as it is:
// from version 1 up it would upgrade it, which a tab with the version before could hold up or miss.
const vaultDatabase = new Dexie('polychat-secrets', {
  cache: 'disabled',
  chromeTransactionDurability: 'strict',
});
vaultDatabase.version(0.1).stores({ byok_vault: '' });
const vaultStore: Table<unknown, StoredKey> = vaultDatabase.table('byok_vault');
const readStored = async <T>(key: StoredKey) => (await vaultStore.get(key)) as T | undefined;
const metadataKey = (accountId: string) => `byok-meta:${accountId}` as const;
const storageKey = (accountId: string) => `byok-vault:${accountId}` as const;
const sessionVaultKey = (accountId: string) => `byok-session:${accountId}`;
// Unchanged since v3 so every older payload and wrapped key still decrypts.
const vaultContext = (accountId: string, purpose: 'payload' | 'vault-key') =>
  new TextEncoder().encode(`polychat:byok:v3:${purpose}:${accountId}`);

let activeAccount: string | null = null;
let activeKey: CryptoKey | null = null;
// Kept while unlocked so a passkey or passphrase can be added without asking again.
let activeKeyRaw: Uint8Array | null = null;
let activeKeys: ProviderKeys = {};
let sessionKeys: ProviderKeys = {};
// Restoring this tab's unlock after a reload. Unlocking clears session keys, so code that adds one
// on page load waits for this first.
let sessionRestore: Promise<void> = Promise.resolve();
const configuredProviders = new Map<string, Set<VaultKeyId>>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());
const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value));
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const toBufferSource = (value: Uint8Array) => value as unknown as BufferSource;
const saveSessionVaultKey = (accountId: string, rawKey: Uint8Array) => {
  try {
    // sessionStorage lasts for this tab, including a reload. The provider keys stay encrypted
    // in IndexedDB. Browsers that restore sessions can keep this across a restart.
    sessionStorage.setItem(sessionVaultKey(accountId), encode(rawKey));
  } catch (error) {
    console.warn('Could not preserve the BYOK session', error);
  }
};
const clearSessionVaultKey = (accountId: string | null) => {
  if (!accountId) return;
  try {
    sessionStorage.removeItem(sessionVaultKey(accountId));
  } catch {
    // sessionStorage may be unavailable in restricted browser contexts.
  }
};

const importAesKey = (rawKey: Uint8Array) =>
  crypto.subtle.importKey('raw', toBufferSource(rawKey), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
const derivePassphraseKey = async (passphrase: string, salt: Uint8Array) => {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBufferSource(salt) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};
const derivePasskeyKey = async (prfOutput: Uint8Array, kdf: PasskeyEntry['kdf']) => {
  if (kdf === 'raw') return importAesKey(prfOutput);
  const material = await crypto.subtle.importKey('raw', toBufferSource(prfOutput), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: PASSKEY_WRAP_INFO },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};
const encrypt = async (
  key: CryptoKey,
  value: Uint8Array,
  accountId: string,
  purpose: 'payload' | 'vault-key'
): Promise<Sealed> => {
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: vaultContext(accountId, purpose) },
    key,
    toBufferSource(value)
  );
  return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
};
const decrypt = async (
  key: CryptoKey,
  value: Sealed,
  accountId: string,
  purpose: 'payload' | 'vault-key'
) =>
  new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(value.iv), additionalData: vaultContext(accountId, purpose) },
      key,
      decode(value.ciphertext)
    )
  );

const upgradeEnvelope = (stored: StoredEnvelope): VaultEnvelope => {
  switch (stored.version) {
    case 5:
      return stored;
    case 4: {
      const { device } = stored;
      return {
        version: 5,
        cipher: stored.cipher,
        prfSalt: device?.prfSalt ?? encode(randomBytes(32)),
        passkeys: device?.wrappedVaultKey
          ? [
              {
                credentialId: device.credentialId,
                wrappedVaultKey: device.wrappedVaultKey,
                kdf: 'raw',
                createdAt: 0,
              },
            ]
          : [],
        recovery: stored.recovery,
      };
    }
    case 3:
      // v3 passkeys only gated the passphrase and held no secret, so only the passphrase
      // carries over.
      return {
        version: 5,
        cipher: stored.cipher,
        prfSalt: encode(randomBytes(32)),
        passkeys: [],
        recovery: stored.recovery,
      };
    default:
      throw new VaultError(
        'failed',
        'These saved keys are from an older version. Remove them and add your keys again.'
      );
  }
};
const readEnvelope = async (accountId: string) => {
  const stored = await readStored<StoredEnvelope>(storageKey(accountId));
  return stored ? upgradeEnvelope(stored) : null;
};
const requireEnvelope = async (accountId: string) => {
  const envelope = await readEnvelope(accountId);
  if (!envelope) throw new VaultError('locked', 'No saved keys exist.');
  return envelope;
};
const writeEnvelope = (accountId: string, envelope: VaultEnvelope) =>
  vaultStore.put(envelope, storageKey(accountId));
// Changes read the envelope, await crypto, then write it back. Running them one at a time keeps
// one change from writing over another's.
let lastChange: Promise<unknown> = Promise.resolve();
const inOrder = <T>(change: () => Promise<T>): Promise<T> => {
  const next = lastChange.then(change, change);
  lastChange = next.catch(() => undefined);
  return next;
};
const requireUnlocked = (accountId: string) => {
  if (activeAccount !== accountId || !activeKey || !activeKeyRaw) {
    throw new VaultError('locked', 'Unlock your keys first.');
  }
  // A copy: locking zeroes the shared buffer, which must not reach a change still in progress.
  return { key: activeKey, raw: activeKeyRaw.slice() };
};
// Passkeys from before v5 were registered with the account id as their user handle, so a later
// setup for the same account in the same manager may have replaced them. Only the passphrase or
// a passkey added since is a sure way back in.
const keepsSureMethod = (passkeys: PasskeyEntry[], recovery?: PassphraseRecovery) =>
  Boolean(recovery) || passkeys.some(({ kdf }) => kdf === 'hkdf');

const activate = async (
  accountId: string,
  envelope: VaultEnvelope,
  vaultKeyRaw: Uint8Array,
  signal?: AbortSignal
) => {
  const vaultKey = await importAesKey(vaultKeyRaw);
  const plaintext = await decrypt(vaultKey, envelope.cipher, accountId, 'payload');
  const keys: unknown = JSON.parse(new TextDecoder().decode(plaintext));
  if (!keys || typeof keys !== 'object') throw new VaultError('failed', 'Saved keys are damaged.');
  // The account changed while this was decrypting; the new account starts locked.
  if (activeAccount !== accountId) {
    throw new VaultError('locked', 'The account changed. Unlock again.');
  }
  if (signal?.aborted) throw new VaultError('cancelled', 'The unlock was cancelled.');
  activeAccount = accountId;
  activeKey = vaultKey;
  activeKeyRaw = vaultKeyRaw;
  activeKeys = keys as ProviderKeys;
  // Keys added for this session stay: they belong to this same account, checked above.
  saveSessionVaultKey(accountId, vaultKeyRaw);
  notify();
};
const sealPasskey = async (
  accountId: string,
  vaultKeyRaw: Uint8Array,
  draft: ReadyPasskeyDraft
): Promise<PasskeyEntry> => ({
  credentialId: encode(draft.credentialId),
  wrappedVaultKey: await encrypt(
    await derivePasskeyKey(draft.prfOutput, 'hkdf'),
    vaultKeyRaw,
    accountId,
    'vault-key'
  ),
  kdf: 'hkdf',
  transports: draft.transports,
  aaguid: draft.aaguid,
  createdAt: Date.now(),
});
const sealPassphrase = async (
  accountId: string,
  vaultKeyRaw: Uint8Array,
  passphrase: string
): Promise<PassphraseRecovery> => {
  const salt = randomBytes(16);
  return {
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: encode(salt) },
    wrappedVaultKey: await encrypt(
      await derivePassphraseKey(passphrase, salt),
      vaultKeyRaw,
      accountId,
      'vault-key'
    ),
  };
};
const saveKeys = async (accountId: string, envelope: VaultEnvelope, keys: ProviderKeys) => {
  const { key } = requireUnlocked(accountId);
  const cipher = await encrypt(
    key,
    new TextEncoder().encode(JSON.stringify(keys)),
    accountId,
    'payload'
  );
  await writeEnvelope(accountId, { ...envelope, cipher: { name: 'AES-GCM', ...cipher } });
  configuredProviders.set(accountId, new Set(Object.keys(keys) as VaultKeyId[]));
  await vaultStore.put(Object.keys(keys), metadataKey(accountId));
  // Locked while saving: the keys are saved, but stay out of memory.
  if (activeKey === key) activeKeys = keys;
  notify();
};

export const subscribeVault = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const restoreSessionVault = async (accountId: string) => {
  let storedKey: string | null = null;
  try {
    storedKey = sessionStorage.getItem(sessionVaultKey(accountId));
  } catch {
    return;
  }
  if (!storedKey) return;

  try {
    const envelope = await requireEnvelope(accountId);
    await activate(accountId, envelope, decode(storedKey));
  } catch {
    clearSessionVaultKey(accountId);
  }
};
export const setActiveAccount = (accountId: string | null) => {
  if (activeAccount === accountId) return;
  lockVault();
  activeAccount = accountId;
  if (accountId) {
    void readStored<VaultKeyId[]>(metadataKey(accountId)).then((providers) => {
      configuredProviders.set(accountId, new Set(providers || []));
      notify();
    });
    sessionRestore = restoreSessionVault(accountId);
  }
  notify();
};
/** Settles once this tab has restored the unlock it had before a reload, or found none. */
export const whenSessionRestored = () => sessionRestore;
/** Locks the saved keys in this tab, including across a reload. Keys used without saving stay. */
export const lockSavedKeys = () => {
  clearSessionVaultKey(activeAccount);
  activeKeyRaw?.fill(0);
  activeKey = null;
  activeKeyRaw = null;
  activeKeys = {};
  notify();
};
/** Locks the saved keys and forgets the ones used without saving: for another account or a reset. */
export const lockVault = () => {
  sessionKeys = {};
  lockSavedKeys();
};
export const hasVault = async (accountId: string) => {
  const exists = Boolean(await readStored<StoredEnvelope>(storageKey(accountId)));
  if (exists && !configuredProviders.has(accountId)) {
    const providers = await readStored<VaultKeyId[]>(metadataKey(accountId));
    configuredProviders.set(accountId, new Set(providers || []));
  }
  return exists;
};
export const isVaultUnlocked = (accountId: string) =>
  activeAccount === accountId && activeKey !== null;
/** Provider keys are saved for this account but still locked in this tab. */
export const hasLockedKeys = (accountId: string) =>
  !isVaultUnlocked(accountId) &&
  [...(configuredProviders.get(accountId) ?? [])].some((id) => !isToolKey(id));
/** How this vault can be unlocked, or null when there is no vault. */
export const getVaultUnlockMethods = async (
  accountId: string
): Promise<VaultUnlockMethods | null> => {
  let envelope: VaultEnvelope | null;
  try {
    envelope = await readEnvelope(accountId);
  } catch {
    // An unsupported old vault can only be removed.
    return { passkeys: [], hasPassphrase: false, canRemovePassphrase: false };
  }
  if (!envelope) {
    // Removed elsewhere, such as another tab: nothing is saved for this account any more.
    if (configuredProviders.get(accountId)?.size) {
      configuredProviders.set(accountId, new Set());
      notify();
    }
    return null;
  }
  const { passkeys, recovery } = envelope;
  return {
    passkeys: passkeys.map((entry) => ({
      id: entry.credentialId,
      label: getPasskeyManagerName(entry.aaguid) ?? 'Passkey',
      createdAt: entry.createdAt,
      canRemove: keepsSureMethod(
        passkeys.filter((other) => other !== entry),
        recovery
      ),
    })),
    hasPassphrase: Boolean(recovery),
    canRemovePassphrase: Boolean(recovery) && keepsSureMethod(passkeys),
  };
};

/**
 * Registers a passkey for this account's vault, or for a vault about to be created. When the
 * manager returns no PRF secret yet, call `confirmPasskeyDraft` from a separate press.
 */
export const draftPasskey = async (accountId: string): Promise<PasskeyDraft> => {
  const envelope = await readEnvelope(accountId).catch(() => null);
  const prfSalt = envelope ? decode(envelope.prfSalt) : randomBytes(32);
  const created = await createPasskey(prfSalt);
  return { ...created, prfSalt };
};
/** The confirming prompt for a passkey whose manager evaluates PRF only on sign-in. */
export const confirmPasskeyDraft = async (draft: PasskeyDraft): Promise<ReadyPasskeyDraft> => {
  if (draft.prfOutput) return { ...draft, prfOutput: draft.prfOutput };
  const { prfOutput } = await getPasskeySecret({
    credentials: [{ id: draft.credentialId, transports: draft.transports }],
    prfSalt: draft.prfSalt,
  });
  if (!prfOutput) {
    // It answered without a secret, so it can never unlock keys: hide it in the manager.
    forgetPasskey(draft.credentialId);
    throw noPrfError(getPasskeyManagerName(draft.aaguid));
  }
  return { ...draft, prfOutput };
};

export const createVault = async (
  accountId: string,
  provider: VaultKeyId,
  value: string,
  unlock: { passphrase: string } | { passkey: ReadyPasskeyDraft }
) => {
  if (!value.trim()) throw new VaultError('failed', 'API key is required');
  if ('passphrase' in unlock && !unlock.passphrase) {
    throw new VaultError('failed', 'Enter a passphrase.');
  }
  await inOrder(async () => {
    const vaultKeyRaw = randomBytes(32);
    const vaultKey = await importAesKey(vaultKeyRaw);
    const keys = { [provider]: value.trim() } satisfies ProviderKeys;
    const cipher = await encrypt(
      vaultKey,
      new TextEncoder().encode(JSON.stringify(keys)),
      accountId,
      'payload'
    );
    const envelope: VaultEnvelope =
      'passkey' in unlock
        ? {
            version: 5,
            cipher: { name: 'AES-GCM', ...cipher },
            prfSalt: encode(unlock.passkey.prfSalt),
            passkeys: [await sealPasskey(accountId, vaultKeyRaw, unlock.passkey)],
          }
        : {
            version: 5,
            cipher: { name: 'AES-GCM', ...cipher },
            prfSalt: encode(randomBytes(32)),
            passkeys: [],
            recovery: await sealPassphrase(accountId, vaultKeyRaw, unlock.passphrase),
          };
    await writeEnvelope(accountId, envelope);
    configuredProviders.set(accountId, new Set(Object.keys(keys) as VaultKeyId[]));
    await vaultStore.put(Object.keys(keys), metadataKey(accountId));
    // Keys used without saving stay when they belong to this account, as on unlock.
    if (activeAccount !== accountId) sessionKeys = {};
    delete sessionKeys[provider];
    activeAccount = accountId;
    activeKey = vaultKey;
    activeKeyRaw = vaultKeyRaw;
    activeKeys = keys;
    saveSessionVaultKey(accountId, vaultKeyRaw);
    notify();
  });
};

/** One passkey prompt, accepting any passkey saved for this vault. Never asks for a passphrase. */
export const unlockWithPasskey = async (accountId: string) => {
  const envelope = await requireEnvelope(accountId);
  if (!envelope.passkeys.length) throw noPrfError();
  const { credentialId, prfOutput } = await getPasskeySecret({
    credentials: envelope.passkeys.map((entry) => ({
      id: decode(entry.credentialId),
      transports: entry.transports,
    })),
    prfSalt: decode(envelope.prfSalt),
  });
  const answered = encode(credentialId);
  const entry = envelope.passkeys.find(({ credentialId: id }) => id === answered);
  if (!entry) throw new VaultError('wrong-secret', "Your passkey couldn't unlock your keys.");
  if (!prfOutput) throw noPrfError(getPasskeyManagerName(entry.aaguid));
  let vaultKeyRaw: Uint8Array;
  try {
    vaultKeyRaw = await decrypt(
      await derivePasskeyKey(prfOutput, entry.kdf),
      entry.wrappedVaultKey,
      accountId,
      'vault-key'
    );
  } catch {
    throw new VaultError('wrong-secret', "Your passkey couldn't unlock your keys.");
  }
  await activate(accountId, envelope, vaultKeyRaw);
};
/**
 * Unlocks with the backup passphrase. Never starts a passkey prompt. Once `signal` is aborted,
 * a check still running leaves the keys locked, even when the passphrase is correct.
 */
export const unlockWithPassphrase = async (
  accountId: string,
  passphrase: string,
  signal?: AbortSignal
) => {
  const envelope = await requireEnvelope(accountId);
  if (!envelope.recovery) throw new VaultError('failed', 'No passphrase is set for these keys.');
  let vaultKeyRaw: Uint8Array;
  try {
    vaultKeyRaw = await decrypt(
      await derivePassphraseKey(passphrase, decode(envelope.recovery.kdf.salt)),
      envelope.recovery.wrappedVaultKey,
      accountId,
      'vault-key'
    );
  } catch {
    throw new VaultError('wrong-passphrase', 'Incorrect passphrase.');
  }
  await activate(accountId, envelope, vaultKeyRaw, signal);
};

/** Adds another passkey to the unlocked vault. */
export const addPasskey = (accountId: string, draft: ReadyPasskeyDraft) =>
  inOrder(async () => {
    const { raw } = requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    const prfSalt = encode(draft.prfSalt);
    // Passkeys share the vault's salt, so a draft registered against another could never
    // unlock it. With no passkeys yet the salt is unused (an older vault gets a new one on
    // every read), and the vault takes the draft's.
    if (envelope.passkeys.length && prfSalt !== envelope.prfSalt) {
      throw new VaultError('failed', 'Set up the passkey again.');
    }
    const entry = await sealPasskey(accountId, raw, draft);
    await writeEnvelope(accountId, {
      ...envelope,
      prfSalt,
      passkeys: [...envelope.passkeys, entry],
    });
    notify();
  });
export const removePasskey = (accountId: string, credentialId: string) =>
  inOrder(async () => {
    requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    const passkeys = envelope.passkeys.filter((entry) => entry.credentialId !== credentialId);
    if (!keepsSureMethod(passkeys, envelope.recovery)) {
      throw new VaultError('last-method', 'Add another way to unlock first.');
    }
    await writeEnvelope(accountId, { ...envelope, passkeys });
    forgetPasskey(decode(credentialId));
    notify();
  });
/** Adds or changes the backup passphrase. */
export const setPassphrase = async (accountId: string, passphrase: string) => {
  if (!passphrase) throw new VaultError('failed', 'Enter a passphrase.');
  await inOrder(async () => {
    const { raw } = requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    await writeEnvelope(accountId, {
      ...envelope,
      recovery: await sealPassphrase(accountId, raw, passphrase),
    });
    notify();
  });
};
export const removePassphrase = (accountId: string) =>
  inOrder(async () => {
    requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    if (!keepsSureMethod(envelope.passkeys)) {
      throw new VaultError('last-method', 'Add a passkey before removing the passphrase.');
    }
    const next = { ...envelope };
    delete next.recovery;
    await writeEnvelope(accountId, next);
    notify();
  });

export const saveProviderKey = async (accountId: string, provider: VaultKeyId, value: string) => {
  if (!value.trim()) throw new VaultError('failed', 'API key is required');
  await inOrder(async () => {
    requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    await saveKeys(accountId, envelope, { ...activeKeys, [provider]: value.trim() });
    // The saved key replaces one used without saving, which would outlive locking and be used
    // ahead of it.
    forgetSessionProviderKey(accountId, provider);
  });
};
export const removeProviderKey = (accountId: string, provider: VaultKeyId) =>
  inOrder(async () => {
    requireUnlocked(accountId);
    const envelope = await requireEnvelope(accountId);
    const nextKeys = { ...activeKeys };
    delete nextKeys[provider];
    delete sessionKeys[provider];
    await saveKeys(accountId, envelope, nextKeys);
  });
export const setSessionProviderKey = (accountId: string, provider: VaultKeyId, value: string) => {
  if (activeAccount !== accountId) {
    lockVault();
    activeAccount = accountId;
  }
  sessionKeys = { ...sessionKeys, [provider]: value.trim() };
  notify();
};
/** Stops using a key added for this session. Saved keys are untouched. */
export const forgetSessionProviderKey = (accountId: string, provider: VaultKeyId) => {
  if (activeAccount !== accountId || !sessionKeys[provider]) return;
  const { [provider]: _forgotten, ...rest } = sessionKeys;
  sessionKeys = rest;
  notify();
};
export const getProviderKey = (accountId: string, provider: VaultKeyId) =>
  activeAccount === accountId ? sessionKeys[provider] || activeKeys[provider] : undefined;
export const isProviderConfigured = async (accountId: string, provider: VaultKeyId) => {
  if (!configuredProviders.has(accountId)) {
    const providers = await readStored<VaultKeyId[]>(metadataKey(accountId));
    configuredProviders.set(accountId, new Set(providers || []));
  }
  return configuredProviders.get(accountId)?.has(provider) ?? false;
};
export const isProviderConfiguredSync = (accountId: string, provider: VaultKeyId) =>
  configuredProviders.get(accountId)?.has(provider) ?? false;
/** Until then, a key that is only locked looks missing. */
export const areSavedKeysKnown = (accountId: string) => configuredProviders.has(accountId);
export type ProviderKeyStatus = 'ready' | 'locked' | 'missing';
/** Ready to use now, saved in a vault that is still locked, or never added. */
export const getProviderKeyStatus = (accountId: string, provider: VaultKeyId): ProviderKeyStatus =>
  getProviderKey(accountId, provider)
    ? 'ready'
    : isProviderConfiguredSync(accountId, provider) && !isVaultUnlocked(accountId)
      ? 'locked'
      : 'missing';
export const getVaultSnapshot = (accountId: string) => ({
  hasVault: activeAccount === accountId,
  unlocked: isVaultUnlocked(accountId),
  providers:
    activeAccount === accountId
      ? (Object.keys({ ...activeKeys, ...sessionKeys }) as VaultKeyId[]).filter(
          (id): id is ByokProvider => !isToolKey(id)
        )
      : [],
});
/** Deletes the saved keys and hides their passkeys, which can no longer unlock anything. */
export const resetVault = (accountId: string) =>
  inOrder(async () => {
    const envelope = await readEnvelope(accountId).catch(() => null);
    await vaultStore.delete(storageKey(accountId));
    await vaultStore.delete(metadataKey(accountId));
    configuredProviders.set(accountId, new Set());
    envelope?.passkeys.forEach((entry) => forgetPasskey(decode(entry.credentialId)));
    if (activeAccount === accountId) lockSavedKeys();
  });
