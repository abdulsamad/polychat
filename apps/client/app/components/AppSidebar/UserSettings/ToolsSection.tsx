import type { RefObject } from 'react';
import {
  ArrowUpRightIcon,
  ClipboardPasteIcon,
  KeyRoundIcon,
  WrenchIcon,
  XIcon,
} from 'lucide-react';

import { FIRECRAWL_KEYS_URL } from '@/utils/firecrawl';
import { Button } from '@/components/ui/button';
import { SecretInput } from '@/components/ui/secret-input';
import { Spinner } from '@/components/ui/spinner';
import {
  KeyNoticeBox,
  KeyRow,
  PassphraseForm,
  PasskeyConfirm,
  RemovedKeyRow,
  SetupError,
} from '@/components/AppSidebar/UserSettings/KeyControls';
import type { ByokSettings } from '@/components/AppSidebar/UserSettings/useByokSettings';

interface ToolsSectionProps {
  sectionRef: RefObject<HTMLElement | null>;
  byok: ByokSettings;
  /** Takes the person to the unlock panel in the keys section. */
  onUnlock: () => void;
}

const iconButton =
  'size-7 shrink-0 text-muted-foreground hover:text-destructive pointer-coarse:size-11';

/**
 * Services models use as tools, with the person's own key. The keys are saved with the provider
 * keys, so locking, unlock methods and "Remove saved keys" stay in that section.
 */
const ToolsSection = ({ sectionRef, byok, onUnlock }: ToolsSectionProps) => {
  const {
    vaultExists,
    vaultUnlocked,
    passkeyOffered,
    passkeyStep,
    passphraseFormFor,
    setupError,
    saveSource,
    toolKey,
    setToolKey,
    isFirecrawlSaved,
    isFirecrawlUsable,
    isReplacingToolKey,
    setIsReplacingToolKey,
    handleCancelReplace,
    toolListRef,
    toolKeyInputRef,
    keyNotice,
    removedKey,
    undoRef,
    handleForgetSessionKey,
    handleUndoRemove,
    handleUseForSession,
    handleSaveToVault,
    handleSaveSessionKey,
    handleSaveWithPasskey,
    openPassphraseForm,
    handleRemoveKey,
    handlePasteApiKey,
  } = byok;
  const isLocked = vaultExists && !vaultUnlocked;
  const isReplacing = isFirecrawlSaved && isReplacingToolKey && vaultUnlocked;
  const isBusy = passkeyStep.status === 'pending';
  // The setup steps are shared with the provider keys; this shows them for this key only.
  const isSettingUp = saveSource === 'tool' && !vaultExists;
  const isSavingWithPasskey =
    isSettingUp && passkeyStep.status === 'pending' && passkeyStep.forVault === 'new';
  const showPassphraseForm = isSettingUp && passphraseFormFor === 'new';
  const showPasskeyConfirm =
    isSettingUp && passkeyStep.status === 'confirm' && passkeyStep.forVault === 'new';

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="outline-none rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <WrenchIcon className="size-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold">Tools</h2>
          <p className="text-xs text-muted-foreground">
            Connect services your models can use in chats.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-border/60 bg-background/60 p-3">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 basis-56">
            <h3 className="text-sm font-medium">Firecrawl</h3>
            <p className="text-xs text-muted-foreground">
              Shows pictures from the web in replies when you ask for them, on models that use your
              own key. It can also search the web and read links: pick it in chat settings, under
              Web search.
            </p>
          </div>
          <Button asChild variant="link" className="h-auto p-0 text-xs pointer-coarse:min-h-11">
            <a href={FIRECRAWL_KEYS_URL} target="_blank" rel="noopener noreferrer">
              Get a key
              <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
            </a>
          </Button>
        </div>

        {keyNotice?.provider === 'firecrawl' ? <KeyNoticeBox notice={keyNotice} /> : null}
        {removedKey?.provider === 'firecrawl' ? (
          <RemovedKeyRow
            text="Firecrawl key removed."
            undoRef={undoRef}
            onUndo={handleUndoRemove}
          />
        ) : null}

        {isFirecrawlSaved || isFirecrawlUsable ? (
          <div ref={toolListRef} className="mb-3 grid gap-2">
            <KeyRow
              providerId="firecrawl"
              label="Firecrawl key"
              saved={isFirecrawlSaved}
              rejected={keyNotice?.provider === 'firecrawl' && keyNotice.tone === 'warning'}>
              {isFirecrawlSaved && vaultUnlocked && !isReplacing ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 pointer-coarse:h-11"
                  aria-label="Replace Firecrawl key"
                  onClick={() => setIsReplacingToolKey(true)}>
                  Replace
                </Button>
              ) : null}
              {isFirecrawlSaved && isLocked ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 pointer-coarse:h-11"
                  onClick={onUnlock}>
                  Unlock
                </Button>
              ) : null}
              {!isFirecrawlSaved && vaultUnlocked ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 pointer-coarse:h-11"
                  aria-label="Save Firecrawl key"
                  onClick={() => void handleSaveSessionKey('firecrawl')}>
                  Save
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconButton}
                aria-label="Remove Firecrawl key"
                title={
                  !isFirecrawlSaved
                    ? 'Stop using this key'
                    : vaultUnlocked
                      ? 'Remove key'
                      : 'Unlock to remove'
                }
                disabled={isFirecrawlSaved && !vaultUnlocked}
                onClick={() =>
                  isFirecrawlSaved
                    ? handleRemoveKey('firecrawl')
                    : handleForgetSessionKey('firecrawl')
                }>
                <XIcon className="size-4" />
              </Button>
            </KeyRow>
            {isFirecrawlSaved && isLocked && !isFirecrawlUsable ? (
              <p className="text-xs text-muted-foreground">Locked with your saved keys.</p>
            ) : null}
          </div>
        ) : null}

        {isFirecrawlSaved && !isReplacing ? null : (
          <>
            <div className="relative">
              <SecretInput
                ref={toolKeyInputRef}
                autoFocus={isReplacing}
                value={toolKey}
                onChange={(event) => setToolKey(event.target.value)}
                placeholder="Firecrawl API key"
                aria-label="Firecrawl API key"
                className="pr-11 pointer-coarse:h-11 pointer-coarse:pr-12"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Paste Firecrawl API key"
                title="Paste from clipboard"
                className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground pointer-coarse:right-0 pointer-coarse:size-11"
                onClick={() => void handlePasteApiKey('tool')}>
                <ClipboardPasteIcon className="size-4" />
              </Button>
            </div>

            {isSettingUp ? (
              <div className="mt-3 grid gap-3 empty:hidden">
                {showPassphraseForm ? (
                  <PassphraseForm byok={byok} submitLabel="Save with passphrase" />
                ) : null}
                {showPasskeyConfirm ? <PasskeyConfirm byok={byok} /> : null}
                <SetupError problem={setupError} />
              </div>
            ) : null}

            {toolKey.trim() || isReplacing ? (
              <div className="mt-3 grid gap-2 pointer-coarse:[&>button]:min-h-11 sm:flex sm:flex-wrap">
                {isReplacing ? (
                  <Button type="button" variant="secondary" onClick={handleCancelReplace}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() => void handleUseForSession('tool')}>
                    Use without saving
                  </Button>
                )}
                {vaultUnlocked ? (
                  <Button
                    type="button"
                    disabled={isBusy || !toolKey.trim()}
                    onClick={() => void handleSaveToVault('tool')}>
                    {isReplacing ? 'Replace key' : 'Save to this device'}
                  </Button>
                ) : null}
                {!vaultExists && !showPassphraseForm && !showPasskeyConfirm ? (
                  <>
                    <Button
                      type="button"
                      variant={passkeyOffered ? 'outline' : 'default'}
                      disabled={isBusy}
                      onClick={() => openPassphraseForm('new', 'tool')}>
                      Save with passphrase
                    </Button>
                    {passkeyOffered ? (
                      <Button
                        type="button"
                        className="active:scale-[0.97]"
                        disabled={isBusy}
                        onClick={() => void handleSaveWithPasskey('tool')}>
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
                {isLocked ? (
                  <Button type="button" variant="ghost" onClick={onUnlock}>
                    Unlock to save
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        )}

        <p className="mt-3 text-xs text-muted-foreground">
          Searches and links go from your browser to Firecrawl and use your Firecrawl credits.
        </p>
      </div>
    </section>
  );
};

export default ToolsSection;
