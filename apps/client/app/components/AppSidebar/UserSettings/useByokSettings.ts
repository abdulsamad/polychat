import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useAtom, useSetAtom } from 'jotai';
import { toast } from 'sonner';

import { focusOnceOpen } from '@/utils/focus-once-open';
import {
  addPasskey,
  canOfferPasskey,
  confirmPasskeyDraft,
  createVault,
  draftPasskey,
  forgetSessionProviderKey,
  getProviderKey,
  getVaultSnapshot,
  getVaultUnlockMethods,
  hasVault,
  isProviderConfigured,
  isProviderConfiguredSync,
  isToolKey,
  isVaultUnlocked,
  lockSavedKeys,
  removePassphrase,
  removePasskey,
  removeProviderKey,
  resetVault,
  saveProviderKey,
  setPassphrase as savePassphrase,
  setSessionProviderKey,
  subscribeVault,
  VaultError,
  type ByokProvider,
  type PasskeyDraft,
  type VaultKeyId,
  type VaultUnlockMethods,
} from '@/utils/byok-vault';
import { byokHintAtom, byokProviderRequestAtom } from '@/store';
import { hasOllamaModels, isProviderKeyRejected } from '@/hooks/useByokModelAvailability';
import {
  DEFAULT_OLLAMA_URL,
  getOllamaOriginsCommand,
  normalizeOllamaUrl,
  pingOllama,
} from '@/utils/ollama';
import { isFirecrawlKeyRejected } from '@/utils/firecrawl-account';
import { markStartedToastAsSeen } from '@/utils/storage';
import { startOpenRouterSignIn } from '@/utils/openrouter-auth';
import { byokProviders, type ConfirmState } from '@/components/AppSidebar/UserSettings/shared';

interface UseByokSettingsOptions {
  open: boolean;
  accountId: string;
  confirm: ConfirmState;
  /** Says in the footer of Settings what was done. */
  onDone: (text: string) => void;
}

/**
 * Where saving with, or adding, a passkey stands. `confirm` holds a passkey whose manager
 * returns its secret only on sign-in, waiting for a second press. `forVault` says what it is
 * for: the first saved key, or another way to unlock existing saved keys.
 */
export type PasskeyStep =
  | { status: 'idle' }
  | { status: 'pending'; forVault: 'new' | 'existing' }
  | { status: 'confirm'; forVault: 'new' | 'existing'; draft: PasskeyDraft };

/**
 * Which key a save is for: the one typed in the field, or one already in use without being saved
 * (OpenRouter's from signing in, or a key used without saving). 'tool' is the Firecrawl key typed
 * in the Tools section.
 */
export type KeySource = 'field' | 'connected' | 'tool';

interface KeyToSave {
  provider: VaultKeyId;
  value: string;
}

/** Where focus goes once a change has rendered. */
type FocusTarget =
  'card' | 'undo' | 'field' | 'tool-field' | 'passphrase' | 'first-key' | VaultKeyId;

const untilReload = 'Works until you reload or close this tab.';
const keyLabel = (id: VaultKeyId) =>
  id === 'firecrawl'
    ? 'Firecrawl'
    : (byokProviders.find((item) => item.id === id)?.label ?? 'Provider');

/** What the provider said about a key just added, shown with the key list. */
export interface KeyNotice {
  provider: VaultKeyId;
  tone: 'warning' | 'success';
  title: string;
  description: string;
}

/** A notice when the provider turns a pasted key down. Runs after saving, so nothing waits on it. */
const checkPastedKey = async (
  { provider, value }: KeyToSave,
  persistent: boolean
): Promise<KeyNotice | null> =>
  (await (isToolKey(provider)
    ? isFirecrawlKeyRejected(value)
    : isProviderKeyRejected(provider, value)))
    ? {
        provider,
        tone: 'warning',
        title: `${keyLabel(provider)} didn't accept this key`,
        // A saved tool key hides its field until Replace is pressed.
        description:
          persistent && isToolKey(provider)
            ? 'Press Replace and paste the full key again.'
            : 'Check that it was copied in full, then add it again.',
      }
    : null;

/** Says whether Ollama answers at this URL and has a model to chat with. */
const checkOllama = async (url: string, persistent: boolean): Promise<KeyNotice> => {
  const version = await pingOllama(url);
  if (!version) {
    const command = getOllamaOriginsCommand();
    return {
      provider: 'ollama',
      tone: 'warning',
      title: `Ollama didn't answer at ${url}`,
      description: command
        ? `Check that it is running and started with ${command}`
        : 'Check that Ollama is running.',
    };
  }
  if ((await hasOllamaModels(url)) === false) {
    return {
      provider: 'ollama',
      tone: 'warning',
      title: `Connected to Ollama ${version}, but it has no models yet`,
      description: 'Pull one first, for example: ollama pull llama3.2',
    };
  }
  return {
    provider: 'ollama',
    tone: 'success',
    title: `Connected to Ollama ${version}`,
    description: persistent ? 'Saved on this device.' : untilReload,
  };
};

/** A setup message, or a passkey whose manager can't lock keys, shown with the way forward. */
export type SetupProblem = string | { kind: 'unsupported-passkey'; managerName?: string };

/** What a failed passkey setup says. */
const describeSetupError = (error: unknown): SetupProblem => {
  if (!(error instanceof VaultError)) return 'The passkey could not be set up.';
  switch (error.code) {
    case 'cancelled':
      return "Setup didn't finish. Nothing was saved.";
    case 'unsupported':
      return "Passkeys aren't available on this page.";
    case 'no-prf':
      return { kind: 'unsupported-passkey', managerName: error.managerName };
    default:
      return error.message;
  }
};

export const useByokSettings = ({ open, accountId, confirm, onDone }: UseByokSettingsOptions) => {
  const [vaultExists, setVaultExists] = useState(false);
  // A check that answers while Settings is open shows with the keys, since a toast would sit
  // over the dialog; one that answers after it closed is a toast.
  const [keyNotice, setKeyNotice] = useState<KeyNotice | null>(null);
  const isOpenRef = useRef(open);
  isOpenRef.current = open;
  const done = (text: string) => (isOpenRef.current ? onDone(text) : toast.success(text));
  const report = (notice: KeyNotice | null) => {
    if (!notice) return;
    if (isOpenRef.current) {
      setKeyNotice(notice);
      return;
    }
    const show = notice.tone === 'success' ? toast.success : toast.warning;
    show(notice.title, { description: notice.description });
  };
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [unlockMethods, setUnlockMethods] = useState<VaultUnlockMethods | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showConfirmPassphrase, setShowConfirmPassphrase] = useState(false);
  // The passphrase fields: for the first saved key, or to add or change the backup.
  const [passphraseFormFor, setPassphraseFormFor] = useState<'new' | 'existing' | null>(null);
  const [isSavingPassphrase, setIsSavingPassphrase] = useState(false);
  const [provider, setProvider] = useState<ByokProvider>('google');
  const [apiKey, setApiKey] = useState('');
  const [toolKey, setToolKey] = useState('');
  const [isFirecrawlSaved, setIsFirecrawlSaved] = useState(false);
  // The key field, shown again while a saved Firecrawl key is being replaced.
  const [isReplacingToolKey, setIsReplacingToolKey] = useState(false);
  const [passkeyOffered, setPasskeyOffered] = useState(false);
  const [passkeyStep, setPasskeyStep] = useState<PasskeyStep>({ status: 'idle' });
  const [setupError, setSetupError] = useState<SetupProblem | null>(null);
  const [configuredProviderIds, setConfiguredProviderIds] = useState<ByokProvider[]>([]);
  const [isConnectingOpenRouter, setIsConnectingOpenRouter] = useState(false);
  // The key that the passphrase form or the passkey prompt in progress saves.
  const [saveSource, setSaveSource] = useState<KeySource>('field');
  // The OpenRouter key usable now: saved and unlocked, or connected for this session.
  const openRouterKey = useSyncExternalStore(
    subscribeVault,
    () => getProviderKey(accountId, 'openrouter') ?? '',
    () => ''
  );
  const isFirecrawlUsable = useSyncExternalStore(
    subscribeVault,
    () => Boolean(getProviderKey(accountId, 'firecrawl')),
    () => false
  );
  // Providers with a key usable now, saved or not; joined so the snapshot stays stable.
  const usableProviders = useSyncExternalStore(
    subscribeVault,
    () => getVaultSnapshot(accountId).providers.sort().join(','),
    () => ''
  );
  // Keys used without saving, listed with the saved ones. OpenRouter's has its own card.
  const sessionProviderIds = (
    usableProviders ? (usableProviders.split(',') as ByokProvider[]) : []
  ).filter((id) => id !== 'openrouter' && !configuredProviderIds.includes(id));
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  // The connected OpenRouter card, which takes focus on the way back from signing in.
  const connectedCardRef = useRef<HTMLDivElement>(null);
  const connectOpenRouterRef = useRef<HTMLButtonElement>(null);
  // The lists of added keys; each row is found by its data-provider.
  const keyListRef = useRef<HTMLDivElement>(null);
  const toolListRef = useRef<HTMLDivElement>(null);
  const toolKeyInputRef = useRef<HTMLInputElement>(null);
  // Saving or removing a key removes the pressed button, so focus moves to what replaced it.
  const pendingFocus = useRef<FocusTarget | null>(null);
  // A key used without saving that was just removed. Settings offers Undo in its place: a toast
  // can't, since the open dialog makes everything outside it inert.
  const [removedKey, setRemovedKey] = useState<KeyToSave | null>(null);
  const changePassphraseRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const [requestedProvider, setRequestedProvider] = useAtom(byokProviderRequestAtom);
  const setByokHint = useSetAtom(byokHintAtom);

  const refreshVault = async () => {
    setVaultExists(await hasVault(accountId));
    setVaultUnlocked(isVaultUnlocked(accountId));
    setUnlockMethods(await getVaultUnlockMethods(accountId));
    const configured = await Promise.all(
      byokProviders.map(async ({ id }) => ((await isProviderConfigured(accountId, id)) ? id : null))
    );
    setIsFirecrawlSaved(await isProviderConfigured(accountId, 'firecrawl'));
    setConfiguredProviderIds(configured.filter((id): id is ByokProvider => id !== null));
  };

  useEffect(() => {
    if (!open) return;
    void refreshVault();
    return subscribeVault(() => void refreshVault());
  }, [accountId, open]);

  useEffect(() => {
    if (!open) return;
    void canOfferPasskey().then(setPasskeyOffered);
  }, [open]);

  // Closing Settings drops a half-finished setup, so it never resumes out of context.
  useEffect(() => {
    if (open) return;
    setPasskeyStep({ status: 'idle' });
    setPassphraseFormFor(null);
    setSetupError(null);
    setRemovedKey(null);
    setKeyNotice(null);
    setIsReplacingToolKey(false);
    pendingFocus.current = null;
  }, [open]);

  // A removed key, or what a provider said about a key, belongs to the account it was about.
  useEffect(() => {
    setRemovedKey(null);
    setKeyNotice(null);
  }, [accountId]);

  const movePendingFocus = () => {
    const target = pendingFocus.current;
    if (!target) return;
    const findKey = (id?: VaultKeyId) => {
      const selector = id ? `[data-provider="${id}"]` : '[data-provider]';
      const lists = id ? [isToolKey(id) ? toolListRef : keyListRef] : [keyListRef, toolListRef];
      return lists
        .map((list) => list.current?.querySelector<HTMLElement>(selector))
        .find((row) => row);
    };
    const places = {
      undo: undoRef,
      card: connectedCardRef,
      field: apiKeyInputRef,
      'tool-field': toolKeyInputRef,
      passphrase: changePassphraseRef,
    };
    const element =
      target in places
        ? places[target as keyof typeof places].current
        : findKey(target === 'first-key' ? undefined : (target as VaultKeyId));
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  };

  // Runs after the change that removed the pressed button has rendered its replacement.
  useEffect(movePendingFocus, [
    configuredProviderIds,
    usableProviders,
    openRouterKey,
    isFirecrawlSaved,
    isFirecrawlUsable,
    isReplacingToolKey,
    removedKey,
  ]);

  // Not for a key's row, which is drawn again once the key is known to be saved.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === 'passphrase' || target === 'card' || target?.endsWith('field')) {
      movePendingFocus();
    }
  }, [passphraseFormFor, unlockMethods]);

  const pickProvider = (next: ByokProvider) => {
    // Ollama's field shows its text, which must never be a key typed for another provider.
    if ((next === 'ollama') !== (provider === 'ollama')) setApiKey('');
    setProvider(next);
  };

  // Arriving from a model picker's provider row: pick that provider and ready its key field.
  useEffect(() => {
    if (!open || !requestedProvider) return;
    setRequestedProvider(null);
    // Not cancelled on cleanup: clearing the request above re-runs this effect, and the frame
    // must outlive that. After the dialog's own first focus, so this target keeps it.
    const focusLater = (target: RefObject<HTMLElement | null>) =>
      requestAnimationFrame(() => focusOnceOpen(target.current, { preventScroll: true }));
    if (requestedProvider === 'any') {
      focusLater(apiKeyInputRef);
      return;
    }
    if (isProviderConfiguredSync(accountId, requestedProvider)) return;
    // Back from connecting OpenRouter: its card takes focus, so its status is read out first.
    // Not connected yet, OpenRouter's one-step Connect comes before its key field.
    const isConnected = Boolean(getProviderKey(accountId, requestedProvider));
    const target = isConnected
      ? connectedCardRef
      : requestedProvider === 'openrouter'
        ? connectOpenRouterRef
        : apiKeyInputRef;

    // OpenRouter's Connect needs no key, so the field keeps its provider.
    if (!isConnected && requestedProvider !== 'openrouter') {
      setProvider(requestedProvider);
      setApiKey('');
    }
    focusLater(target);
  }, [accountId, open, requestedProvider, setRequestedProvider]);

  // Going back from OpenRouter can restore this page from the back/forward cache, mid-press.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsConnectingOpenRouter(false);
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  const handleConnectOpenRouter = async () => {
    if (isConnectingOpenRouter) return;
    setIsConnectingOpenRouter(true);
    try {
      await startOpenRouterSignIn(window.location.pathname + window.location.search, accountId);
    } catch {
      setIsConnectingOpenRouter(false);
      toast.error("Couldn't open OpenRouter. Try again.");
    }
  };

  /** Stops using a key that was never saved, leaving Undo in its place. */
  const forgetSessionKey = (forgotten: VaultKeyId) => {
    const value = getProviderKey(accountId, forgotten);
    forgetSessionProviderKey(accountId, forgotten);
    setKeyNotice((notice) => (notice?.provider === forgotten ? null : notice));
    if (!value) return;
    pendingFocus.current = 'undo';
    setRemovedKey({ provider: forgotten, value });
  };

  const handleDisconnectOpenRouter = () => {
    if (saveSource === 'connected') {
      setPassphraseFormFor(null);
      setPasskeyStep({ status: 'idle' });
      setSetupError(null);
    }
    forgetSessionKey('openrouter');
  };

  const handleForgetSessionKey = (forgotten: VaultKeyId) => forgetSessionKey(forgotten);

  const handleUndoRemove = () => {
    if (!removedKey) return;
    setRemovedKey(null);
    pendingFocus.current = removedKey.provider === 'openrouter' ? 'card' : removedKey.provider;
    setSessionProviderKey(accountId, removedKey.provider, removedKey.value);
  };

  /** The key to save, or null when there is nothing to save. */
  const readKey = (source: KeySource): KeyToSave | null => {
    if (source === 'connected') {
      return openRouterKey ? { provider: 'openrouter', value: openRouterKey } : null;
    }
    if (source === 'tool') {
      const value = toolKey.trim();
      if (!value) toast.error('Paste your Firecrawl key first.');
      return value ? { provider: 'firecrawl', value } : null;
    }
    const isOllama = provider === 'ollama';
    // Ollama stores its server URL; blank means the default local server.
    const value = isOllama ? normalizeOllamaUrl(apiKey) : apiKey.trim();
    if (!value) {
      toast.error(
        isOllama
          ? `Enter a server URL such as ${DEFAULT_OLLAMA_URL}.`
          : 'Paste a provider key first.'
      );
    }
    return value ? { provider, value } : null;
  };

  const afterKeySaved = async (
    { provider: savedProvider, value }: KeyToSave,
    persistent: boolean,
    source: KeySource
  ) => {
    if (source === 'field') setApiKey('');
    if (source === 'tool') {
      setToolKey('');
      setIsReplacingToolKey(false);
    }
    // They have a provider now, so the "add a provider key" nudge no longer applies.
    if (!isToolKey(savedProvider)) {
      void markStartedToastAsSeen(accountId).catch(() => {});
      setByokHint(null);
    }
    // A newer key for the same provider must not be replaced by an Undo.
    setRemovedKey(null);
    setKeyNotice(null);
    // The key now shows in the list, or as OpenRouter's card when it isn't saved.
    pendingFocus.current = !persistent && savedProvider === 'openrouter' ? 'card' : savedProvider;
    await refreshVault();
    // The checks below ask the provider over the network, so they never hold the buttons busy.
    if (savedProvider === 'ollama') {
      void checkOllama(value, persistent).then(report);
      return;
    }
    const label = keyLabel(savedProvider);
    done(persistent ? `${label} key saved` : `${label} key ready until you reload`);
    // Only a pasted key can be mistyped; the others came from the provider or were checked.
    if (source !== 'connected')
      void checkPastedKey({ provider: savedProvider, value }, persistent).then(report);
  };

  const handleUseForSession = async (source: KeySource = 'field') => {
    const key = readKey(source);
    if (!key) return;
    setSessionProviderKey(accountId, key.provider, key.value);
    await afterKeySaved(key, false, source);
  };

  const handleSaveToVault = async (source: KeySource = 'field') => {
    const key = readKey(source);
    if (!key) return;
    try {
      await saveProviderKey(accountId, key.provider, key.value);
      await afterKeySaved(key, true, source);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this key.");
    }
  };

  /** Saves a key that was used without saving, once saved keys are unlocked. */
  const handleSaveSessionKey = async (sessionProvider: VaultKeyId) => {
    const value = getProviderKey(accountId, sessionProvider);
    if (!value) return;
    try {
      await saveProviderKey(accountId, sessionProvider, value);
      await afterKeySaved({ provider: sessionProvider, value }, true, 'connected');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this key.");
    }
  };

  // Passkeys. Every prompt runs on its own press: the confirming prompt, for managers that
  // return their secret only on sign-in, never follows the first one automatically.
  const finishPasskey = async (
    draft: PasskeyDraft,
    forVault: 'new' | 'existing',
    source: KeySource
  ) => {
    const ready = await confirmPasskeyDraft(draft);
    if (forVault === 'existing') {
      await addPasskey(accountId, ready);
      pendingFocus.current = 'passphrase';
      done('Passkey added');
      return;
    }
    const key = readKey(source);
    if (!key) return;
    await createVault(accountId, key.provider, key.value, { passkey: ready });
    await afterKeySaved(key, true, source);
  };

  const runPasskeyStep = async (
    forVault: 'new' | 'existing',
    confirming?: PasskeyDraft,
    source: KeySource = saveSource
  ) => {
    if (passkeyStep.status === 'pending') return;
    if (forVault === 'new' && !readKey(source)) return;
    setSetupError(null);
    setPasskeyStep({ status: 'pending', forVault });
    let draft = confirming;
    try {
      draft ??= await draftPasskey(accountId);
      if (!draft.prfOutput && !confirming) {
        setPasskeyStep({ status: 'confirm', forVault, draft });
        return;
      }
      await finishPasskey(draft, forVault, source);
      setPasskeyStep({ status: 'idle' });
    } catch (error) {
      if (error instanceof VaultError && error.code === 'busy') return;
      // A cancelled confirming prompt can be tried again with the same passkey.
      const keepConfirming =
        draft && !draft.prfOutput && error instanceof VaultError && error.code === 'cancelled';
      setPasskeyStep(
        keepConfirming && draft ? { status: 'confirm', forVault, draft } : { status: 'idle' }
      );
      setSetupError(describeSetupError(error));
    }
  };

  const handleSaveWithPasskey = (source: KeySource = 'field') => {
    setSaveSource(source);
    return runPasskeyStep('new', undefined, source);
  };
  const handleAddPasskey = () => runPasskeyStep('existing');
  const handleConfirmPasskey = () =>
    passkeyStep.status === 'confirm'
      ? runPasskeyStep(passkeyStep.forVault, passkeyStep.draft)
      : Promise.resolve();
  const handleCancelPasskey = () => {
    setPasskeyStep({ status: 'idle' });
    setSetupError(null);
  };

  const handleRemovePasskey = async (id: string) => {
    try {
      pendingFocus.current = 'passphrase';
      await removePasskey(accountId, id);
      done('Passkey removed');
    } catch (error) {
      pendingFocus.current = null;
      toast.error(error instanceof Error ? error.message : "Couldn't remove this passkey.");
    }
  };

  const openPassphraseForm = (forVault: 'new' | 'existing', source: KeySource = 'field') => {
    setSaveSource(source);
    setSetupError(null);
    setPassphrase('');
    setConfirmPassphrase('');
    setPassphraseFormFor(forVault);
  };
  const closePassphraseForm = () => {
    setPassphraseFormFor(null);
    setPassphrase('');
    setConfirmPassphrase('');
    setSetupError(null);
  };

  const handleCancelPassphrase = () => {
    pendingFocus.current =
      passphraseFormFor === 'existing'
        ? 'passphrase'
        : ({ connected: 'card', tool: 'tool-field', field: 'field' } as const)[saveSource];
    closePassphraseForm();
  };

  const handleSubmitPassphrase = async () => {
    if (!passphraseFormFor || isSavingPassphrase) return;
    if (!passphrase || passphrase !== confirmPassphrase) {
      setSetupError(passphrase ? "The passphrases don't match." : 'Enter a passphrase.');
      return;
    }
    const key = passphraseFormFor === 'new' ? readKey(saveSource) : null;
    if (passphraseFormFor === 'new' && !key) return;
    setSetupError(null);
    setIsSavingPassphrase(true);
    try {
      if (key) {
        await createVault(accountId, key.provider, key.value, { passphrase });
        closePassphraseForm();
        await afterKeySaved(key, true, saveSource);
      } else {
        await savePassphrase(accountId, passphrase);
        pendingFocus.current = 'passphrase';
        closePassphraseForm();
        done('Passphrase saved');
      }
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : "Couldn't save the passphrase.");
    } finally {
      setIsSavingPassphrase(false);
    }
  };

  const handleRemovePassphrase = async () => {
    try {
      pendingFocus.current = 'passphrase';
      await removePassphrase(accountId);
      done('Passphrase removed');
    } catch (error) {
      pendingFocus.current = null;
      toast.error(error instanceof Error ? error.message : "Couldn't remove the passphrase.");
    }
  };

  const handleRemoveKey = (providerId: VaultKeyId) => {
    if (!vaultUnlocked) return;
    confirm.setProviderToRemove(providerId);
  };

  const handleConfirmRemoveKey = async () => {
    const { providerToRemove } = confirm;
    if (!vaultUnlocked || !providerToRemove) return;
    confirm.setIsPending(true);
    try {
      await removeProviderKey(accountId, providerToRemove);
      setKeyNotice((notice) => (notice?.provider === providerToRemove ? null : notice));
      await refreshVault();
      done(`${keyLabel(providerToRemove)} key removed`);
    } catch {
      toast.error("Couldn't remove this key.");
    } finally {
      confirm.setIsPending(false);
      confirm.setProviderToRemove(null);
    }
  };

  const handleCancelReplace = () => {
    setToolKey('');
    pendingFocus.current = 'firecrawl';
    setIsReplacingToolKey(false);
  };

  /** Readies the Firecrawl key's field, or its row when a key is already saved. */
  const focusFirecrawl = () => {
    if (!isProviderConfiguredSync(accountId, 'firecrawl')) {
      focusOnceOpen(toolKeyInputRef.current, { preventScroll: true });
      return;
    }
    const row = toolListRef.current?.querySelector<HTMLElement>('[data-provider="firecrawl"]');
    // Right after opening, the row shows only once the saved keys have been read.
    if (row) focusOnceOpen(row, { preventScroll: true });
    else pendingFocus.current = 'firecrawl';
  };

  const handlePasteApiKey = async (source: 'field' | 'tool' = 'field') => {
    try {
      const clipboardValue = await navigator.clipboard.readText();
      if (!clipboardValue.trim()) {
        toast.error('Nothing to paste. Copy your key first.');
        return;
      }
      (source === 'tool' ? setToolKey : setApiKey)(clipboardValue.trim());
      done('Key pasted');
    } catch {
      toast.error("Couldn't read the clipboard. Paste the key into the field instead.");
    }
  };

  const clearVaultState = () => {
    setVaultExists(false);
    setVaultUnlocked(false);
    setUnlockMethods(null);
  };

  const handleRemoveSavedKeys = () => confirm.setDangerAction('remove-keys');

  const handleConfirmRemoveSavedKeys = async () => {
    confirm.setIsPending(true);
    try {
      await resetVault(accountId);
      clearVaultState();
      await refreshVault();
      done('Saved keys removed');
    } catch {
      toast.error("Couldn't remove the saved keys.");
    } finally {
      confirm.setIsPending(false);
      confirm.setDangerAction(null);
    }
  };

  const handleLock = () => {
    lockSavedKeys();
    setVaultUnlocked(false);
    done('Keys locked');
  };

  const handleUnlocked = () => {
    pendingFocus.current = 'first-key';
    done('Keys unlocked');
  };

  return {
    accountId,
    vaultExists,
    vaultUnlocked,
    unlockMethods,
    passkeyOffered,
    passkeyStep,
    setupError,
    passphrase,
    setPassphrase,
    confirmPassphrase,
    setConfirmPassphrase,
    showConfirmPassphrase,
    setShowConfirmPassphrase,
    passphraseFormFor,
    isSavingPassphrase,
    provider,
    pickProvider,
    apiKey,
    setApiKey,
    configuredProviderIds,
    sessionProviderIds,
    openRouterKey,
    isConnectingOpenRouter,
    saveSource,
    toolKey,
    setToolKey,
    isFirecrawlSaved,
    isFirecrawlUsable,
    isReplacingToolKey,
    setIsReplacingToolKey,
    handleCancelReplace,
    focusFirecrawl,
    toolListRef,
    toolKeyInputRef,
    apiKeyInputRef,
    connectedCardRef,
    connectOpenRouterRef,
    keyListRef,
    removedKey,
    keyNotice,
    undoRef,
    changePassphraseRef,
    handleConnectOpenRouter,
    handleDisconnectOpenRouter,
    handleForgetSessionKey,
    handleUndoRemove,
    handleUseForSession,
    handleSaveToVault,
    handleSaveSessionKey,
    handleSaveWithPasskey,
    handleAddPasskey,
    handleConfirmPasskey,
    handleCancelPasskey,
    handleRemovePasskey,
    openPassphraseForm,
    handleCancelPassphrase,
    handleSubmitPassphrase,
    handleRemovePassphrase,
    handleRemoveKey,
    handleConfirmRemoveKey,
    handlePasteApiKey,
    handleRemoveSavedKeys,
    handleConfirmRemoveSavedKeys,
    handleLock,
    handleUnlocked,
    clearVaultState,
  };
};

export type ByokSettings = ReturnType<typeof useByokSettings>;
