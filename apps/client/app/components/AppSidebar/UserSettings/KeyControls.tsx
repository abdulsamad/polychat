import { useId, type ReactNode, type RefObject } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  KeyRoundIcon,
} from 'lucide-react';

import { cn } from '@/utils';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import {
  getPasskeyFallback,
  isToolKey,
  unsupportedPasskeyTitle,
  type VaultKeyId,
} from '@/utils/byok-vault';
import { BrandLogo } from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import type {
  ByokSettings,
  KeyNotice,
  SetupProblem,
} from '@/components/AppSidebar/UserSettings/useByokSettings';

// Shared by the provider keys and the tool keys, which are saved in the same vault.

/** New passphrase and its confirmation, for the first saved key or the backup. */
export const PassphraseForm = ({
  byok,
  submitLabel,
}: {
  byok: ByokSettings;
  submitLabel: string;
}) => {
  const {
    passphrase,
    setPassphrase,
    confirmPassphrase,
    setConfirmPassphrase,
    showConfirmPassphrase,
    setShowConfirmPassphrase,
    isSavingPassphrase,
    handleSubmitPassphrase,
    passphraseFormFor,
    handleCancelPassphrase,
  } = byok;
  const hintId = useId();
  const label = passphraseFormFor === 'existing' ? 'New passphrase' : 'Passphrase';

  return (
    <form
      // Settings leaves Escape to it.
      {...{ [OWN_ESCAPE_ATTRIBUTE]: '' }}
      className="grid gap-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !isSavingPassphrase) handleCancelPassphrase();
      }}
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
          placeholder={label}
          aria-label={label}
          aria-describedby={hintId}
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
      <p id={hintId} className="text-xs text-pretty text-muted-foreground">
        Use a few words. If you can't unlock your keys, you'll have to add them again.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSavingPassphrase} className="active:scale-[0.97]">
          {isSavingPassphrase ? <Spinner aria-hidden="true" /> : null}
          {isSavingPassphrase ? 'Saving...' : submitLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={isSavingPassphrase}
          onClick={handleCancelPassphrase}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

/** The second press for passkeys whose manager returns their secret only on sign-in. */
export const PasskeyConfirm = ({ byok }: { byok: ByokSettings }) => (
  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-(--glass-inset) p-3">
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

export const SetupError = ({ problem }: { problem: SetupProblem | null }) => {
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

/** One added key: saved on this device, or used without saving until the tab reloads. */
export const KeyRow = ({
  providerId,
  label,
  saved,
  rejected = false,
  children,
}: {
  providerId: VaultKeyId;
  label: string;
  saved: boolean;
  /** The service turned it down when it was added. */
  rejected?: boolean;
  children: ReactNode;
}) => (
  // Takes focus after the key is added, since the button that added it may be gone.
  <div
    data-provider={providerId}
    tabIndex={-1}
    role="group"
    aria-label={`${label}, ${saved ? 'saved' : 'not saved'}${rejected ? ', not accepted' : ''}`}
    className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/30 px-2.5 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <span className="flex min-w-0 items-center gap-2 text-sm">
      {isToolKey(providerId) ? (
        <KeyRoundIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <BrandLogo brand={providerId} />
      )}
      <span className="truncate">{label}</span>
      {rejected ? (
        <AlertTriangleIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
        />
      ) : null}
      {saved ? null : <span className="shrink-0 text-xs text-muted-foreground">Not saved</span>}
    </span>
    <span className="flex shrink-0 items-center gap-1">{children}</span>
  </div>
);

/** What the service said about the key just added, here rather than over the dialog. */
export const KeyNoticeBox = ({ notice }: { notice: KeyNotice }) => (
  <div
    role="status"
    className={cn(
      'mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm',
      notice.tone === 'warning'
        ? 'border-amber-500/40 bg-amber-500/10'
        : 'border-border/60 bg-(--glass-inset)'
    )}>
    {notice.tone === 'warning' ? (
      <AlertTriangleIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
      />
    ) : (
      <CheckCircle2Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
      />
    )}
    <span className="min-w-0 break-words">
      <span className="block font-medium text-foreground">{notice.title}</span>
      <span className="block text-muted-foreground">{notice.description}</span>
    </span>
  </div>
);

/** Where a removed key was, until Settings closes. Focus moves to Undo. */
export const RemovedKeyRow = ({
  text,
  undoRef,
  onUndo,
}: {
  text: string;
  undoRef: RefObject<HTMLButtonElement | null>;
  onUndo: () => void;
}) => {
  const id = useId();
  return (
    <div className="mb-4 flex items-center gap-3 rounded-lg border border-border/60 bg-(--glass-inset) py-2 pl-3 pr-2">
      <p id={id} className="min-w-0 flex-1 text-sm text-muted-foreground">
        {text}
      </p>
      <Button
        ref={undoRef}
        type="button"
        variant="ghost"
        size="sm"
        className="shrink-0"
        aria-describedby={id}
        onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
};
