// WebAuthn ceremonies for the BYOK vault. A passkey unlocks the vault only through the PRF
// extension, which turns the passkey into a stable secret on the authenticator. The browser
// always claims PRF support, but many passkey managers never return a result, so every
// ceremony checks the actual result. Nothing here touches storage.

export type VaultErrorCode =
  /** The person cancelled, the prompt timed out, or no matching passkey was found. */
  | 'cancelled'
  /** The passkey manager cannot provide the secret that unlocks keys. */
  | 'no-prf'
  /** Another passkey prompt is still open. */
  | 'busy'
  /** This browser or page cannot use passkeys (no WebAuthn, not HTTPS, or an IP address). */
  | 'unsupported'
  /** The passkey answered, but its secret does not open this vault. */
  | 'wrong-secret'
  | 'wrong-passphrase'
  | 'locked'
  /** Removing this would leave the vault with no way to unlock. */
  | 'last-method'
  | 'failed';

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
    /** The passkey manager's name, when the failure is about a known manager. */
    readonly managerName?: string
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

export interface PasskeyCredential {
  id: Uint8Array;
  transports?: string[];
}

export interface CreatedPasskey {
  credentialId: Uint8Array;
  transports: string[];
  aaguid: string | null;
  /** The PRF output when the manager evaluates it at registration, otherwise null. */
  prfOutput: Uint8Array | null;
}

export const isKnownNoPrfManager = (aaguid: string | null | undefined) =>
  Boolean(aaguid && MANAGERS[aaguid]?.noPrf);

// From the community list at github.com/passkeydeveloper/passkey-authenticator-aaguids, kept
// local because that list stops being served in 2027. Labels are only a convenience: some
// browsers zero the AAGUID, which then reads as a plain "Passkey".
const MANAGERS: Record<string, { name: string; noPrf?: true; fallback?: string }> = {
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': { name: 'Google Password Manager' },
  'adce0002-35bc-c60a-648b-0b25f1f05503': { name: 'Chrome on Mac' },
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': { name: 'iCloud Keychain' },
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': { name: 'iCloud Keychain' },
  '08987058-cadc-4b81-b6e1-30de50dcbe96': { name: 'Windows Hello' },
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': { name: 'Windows Hello' },
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': { name: 'Windows Hello' },
  'd3452668-01fd-4c12-926c-83a4204853aa': { name: 'Microsoft Password Manager' },
  'bada5566-a7aa-401f-bd96-45619a55120d': { name: '1Password' },
  '50726f74-6f6e-5061-7373-50726f746f6e': { name: 'Proton Pass' },
  'f3809540-7f14-49c1-a8b3-8f813b225541': { name: 'Enpass' },
  '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': { name: 'Keeper' },
  '53414d53-554e-4700-0000-000000000000': { name: 'Samsung Pass' },
  'b78a0a55-6ef8-d246-a042-ba0f6d55050c': { name: 'LastPass' },
  // These never return a PRF result (Bitwarden forwards only credProps; checked 2026-12).
  // `fallback` is how its prompt hands over to the device's own passkey (checked 2026-12).
  'd548826e-79b4-db40-a3d8-11116f7e8349': {
    name: 'Bitwarden',
    noPrf: true,
    fallback: 'In Bitwarden, choose "Use your device or hardware key" > "Always for this site".',
  },
  '531126d6-e717-415c-9320-3d9aa6981239': { name: 'Dashlane', noPrf: true },
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': { name: 'NordPass', noPrf: true },
  'fdb141b2-5d84-443e-8a35-4698c205a502': { name: 'KeePassXC', noPrf: true },
};

export const getPasskeyManagerName = (aaguid: string | null | undefined) =>
  (aaguid && MANAGERS[aaguid]?.name) || undefined;

/** Names the passkey manager that can't lock keys, or says so without a name. */
export const unsupportedPasskeyTitle = (managerName?: string) =>
  managerName
    ? `${managerName} passkeys aren't supported yet`
    : "This passkey provider isn't supported yet";
/** How to reach the device's own passkey from a manager that takes over passkey prompts. */
export const getPasskeyFallback = (managerName?: string) =>
  Object.values(MANAGERS).find(({ name }) => name === managerName)?.fallback;

type PrfResults = { enabled?: boolean; results?: { first?: BufferSource } };
type WithExtensions = PublicKeyCredential & {
  getClientExtensionResults?: () => { prf?: PrfResults };
};

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const toBufferSource = (value: Uint8Array) => value as unknown as BufferSource;
const toBytes = (value: BufferSource) =>
  value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
const toBase64Url = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

// authenticatorData: rpIdHash (32) | flags (1) | signCount (4) | AAGUID (16) | ...
const readAaguid = (authenticatorData: ArrayBuffer | undefined) => {
  if (!authenticatorData || authenticatorData.byteLength < 53) return null;
  const hex = Array.from(new Uint8Array(authenticatorData, 37, 16), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  if (/^0+$/.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const toVaultError = (error: unknown, stage: 'create' | 'get') => {
  if (error instanceof VaultError) return error;
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  console.error(`[BYOK vault] WebAuthn ${stage} failed`, {
    name,
    message: error instanceof Error ? error.message : String(error),
  });
  switch (name) {
    case 'NotAllowedError':
    case 'AbortError':
      return new VaultError('cancelled', 'The passkey prompt was closed.');
    case 'SecurityError':
    case 'NotSupportedError':
      return new VaultError('unsupported', 'Passkeys are not available on this page.');
    default:
      return new VaultError('failed', 'The passkey could not be used.');
  }
};

export const isPasskeySupported = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  typeof PublicKeyCredential !== 'undefined' &&
  Boolean(navigator.credentials?.create) &&
  Boolean(navigator.credentials?.get);

/**
 * Whether to offer a passkey at all. Browsers report what they support, not what the chosen
 * passkey manager does, so only an explicit `false` rules PRF out. Registration checks the rest.
 */
export const canOfferPasskey = async () => {
  if (!isPasskeySupported()) return false;
  const getClientCapabilities = (
    PublicKeyCredential as typeof PublicKeyCredential & {
      getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
    }
  ).getClientCapabilities;
  if (!getClientCapabilities) return true;
  try {
    const capabilities = await getClientCapabilities.call(PublicKeyCredential);
    return capabilities['extension:prf'] !== false;
  } catch {
    return true;
  }
};

/**
 * Ask the passkey manager to hide a passkey that cannot unlock keys, so a useless entry does
 * not linger. Only for a passkey that answered without PRF; never after a cancel or timeout,
 * because managers such as Google Password Manager delete the passkey on this signal.
 */
export const forgetPasskey = (credentialId: Uint8Array) => {
  const signal = (
    PublicKeyCredential as typeof PublicKeyCredential & {
      signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
    }
  ).signalUnknownCredential;
  if (!signal) return;
  void signal
    .call(PublicKeyCredential, {
      rpId: window.location.hostname,
      credentialId: toBase64Url(credentialId),
    })
    .catch(() => undefined);
};

// One prompt at a time: a second call while the OS sheet is open fails in every browser, and
// closing the unlock UI must be able to dismiss the sheet.
let pending: AbortController | null = null;
const beginCeremony = () => {
  if (!isPasskeySupported()) {
    throw new VaultError('unsupported', 'Passkeys are not available on this page.');
  }
  if (pending) throw new VaultError('busy', 'A passkey prompt is already open.');
  pending = new AbortController();
  return pending;
};
const endCeremony = (controller: AbortController) => {
  if (pending === controller) pending = null;
};
export const cancelPasskeyPrompt = () => pending?.abort();

export const noPrfError = (managerName?: string) =>
  new VaultError('no-prf', `${unsupportedPasskeyTitle(managerName)}.`, managerName);

export const createPasskey = async (prfSalt: Uint8Array): Promise<CreatedPasskey> => {
  const controller = beginCeremony();
  let credential: WithExtensions;
  try {
    const label = `PolyChat keys (${new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date())})`;
    const created = await navigator.credentials.create({
      signal: controller.signal,
      publicKey: {
        challenge: toBufferSource(randomBytes(32)),
        rp: { name: 'PolyChat', id: window.location.hostname },
        // A fresh handle per passkey. Managers overwrite a passkey that shares the site and
        // handle, so a shared handle let setup on one device break unlock on another.
        user: { id: toBufferSource(randomBytes(16)), name: label, displayName: label },
        // ES256 first; RS256 for Windows Hello on older Windows builds.
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: 120_000,
        extensions: {
          prf: { eval: { first: toBufferSource(prfSalt) } },
          credProps: true,
        } as AuthenticationExtensionsClientInputs,
      },
    });
    if (!created) throw new VaultError('cancelled', 'The passkey prompt was closed.');
    credential = created as WithExtensions;
  } catch (error) {
    throw toVaultError(error, 'create');
  } finally {
    endCeremony(controller);
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const credentialId = new Uint8Array(credential.rawId);
  const aaguid = readAaguid(response.getAuthenticatorData?.());
  const transports = response.getTransports?.() ?? [];
  const prf = credential.getClientExtensionResults?.()?.prf;
  const manager = aaguid ? MANAGERS[aaguid] : undefined;

  if (prf?.results?.first) {
    return { credentialId, transports, aaguid, prfOutput: toBytes(prf.results.first) };
  }
  // Some managers report PRF only after a sign-in, so anything short of a refusal gets one
  // confirming prompt, on its own press. A known manager is refused only while it doesn't say
  // PRF is on, so one that adds support later just works.
  if (prf?.enabled === false || (prf?.enabled !== true && manager?.noPrf)) {
    forgetPasskey(credentialId);
    throw noPrfError(manager?.name);
  }
  return { credentialId, transports, aaguid, prfOutput: null };
};

/**
 * One passkey prompt that accepts any of the vault's passkeys. Returns the passkey that
 * answered and its PRF output, or null output when the manager gave none.
 */
export const getPasskeySecret = async ({
  credentials,
  prfSalt,
}: {
  credentials: PasskeyCredential[];
  prfSalt: Uint8Array;
}) => {
  const controller = beginCeremony();
  let credential: WithExtensions;
  try {
    const result = await navigator.credentials.get({
      signal: controller.signal,
      publicKey: {
        challenge: toBufferSource(randomBytes(32)),
        rpId: window.location.hostname,
        allowCredentials: credentials.map(({ id, transports }) => ({
          id: toBufferSource(id),
          type: 'public-key' as const,
          ...(transports?.length ? { transports: transports as AuthenticatorTransport[] } : {}),
        })),
        userVerification: 'required',
        timeout: 120_000,
        extensions: {
          prf: { eval: { first: toBufferSource(prfSalt) } },
        } as AuthenticationExtensionsClientInputs,
      },
    });
    if (!result) throw new VaultError('cancelled', 'The passkey prompt was closed.');
    credential = result as WithExtensions;
  } catch (error) {
    throw toVaultError(error, 'get');
  } finally {
    endCeremony(controller);
  }

  const output = credential.getClientExtensionResults?.()?.prf?.results?.first;
  return {
    credentialId: new Uint8Array(credential.rawId),
    prfOutput: output ? toBytes(output) : null,
  };
};
