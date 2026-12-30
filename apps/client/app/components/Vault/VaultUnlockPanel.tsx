import { useEffect, useId, useRef, useState } from 'react';
import { KeyRoundIcon } from 'lucide-react';
import { useAnimate, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';

import { cn } from '@/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { focusOnceOpen } from '@/utils/focus-once-open';
import { ignoreStrayPresses } from '@/utils/ignore-stray-presses';
import {
  getVaultUnlockMethods,
  subscribeVault,
  unlockWithPasskey,
  unlockWithPassphrase,
  unsupportedPasskeyTitle,
  VaultError,
  type VaultUnlockMethods,
} from '@/utils/byok-vault';

interface VaultUnlockPanelProps {
  accountId: string;
  /** False once what holds the panel is closing, so a check still running unlocks nothing. */
  isOpen?: boolean;
  /** Why a passkey prompt that already ran did not unlock. */
  initialError?: VaultError;
  onUnlocked?: () => void;
  /** Shown when the keys cannot be unlocked here, so they can be removed and added again. */
  onOpenSettings?: () => void;
  /** Whether the passphrase field takes the focus unasked. Asked for, it always does. */
  autoFocus?: boolean;
  className?: string;
}

const AUTO_CHECK_DELAY = 400;
const NON_EDITING_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape']);

// A spinner that appears only when the wait is long enough to notice.
const useDelayedFlag = (active: boolean, delay = 300) => {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [active, delay]);
  return shown;
};

const toVaultError = (error: unknown) =>
  error instanceof VaultError
    ? error
    : new VaultError('failed', 'Your keys could not be unlocked.');

/** Errors after which the passkey is unlikely to work on a retry. */
const isPasskeyDead = (error: VaultError | undefined, cancelCount: number) =>
  error?.code === 'no-prf' ||
  error?.code === 'wrong-secret' ||
  error?.code === 'unsupported' ||
  (error?.code === 'cancelled' && cancelCount >= 2);

const describeError = (error: VaultError, cancelCount: number, hasPassphrase: boolean) => {
  switch (error.code) {
    case 'cancelled':
      return cancelCount >= 2 ? "Can't find your passkey?" : "Unlock didn't finish.";
    case 'no-prf':
      // The passphrase field shows below when there is one; otherwise the way out does.
      return `${unsupportedPasskeyTitle(error.managerName)}.${
        hasPassphrase ? ' Unlock with your passphrase.' : ''
      }`;
    case 'wrong-secret':
      return "Your passkey couldn't unlock your keys.";
    case 'unsupported':
      return "Passkeys aren't available on this page.";
    default:
      return error.message;
  }
};

/**
 * Unlocks saved keys with a passkey or the passphrase. The two never mix: the passphrase path
 * never starts a passkey prompt. A correct passphrase unlocks as it is typed; a wrong one is
 * reported only when submitted.
 */
const VaultUnlockPanel = ({
  accountId,
  isOpen = true,
  initialError,
  onUnlocked,
  onOpenSettings,
  autoFocus = true,
  className,
}: VaultUnlockPanelProps) => {
  const [methods, setMethods] = useState<VaultUnlockMethods | null>(null);
  const [error, setError] = useState<VaultError | undefined>(initialError);
  const [cancelCount, setCancelCount] = useState(initialError?.code === 'cancelled' ? 1 : 0);
  const [pending, setPending] = useState<'passkey' | 'passphrase' | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [choosePassphrase, setChoosePassphrase] = useState(false);
  const passphraseRef = useRef<HTMLInputElement>(null);
  // A password manager can fill the field unasked, which must not unlock anything by itself.
  const hasInteracted = useRef(false);
  const autoCheck = useRef<AbortController | null>(null);
  const messageId = useId();
  const [fieldScope, animateField] = useAnimate<HTMLDivElement>();
  const reduceMotion = useReducedMotion();
  const showSpinner = useDelayedFlag(pending !== null);

  useEffect(() => {
    const refresh = () => void getVaultUnlockMethods(accountId).then(setMethods);
    refresh();
    return subscribeVault(refresh);
  }, [accountId]);

  const hasPasskey = Boolean(methods?.passkeys.length);
  const hasPassphrase = Boolean(methods?.hasPassphrase);
  const passkeyDead = isPasskeyDead(error, cancelCount);
  const showPassphraseField = hasPassphrase && (!hasPasskey || choosePassphrase || passkeyDead);
  const isStuck = methods !== null && !hasPassphrase && (!hasPasskey || passkeyDead);

  useEffect(() => {
    if (showPassphraseField && (autoFocus || choosePassphrase || passkeyDead))
      return focusOnceOpen(passphraseRef.current);
  }, [showPassphraseField]);

  const cancelAutoCheck = () => {
    autoCheck.current?.abort();
    autoCheck.current = null;
  };

  useEffect(() => {
    if (!isOpen) cancelAutoCheck();
    return cancelAutoCheck;
  }, [accountId, isOpen]);

  const finish = (method: 'passkey' | 'passphrase', afterPasskeyFailure = false) => {
    setPassphrase('');
    onUnlocked?.();
    // Settings shows and announces the change itself: toasts can't be read or pressed there.
    if (!onOpenSettings || method === 'passkey') return;
    if (afterPasskeyFailure) {
      toast('Unlocked with your passphrase', {
        action: { label: 'Set up passkey', onClick: onOpenSettings },
      });
    } else {
      toast.success('Keys unlocked');
    }
  };

  const unlockPasskey = async () => {
    if (pending) return;
    cancelAutoCheck();
    setPending('passkey');
    try {
      await unlockWithPasskey(accountId);
      finish('passkey');
    } catch (caught) {
      const next = toVaultError(caught);
      if (next.code === 'busy') return;
      setError(next);
      setCancelCount((count) => (next.code === 'cancelled' ? count + 1 : count));
    } finally {
      setPending(null);
    }
  };

  const scheduleAutoCheck = (value: string) => {
    cancelAutoCheck();
    if (pending || !value || !hasInteracted.current) return;
    const check = new AbortController();
    autoCheck.current = check;
    const field = passphraseRef.current;
    const afterPasskeyFailure = hasPasskey && passkeyDead;
    const timer = window.setTimeout(async () => {
      try {
        await unlockWithPassphrase(accountId, value, check.signal);
      } catch {
        // Still typing, as far as we know. Submitting says what is wrong.
        return;
      }
      ignoreStrayPresses(field);
      finish('passphrase', afterPasskeyFailure);
    }, AUTO_CHECK_DELAY);
    check.signal.addEventListener('abort', () => window.clearTimeout(timer));
  };

  const unlockPassphrase = async () => {
    if (pending || !passphrase) return;
    cancelAutoCheck();
    setPending('passphrase');
    const afterPasskeyFailure = hasPasskey && passkeyDead;
    try {
      await unlockWithPassphrase(accountId, passphrase);
      finish('passphrase', afterPasskeyFailure);
    } catch (caught) {
      setError(toVaultError(caught));
      passphraseRef.current?.select();
      if (!reduceMotion && fieldScope.current) {
        void animateField(
          fieldScope.current,
          { x: [0, -6, 6, -4, 4, 0] },
          { duration: 0.3, ease: 'easeOut' }
        );
      }
    } finally {
      setPending(null);
    }
  };

  const message = error
    ? describeError(error, cancelCount, hasPassphrase)
    : hasPasskey
      ? 'Use your passkey to unlock your saved keys.'
      : 'Enter your passphrase to unlock your saved keys.';

  return (
    <div className={cn('grid gap-3', className)}>
      {/* Live from the start, so a new error is announced when its text arrives. */}
      <p
        id={messageId}
        aria-live="polite"
        className={cn('text-sm', error ? 'text-destructive' : 'text-muted-foreground')}>
        {methods ? message : ' '}
      </p>

      {hasPasskey && !passkeyDead ? (
        <Button
          type="button"
          className="h-11 rounded-xl active:scale-[0.97]"
          disabled={pending !== null}
          onClick={() => void unlockPasskey()}>
          {pending === 'passkey' && showSpinner ? (
            <Spinner aria-hidden="true" />
          ) : (
            <KeyRoundIcon aria-hidden="true" />
          )}
          {pending === 'passkey' ? 'Waiting for passkey...' : 'Unlock with passkey'}
        </Button>
      ) : null}

      {showPassphraseField ? (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void unlockPassphrase();
          }}>
          <div ref={fieldScope}>
            <Input
              ref={passphraseRef}
              type="password"
              value={passphrase}
              onPointerDown={(event) => {
                if (event.isTrusted) hasInteracted.current = true;
              }}
              // Extensions fill with untrusted events. Chromium's own autofill sends a trusted
              // keydown, but a plain Event rather than a KeyboardEvent.
              onKeyDown={(event) => {
                if (
                  event.isTrusted &&
                  event.nativeEvent instanceof KeyboardEvent &&
                  !NON_EDITING_KEYS.has(event.key)
                )
                  hasInteracted.current = true;
              }}
              onChange={(event) => {
                setPassphrase(event.target.value);
                if (error?.code === 'wrong-passphrase') setError(undefined);
                scheduleAutoCheck(event.target.value);
              }}
              placeholder="Passphrase"
              aria-label="Passphrase"
              aria-invalid={error?.code === 'wrong-passphrase' || undefined}
              aria-describedby={messageId}
              autoComplete="current-password"
              // Read-only, not disabled, so focus stays here and a wrong entry can be retyped.
              readOnly={pending !== null}
              className="h-11 rounded-xl"
            />
          </div>
          <Button
            type="submit"
            variant={hasPasskey && !passkeyDead ? 'secondary' : 'default'}
            className="h-11 rounded-xl active:scale-[0.97]"
            disabled={pending !== null || !passphrase}>
            {pending === 'passphrase' && showSpinner ? <Spinner aria-hidden="true" /> : null}
            Unlock with passphrase
          </Button>
        </form>
      ) : hasPassphrase && hasPasskey ? (
        <Button
          type="button"
          variant="ghost"
          className="h-10 rounded-xl text-muted-foreground"
          disabled={pending !== null}
          onClick={() => setChoosePassphrase(true)}>
          Use passphrase
        </Button>
      ) : null}

      {hasPasskey && passkeyDead ? (
        <Button
          type="button"
          variant="ghost"
          className="h-10 rounded-xl text-muted-foreground"
          disabled={pending !== null}
          onClick={() => {
            setError(undefined);
            setCancelCount(0);
            void unlockPasskey();
          }}>
          Try passkey again
        </Button>
      ) : null}

      {isStuck ? (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            Remove these keys in Settings, then add them again from the provider.
          </p>
          {onOpenSettings ? (
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl"
              onClick={onOpenSettings}>
              Open Settings
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export default VaultUnlockPanel;
