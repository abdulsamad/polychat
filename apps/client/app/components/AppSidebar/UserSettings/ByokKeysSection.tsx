import { useId, type RefObject } from 'react';
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClipboardPasteIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  XIcon,
} from 'lucide-react';

import { getPasskeyFallback, unsupportedPasskeyTitle, type ByokProvider } from '@/utils/byok-vault';
import { DEFAULT_OLLAMA_URL, getOllamaOriginsCommand } from '@/utils/ollama';
import { BrandLogo } from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import CopyButton from '@/components/Message/CopyButton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import VaultUnlockPanel from '@/components/Vault/VaultUnlockPanel';
import { byokProviders } from '@/components/AppSidebar/UserSettings/shared';
import type {
  ByokSettings,
  SetupProblem,
} from '@/components/AppSidebar/UserSettings/useByokSettings';

interface ByokKeysSectionProps {
  sectionRef: RefObject<HTMLElement | null>;
  byok: ByokSettings;
}

const addedOn = (createdAt: number) =>
  createdAt
    ? `Added ${new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(createdAt)}`
    : 'Added earlier';

/** New passphrase and its confirmation, for the first saved key or the backup. */
const PassphraseForm = ({ byok, submitLabel }: { byok: ByokSettings; submitLabel: string }) => {
  const {
    passphrase,
    setPassphrase,
    confirmPassphrase,
    setConfirmPassphrase,
    showConfirmPassphrase,
    setShowConfirmPassphrase,
    isSavingPassphrase,
    handleSubmitPassphrase,
    closePassphraseForm,
  } = byok;

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmitPassphrase();
      }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          type="password"
          autoFocus
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          placeholder="Passphrase"
          aria-label="Passphrase"
          autoComplete="new-password"
          disabled={isSavingPassphrase}
        />
        <div className="relative">
          <Input
            type={showConfirmPassphrase ? 'text' : 'password'}
            value={confirmPassphrase}
            onChange={(event) => setConfirmPassphrase(event.target.value)}
            placeholder="Confirm passphrase"
            aria-label="Confirm passphrase"
            autoComplete="new-password"
            disabled={isSavingPassphrase}
            className="pr-10"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              showConfirmPassphrase
                ? 'Hide confirmation passphrase'
                : 'Show confirmation passphrase'
            }
            className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground"
            onClick={() => setShowConfirmPassphrase((visible) => !visible)}>
            {showConfirmPassphrase ? (
              <EyeOffIcon className="size-4" />
            ) : (
              <EyeIcon className="size-4" />
            )}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSavingPassphrase} className="active:scale-[0.97]">
          {isSavingPassphrase ? <Spinner aria-hidden="true" /> : null}
          {isSavingPassphrase ? 'Saving...' : submitLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={isSavingPassphrase}
          onClick={closePassphraseForm}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

/** The second press for passkeys whose manager returns their secret only on sign-in. */
const PasskeyConfirm = ({ byok }: { byok: ByokSettings }) => (
  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background/60 p-3">
    <p className="mr-auto text-sm">One more tap to finish.</p>
    <Button
      type="button"
      className="active:scale-[0.97]"
      onClick={() => void byok.handleConfirmPasskey()}>
      <KeyRoundIcon aria-hidden="true" />
      Finish with passkey
    </Button>
    <Button type="button" variant="ghost" onClick={byok.handleCancelPasskey}>
      Cancel
    </Button>
  </div>
);

const SetupError = ({ problem }: { problem: SetupProblem | null }) => {
  if (!problem) return null;
  if (typeof problem === 'string') {
    return (
      <p role="alert" className="text-sm text-destructive">
        {problem}
      </p>
    );
  }
  // Not an error on the person's side: their manager can't do this yet, so say which way works.
  const fallback = getPasskeyFallback(problem.managerName);
  return (
    <div
      role="alert"
      className="flex gap-2.5 rounded-lg border border-border/60 bg-muted/40 p-3 text-sm">
      <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="grid gap-1">
        <p className="font-medium text-foreground">
          {unsupportedPasskeyTitle(problem.managerName)}
        </p>
        <p className="text-muted-foreground">
          {fallback
            ? `Save it with your device's fingerprint, face or screen lock instead. ${fallback}`
            : "Save it with your device's fingerprint, face or screen lock instead, or use a passphrase."}
        </p>
      </div>
    </div>
  );
};

/** How unlocked saved keys can be unlocked next time, and the controls to change that. */
const UnlockMethods = ({ byok }: { byok: ByokSettings }) => {
  const {
    unlockMethods,
    passkeyOffered,
    passkeyStep,
    passphraseFormFor,
    setupError,
    handleAddPasskey,
    handleRemovePasskey,
    openPassphraseForm,
    handleRemovePassphrase,
  } = byok;
  if (!unlockMethods) return null;
  const { passkeys, hasPassphrase, canRemovePassphrase } = unlockMethods;
  const isAddingPasskey = passkeyStep.status === 'pending' && passkeyStep.forVault === 'existing';

  return (
    <div className="mb-4 grid gap-2 rounded-lg border border-border/60 bg-background/60 p-3">
      <p className="text-xs font-medium text-foreground">Unlock with</p>
      {passkeys.map(({ id, label, createdAt, canRemove }) => (
        <div
          key={id}
          className="flex items-center gap-2 rounded-md border border-border/50 bg-muted/30 px-2.5 py-2">
          <KeyRoundIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm">
            {label}
            <span className="ml-2 text-xs text-muted-foreground">{addedOn(createdAt)}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${label} passkey`}
            title={canRemove ? 'Remove passkey' : 'Add another way to unlock first'}
            disabled={!canRemove}
            onClick={() => void handleRemovePasskey(id)}>
            <XIcon className="size-4" />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-2 rounded-md border border-border/50 bg-muted/30 px-2.5 py-2">
        <LockKeyholeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm">
          Backup passphrase
          <span className="ml-2 text-xs text-muted-foreground">{hasPassphrase ? 'On' : 'Off'}</span>
        </span>
        {passphraseFormFor !== 'existing' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={() => openPassphraseForm('existing')}>
            {hasPassphrase ? 'Change' : 'Add'}
          </Button>
        ) : null}
        {hasPassphrase ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
            aria-label="Remove backup passphrase"
            title={
              canRemovePassphrase
                ? 'Remove backup passphrase'
                : passkeys.length
                  ? 'Add a new passkey first'
                  : 'Add a passkey first'
            }
            disabled={!canRemovePassphrase}
            onClick={() => void handleRemovePassphrase()}>
            <XIcon className="size-4" />
          </Button>
        ) : null}
      </div>
      {passphraseFormFor === 'existing' ? (
        <PassphraseForm byok={byok} submitLabel="Save passphrase" />
      ) : null}
      {passkeyStep.status === 'confirm' && passkeyStep.forVault === 'existing' ? (
        <PasskeyConfirm byok={byok} />
      ) : passkeyOffered ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start active:scale-[0.97]"
          disabled={passkeyStep.status === 'pending'}
          onClick={() => void handleAddPasskey()}>
          {isAddingPasskey ? <Spinner aria-hidden="true" /> : <KeyRoundIcon aria-hidden="true" />}
          {isAddingPasskey ? 'Waiting for passkey...' : 'Add a passkey'}
        </Button>
      ) : null}
      <SetupError problem={setupError} />
    </div>
  );
};

/**
 * OpenRouter by signing in instead of pasting a key: the Connect row, then, once connected for
 * this session, a card to save the key or disconnect it. Hidden once its key is saved.
 */
const OpenRouterConnect = ({ byok }: { byok: ByokSettings }) => {
  const {
    vaultExists,
    vaultUnlocked,
    passkeyOffered,
    passkeyStep,
    passphraseFormFor,
    setupError,
    configuredProviderIds,
    openRouterKey,
    isConnectingOpenRouter,
    saveSource,
    connectedCardRef,
    handleConnectOpenRouter,
    handleDisconnectOpenRouter,
    handleSaveToVault,
    handleSaveWithPasskey,
    openPassphraseForm,
  } = byok;
  const id = useId();
  if (configuredProviderIds.includes('openrouter')) return null;

  if (!openRouterKey) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-background/60 p-3">
        <BrandLogo brand="openrouter" className="size-5" />
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-sm font-medium">Connect OpenRouter</p>
          <p className="text-xs text-muted-foreground">
            Sign in on openrouter.ai and approve. No key to copy.
          </p>
        </div>
        {/* The icon slot shows the spinner while leaving, so the button never changes size. */}
        <Button
          type="button"
          className="active:scale-[0.97] max-sm:w-full"
          aria-busy={isConnectingOpenRouter}
          onClick={() => void handleConnectOpenRouter()}>
          Connect
          {isConnectingOpenRouter ? (
            <Spinner aria-hidden="true" />
          ) : (
            <ArrowUpRightIcon aria-hidden="true" />
          )}
        </Button>
      </div>
    );
  }

  const isSettingUp = saveSource === 'connected';
  const isBusy = passkeyStep.status === 'pending';
  const isSavingWithPasskey =
    isSettingUp && passkeyStep.status === 'pending' && passkeyStep.forVault === 'new';
  const showPassphraseForm = isSettingUp && passphraseFormFor === 'new';
  const showPasskeyConfirm =
    isSettingUp && passkeyStep.status === 'confirm' && passkeyStep.forVault === 'new';
  const isLocked = vaultExists && !vaultUnlocked;

  return (
    <div
      ref={connectedCardRef}
      tabIndex={-1}
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-status`}
      className="mb-4 grid gap-3 rounded-lg border border-border/60 bg-background/60 p-3 outline-none">
      <div className="flex items-center gap-3">
        <BrandLogo brand="openrouter" className="size-5" />
        <div className="min-w-0 flex-1">
          <p id={`${id}-title`} className="flex items-center gap-1.5 text-sm font-medium">
            OpenRouter connected
            <CheckCircle2Icon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          </p>
          <p id={`${id}-status`} className="text-xs text-muted-foreground">
            {isLocked
              ? 'Not saved yet. Unlock your saved keys to save it.'
              : 'Not saved yet. Save it to stay connected next time.'}
          </p>
        </div>
      </div>
      {showPassphraseForm ? (
        <PassphraseForm byok={byok} submitLabel="Save with passphrase" />
      ) : null}
      {showPasskeyConfirm ? <PasskeyConfirm byok={byok} /> : null}
      {isSettingUp && !vaultExists ? <SetupError problem={setupError} /> : null}
      {!showPassphraseForm && !showPasskeyConfirm ? (
        <div className="flex flex-wrap gap-2">
          {vaultExists ? (
            vaultUnlocked ? (
              <Button
                type="button"
                className="active:scale-[0.97]"
                onClick={() => void handleSaveToVault('connected')}>
                Save to this device
              </Button>
            ) : null
          ) : (
            <>
              <Button
                type="button"
                variant={passkeyOffered ? 'outline' : 'default'}
                disabled={isBusy}
                onClick={() => openPassphraseForm('new', 'connected')}>
                Save with passphrase
              </Button>
              {passkeyOffered ? (
                <Button
                  type="button"
                  className="active:scale-[0.97]"
                  disabled={isBusy}
                  onClick={() => void handleSaveWithPasskey('connected')}>
                  {isSavingWithPasskey ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <KeyRoundIcon aria-hidden="true" />
                  )}
                  {isSavingWithPasskey ? 'Waiting for passkey...' : 'Save with passkey'}
                </Button>
              ) : null}
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={isBusy}
            onClick={handleDisconnectOpenRouter}>
            Disconnect
          </Button>
        </div>
      ) : null}
    </div>
  );
};

const ByokKeysSection = ({ sectionRef, byok }: ByokKeysSectionProps) => {
  const {
    accountId,
    vaultExists,
    vaultUnlocked,
    passkeyOffered,
    passkeyStep,
    passphraseFormFor,
    setupError,
    provider,
    setProvider,
    apiKey,
    setApiKey,
    configuredProviderIds,
    openRouterKey,
    saveSource,
    apiKeyInputRef,
    handleUseForSession,
    handleSaveToVault,
    handleSaveWithPasskey,
    openPassphraseForm,
    handleRemoveKey,
    handlePasteApiKey,
    handleRemoveSavedKeys,
    handleLock,
  } = byok;
  const isOllama = provider === 'ollama';
  const ollamaOriginsCommand = isOllama ? getOllamaOriginsCommand() : undefined;
  // An HTTPS page may call http://localhost, but browsers block plain HTTP to other machines.
  const isSecurePage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  // A passphrase form or passkey prompt for the key in the field, not the connected OpenRouter one.
  const isFieldSetup = saveSource === 'field';
  const isSavingWithPasskey =
    isFieldSetup && passkeyStep.status === 'pending' && passkeyStep.forVault === 'new';
  const isBusy = passkeyStep.status === 'pending';
  const isOpenRouterSaved = configuredProviderIds.includes('openrouter');

  return (
    <section
      ref={sectionRef}
      className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <KeyRoundIcon className="size-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold">Bring your own keys</h2>
          <p className="text-xs text-muted-foreground">
            Your keys stay on this device and go straight to the provider.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Add a provider key to use every model it offers, alongside the free ones we host.
          </p>
        </div>
      </div>

      {configuredProviderIds.length ? (
        <div className="mb-4 rounded-lg border border-border/60 bg-background/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-foreground">Added provider keys</p>
            <span className="text-[11px] text-muted-foreground">
              {configuredProviderIds.length} configured
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {configuredProviderIds.map((providerId) => {
              const providerDetails = byokProviders.find(({ id }) => id === providerId);
              if (!providerDetails) return null;

              return (
                <div
                  key={providerId}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/30 px-2.5 py-2">
                  <span className="flex min-w-0 items-center gap-2 text-sm">
                    <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">{providerDetails.label}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${providerDetails.label} API key`}
                    title={vaultUnlocked ? 'Remove provider key' : 'Unlock to remove'}
                    disabled={!vaultUnlocked}
                    onClick={() => void handleRemoveKey(providerId)}>
                    <XIcon className="size-4" />
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {vaultExists && !vaultUnlocked ? (
        <div className="mb-4 rounded-lg border border-border/60 bg-background/60 p-3">
          <p className="mb-2 flex items-center gap-2 text-xs font-medium text-foreground">
            <LockKeyholeIcon aria-hidden="true" className="size-3.5" />
            Your saved keys are locked
          </p>
          <VaultUnlockPanel accountId={accountId} />
        </div>
      ) : null}

      {vaultExists && vaultUnlocked ? <UnlockMethods byok={byok} /> : null}

      <OpenRouterConnect byok={byok} />
      {isOpenRouterSaved ? null : (
        <p className="mb-2 text-xs text-muted-foreground">
          {openRouterKey ? 'Add a key for another provider.' : 'Or add a key for any provider.'}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
        <Select value={provider} onValueChange={(value) => setProvider(value as ByokProvider)}>
          <SelectTrigger className="bg-background/70">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {byokProviders.map((item) => (
              <SelectItem
                key={item.id}
                value={item.id}
                disabled={configuredProviderIds.includes(item.id)}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative">
          <Input
            ref={apiKeyInputRef}
            type={isOllama ? 'url' : 'password'}
            inputMode={isOllama ? 'url' : undefined}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={isOllama ? DEFAULT_OLLAMA_URL : 'Provider API key'}
            aria-label={isOllama ? 'Ollama server URL' : 'Provider API key'}
            autoComplete="off"
            spellCheck={false}
            className="pr-11"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={isOllama ? 'Paste server URL' : 'Paste provider API key'}
            title="Paste from clipboard"
            className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            onClick={() => void handlePasteApiKey()}>
            <ClipboardPasteIcon className="size-4" />
          </Button>
        </div>
      </div>

      {isOllama ? (
        <div className="mt-2 space-y-1.5 text-xs text-muted-foreground">
          <p>
            Your browser talks to Ollama directly. Leave the URL blank for {DEFAULT_OLLAMA_URL}.
          </p>
          {ollamaOriginsCommand ? (
            <>
              <p>Ollama only answers sites it trusts. Start it with:</p>
              <div className="flex items-center gap-1 rounded-md border border-border/60 bg-background/70 py-1 pl-2.5 pr-1">
                <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">
                  {ollamaOriginsCommand}
                </code>
                <CopyButton text={ollamaOriginsCommand} label="Command" className="shrink-0" />
              </div>
              {isSecurePage ? <p>A server on another machine needs an HTTPS address.</p> : null}
            </>
          ) : null}
        </div>
      ) : null}

      {!vaultExists && isFieldSetup ? (
        <div className="mt-3 grid gap-3">
          {passphraseFormFor === 'new' ? (
            <PassphraseForm byok={byok} submitLabel="Save with passphrase" />
          ) : null}
          {passkeyStep.status === 'confirm' && passkeyStep.forVault === 'new' ? (
            <PasskeyConfirm byok={byok} />
          ) : null}
          <SetupError problem={setupError} />
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={isBusy}
          onClick={() => void handleUseForSession()}>
          Use this session
        </Button>
        {vaultExists ? (
          vaultUnlocked ? (
            <Button type="button" disabled={isBusy} onClick={() => void handleSaveToVault()}>
              Save to this device
            </Button>
          ) : null
        ) : !(isFieldSetup && (passphraseFormFor === 'new' || passkeyStep.status === 'confirm')) ? (
          <>
            <Button
              type="button"
              variant={passkeyOffered ? 'outline' : 'default'}
              disabled={isBusy}
              onClick={() => openPassphraseForm('new')}>
              Save with passphrase
            </Button>
            {passkeyOffered ? (
              <Button
                type="button"
                className="active:scale-[0.97]"
                disabled={isBusy}
                onClick={() => void handleSaveWithPasskey()}>
                {isSavingWithPasskey ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <KeyRoundIcon aria-hidden="true" />
                )}
                {isSavingWithPasskey ? 'Waiting for passkey...' : 'Save with passkey'}
              </Button>
            ) : null}
          </>
        ) : null}
        {vaultUnlocked ? (
          <Button type="button" variant="ghost" onClick={handleLock}>
            Lock
          </Button>
        ) : null}
        {vaultExists ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={handleRemoveSavedKeys}>
            Remove saved keys
          </Button>
        ) : null}
      </div>
    </section>
  );
};

export default ByokKeysSection;
