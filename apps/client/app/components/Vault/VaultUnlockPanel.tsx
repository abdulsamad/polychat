import { useEffect, useId, useRef, useState } from 'react';
import { KeyRoundIcon } from 'lucide-react';
import { useAnimate, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';

import { cn } from '@/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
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
  /** Why a passkey prompt that already ran did not unlock. */
  initialError?: VaultError;
  onUnlocked?: () => void;
  /** Shown when the keys cannot be unlocked here, so they can be removed and added again. */
  onOpenSettings?: () => void;
  className?: string;
}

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
 * never starts a passkey prompt.
 */
const VaultUnlockPanel = ({
  accountId,
  initialError,
  onUnlocked,
  onOpenSettings,
  className,
}: VaultUnlockPanelProps) => {
  const [methods, setMethods] = useState<VaultUnlockMethods | null>(null);
  const [error, setError] = useState<VaultError | undefined>(initialError);
  const [cancelCount, setCancelCount] = useState(initialError?.code === 'cancelled' ? 1 : 0);
  const [pending, setPending] = useState<'passkey' | 'passphrase' | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [choosePassphrase, setChoosePassphrase] = useState(false);
  const passphraseRef = useRef<HTMLInputElement>(null);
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
    const field = passphraseRef.current;
    if (!showPassphraseField || !field) return;
    // Waits for the dialog or drawer to finish opening: a keyboard that opens while a drawer
    // slides up makes vaul size the drawer from its mid-slide position, so it stops short.
    const surface = field.closest<HTMLElement>('[role="dialog"]');
    const opening = surface?.getAnimations().map((animation) => animation.finished) ?? [];
    let cancelled = false;
    void Promise.allSettled(opening).then(() => {
      if (cancelled || !field.isConnected || surface?.dataset.state === 'closed') return;
      field.focus();
    });
    return () => {
      cancelled = true;
    };
  }, [showPassphraseField]);

  const finish = (afterPasskeyFailure: boolean) => {
    setPassphrase('');
    onUnlocked?.();
    if (afterPasskeyFailure && onOpenSettings) {
      toast('Unlocked with your passphrase', {
        action: { label: 'Set up passkey', onClick: onOpenSettings },
      });
    }
  };

  const unlockPasskey = async () => {
    if (pending) return;
    setPending('passkey');
    try {
      await unlockWithPasskey(accountId);
      finish(false);
    } catch (caught) {
      const next = toVaultError(caught);
      if (next.code === 'busy') return;
      setError(next);
      setCancelCount((count) => (next.code === 'cancelled' ? count + 1 : count));
    } finally {
      setPending(null);
    }
  };

  const unlockPassphrase = async () => {
    if (pending || !passphrase) return;
    setPending('passphrase');
    const afterPasskeyFailure = hasPasskey && passkeyDead;
    try {
      await unlockWithPassphrase(accountId, passphrase);
      finish(afterPasskeyFailure);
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
              onChange={(event) => {
                setPassphrase(event.target.value);
                if (error?.code === 'wrong-passphrase') setError(undefined);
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
