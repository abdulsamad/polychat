import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAtom } from 'jotai';
import { toast } from 'sonner';

import {
  addPasskey,
  canOfferPasskey,
  confirmPasskeyDraft,
  createVault,
  draftPasskey,
  forgetSessionProviderKey,
  getProviderKey,
  getVaultUnlockMethods,
  hasVault,
  isProviderConfigured,
  isProviderConfiguredSync,
  isVaultUnlocked,
  lockVault,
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
  type VaultUnlockMethods,
} from '@/utils/byok-vault';
import { byokProviderRequestAtom } from '@/store';
import {
  DEFAULT_OLLAMA_URL,
  getOllamaOriginsCommand,
  normalizeOllamaUrl,
  pingOllama,
} from '@/utils/ollama';
import { startOpenRouterSignIn } from '@/utils/openrouter-auth';
import { byokProviders, type ConfirmState } from '@/components/AppSidebar/UserSettings/shared';

interface UseByokSettingsOptions {
  open: boolean;
  accountId: string;
  confirm: ConfirmState;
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

/** Which key a save is for: the one typed in the field, or OpenRouter's from signing in. */
export type KeySource = 'field' | 'connected';

interface KeyToSave {
  provider: ByokProvider;
  value: string;
}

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

export const useByokSettings = ({ open, accountId, confirm }: UseByokSettingsOptions) => {
  const [vaultExists, setVaultExists] = useState(false);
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
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  // The connected OpenRouter card, which takes focus on the way back from signing in.
  const connectedCardRef = useRef<HTMLDivElement>(null);
  const [requestedProvider, setRequestedProvider] = useAtom(byokProviderRequestAtom);

  const refreshVault = async () => {
    setVaultExists(await hasVault(accountId));
    setVaultUnlocked(isVaultUnlocked(accountId));
    setUnlockMethods(await getVaultUnlockMethods(accountId));
    const configured = await Promise.all(
      byokProviders.map(async ({ id }) => ((await isProviderConfigured(accountId, id)) ? id : null))
    );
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
  }, [open]);

  // Arriving from a model picker's provider row: pick that provider and ready its key field.
  useEffect(() => {
    if (!open || !requestedProvider) return;
    setRequestedProvider(null);
    if (isProviderConfiguredSync(accountId, requestedProvider)) return;
    // Back from connecting OpenRouter: its card takes focus, so its status is read out first.
    const isConnected = Boolean(getProviderKey(accountId, requestedProvider));

    if (!isConnected) setProvider(requestedProvider);
    // Not cancelled on cleanup: clearing the request above re-runs this effect, and the frame
    // must outlive that. After the dialog's own first focus, so this target keeps it.
    requestAnimationFrame(() =>
      (isConnected ? connectedCardRef : apiKeyInputRef).current?.focus({ preventScroll: true })
    );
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
      await startOpenRouterSignIn(window.location.pathname + window.location.search);
    } catch {
      setIsConnectingOpenRouter(false);
      toast.error("Couldn't open OpenRouter.");
    }
  };

  const handleDisconnectOpenRouter = () => {
    forgetSessionProviderKey(accountId, 'openrouter');
    if (saveSource === 'connected') {
      setPassphraseFormFor(null);
      setPasskeyStep({ status: 'idle' });
      setSetupError(null);
    }
    toast('OpenRouter disconnected', {
      description: 'Its key stays in your OpenRouter account until you revoke it there.',
    });
  };

  /** The key to save, or null when there is nothing to save. */
  const readKey = (source: KeySource): KeyToSave | null => {
    if (source === 'connected') {
      return openRouterKey ? { provider: 'openrouter', value: openRouterKey } : null;
    }
    const isOllama = provider === 'ollama';
    // Ollama stores its server URL; blank means the default local server.
    const value = isOllama ? normalizeOllamaUrl(apiKey) : apiKey.trim();
    if (!value && isOllama) toast.error(`Enter a server URL such as ${DEFAULT_OLLAMA_URL}.`);
    return value ? { provider, value } : null;
  };

  const afterKeySaved = async (
    { provider: savedProvider, value }: KeyToSave,
    persistent: boolean,
    source: KeySource
  ) => {
    if (source === 'field') setApiKey('');
    await refreshVault();
    if (source === 'connected') {
      toast.success('OpenRouter saved on this device');
      return;
    }
    if (savedProvider !== 'ollama') {
      toast.success(
        persistent ? 'Provider key saved securely' : 'Provider key active for this session'
      );
      return;
    }
    const version = await pingOllama(value);
    if (version) {
      toast.success(`Connected to Ollama ${version}`, {
        description: persistent ? 'Saved on this device.' : 'Active for this session.',
      });
    } else {
      const command = getOllamaOriginsCommand();
      toast.warning(`Saved, but Ollama did not answer at ${value}`, {
        description: command
          ? `Check that it is running and started with ${command}`
          : 'Check that Ollama is running.',
      });
    }
  };

  const handleUseForSession = async () => {
    const key = readKey('field');
    if (!key) return;
    setSessionProviderKey(accountId, key.provider, key.value);
    await afterKeySaved(key, false, 'field');
  };

  const handleSaveToVault = async (source: KeySource = 'field') => {
    const key = readKey(source);
    if (!key) return;
    try {
      await saveProviderKey(accountId, key.provider, key.value);
      await afterKeySaved(key, true, source);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this provider key.');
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
      toast.success('Passkey added');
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
      await removePasskey(accountId, id);
      toast.success('Passkey removed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove this passkey.');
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
        closePassphraseForm();
        toast.success('Backup passphrase saved');
      }
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : 'Could not save the passphrase.');
    } finally {
      setIsSavingPassphrase(false);
    }
  };

  const handleRemovePassphrase = async () => {
    try {
      await removePassphrase(accountId);
      toast.success('Backup passphrase removed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the passphrase.');
    }
  };

  const handleRemoveKey = (providerId: ByokProvider) => {
    if (!vaultUnlocked) return;
    confirm.setProviderToRemove(providerId);
  };

  const handleConfirmRemoveKey = async () => {
    const { providerToRemove } = confirm;
    if (!vaultUnlocked || !providerToRemove) return;
    confirm.setIsPending(true);
    try {
      await removeProviderKey(accountId, providerToRemove);
      await refreshVault();
      toast.success('Provider key removed');
    } catch {
      toast.error('Could not remove this provider key.');
    } finally {
      confirm.setIsPending(false);
      confirm.setProviderToRemove(null);
    }
  };

  const handlePasteApiKey = async () => {
    try {
      const clipboardValue = await navigator.clipboard.readText();
      if (!clipboardValue.trim()) {
        toast.error('Clipboard is empty');
        return;
      }
      setApiKey(clipboardValue.trim());
      toast.success('Provider key pasted');
    } catch {
      toast.error('Could not read from the clipboard');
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
      toast.success('Saved keys removed');
    } catch {
      toast.error('Could not remove the saved keys.');
    } finally {
      confirm.setIsPending(false);
      confirm.setDangerAction(null);
    }
  };

  const handleLock = () => {
    lockVault();
    setVaultUnlocked(false);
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
    setProvider,
    apiKey,
    setApiKey,
    configuredProviderIds,
    openRouterKey,
    isConnectingOpenRouter,
    saveSource,
    apiKeyInputRef,
    connectedCardRef,
    handleConnectOpenRouter,
    handleDisconnectOpenRouter,
    handleUseForSession,
    handleSaveToVault,
    handleSaveWithPasskey,
    handleAddPasskey,
    handleConfirmPasskey,
    handleCancelPasskey,
    handleRemovePasskey,
    openPassphraseForm,
    closePassphraseForm,
    handleSubmitPassphrase,
    handleRemovePassphrase,
    handleRemoveKey,
    handleConfirmRemoveKey,
    handlePasteApiKey,
    handleRemoveSavedKeys,
    handleConfirmRemoveSavedKeys,
    handleLock,
    clearVaultState,
  };
};

export type ByokSettings = ReturnType<typeof useByokSettings>;
