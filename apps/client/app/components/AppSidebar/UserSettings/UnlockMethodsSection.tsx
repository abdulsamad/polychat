import { KeyRoundIcon, LockKeyholeIcon, ShieldCheckIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import SettingsCard from '@/components/SettingsCard';
import { Spinner } from '@/components/ui/spinner';
import {
  PassphraseForm,
  PasskeyConfirm,
  SetupError,
} from '@/components/AppSidebar/UserSettings/KeyControls';
import type { ByokSettings } from '@/components/AppSidebar/UserSettings/useByokSettings';

interface UnlockMethodsSectionProps {
  byok: ByokSettings;
  onLock: () => void;
}

const addedOn = (createdAt: number) =>
  createdAt
    ? `Added ${new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(createdAt)}`
    : 'Added earlier';

/** How the saved keys, provider and tool ones, are unlocked. Shown only while they are unlocked. */
const UnlockMethodsSection = ({ byok, onLock }: UnlockMethodsSectionProps) => {
  const {
    vaultExists,
    vaultUnlocked,
    unlockMethods,
    passkeyOffered,
    passkeyStep,
    passphraseFormFor,
    setupError,
    changePassphraseRef,
    handleAddPasskey,
    handleRemovePasskey,
    openPassphraseForm,
    handleRemovePassphrase,
    handleRemoveSavedKeys,
  } = byok;
  if (!vaultExists || !vaultUnlocked || !unlockMethods) return null;
  const { passkeys, hasPassphrase, canRemovePassphrase } = unlockMethods;
  const isAddingPasskey = passkeyStep.status === 'pending' && passkeyStep.forVault === 'existing';

  return (
    <SettingsCard
      name="unlock"
      icon={ShieldCheckIcon}
      title="Ways to unlock"
      description="Any of these opens all the keys saved on this device, tool keys too."
      hasRows>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
        {passkeys.map(({ id, label, createdAt, canRemove }) => (
          <div
            key={id}
            className="flex items-center gap-2 rounded-md border border-border/60 bg-(--glass-inset) p-2.5">
            <KeyRoundIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-sm">
              {label}
              <span className="ml-2 text-xs text-muted-foreground">{addedOn(createdAt)}</span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-muted-foreground hover:text-destructive pointer-coarse:size-11"
              aria-label={`Remove ${label} passkey`}
              title={canRemove ? 'Remove passkey' : 'Add another way to unlock first'}
              disabled={!canRemove}
              onClick={() => void handleRemovePasskey(id)}>
              <XIcon className="size-4" />
            </Button>
          </div>
        ))}
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-(--glass-inset) p-2.5">
          <LockKeyholeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-sm">
            {passkeys.length ? 'Backup passphrase' : 'Passphrase'}
            <span className="text-xs text-muted-foreground">{hasPassphrase ? 'On' : 'Off'}</span>
          </span>
          {passphraseFormFor !== 'existing' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              ref={changePassphraseRef}
              aria-label={`${hasPassphrase ? 'Change' : 'Add'} passphrase`}
              className="h-7 px-2 pointer-coarse:h-11"
              onClick={() => openPassphraseForm('existing')}>
              {hasPassphrase ? 'Change' : 'Add'}
            </Button>
          ) : null}
          {hasPassphrase ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-muted-foreground hover:text-destructive pointer-coarse:size-11"
              aria-label="Remove passphrase"
              title={
                canRemovePassphrase
                  ? 'Remove passphrase'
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
            className="justify-self-start pointer-coarse:h-11 active:scale-[0.97]"
            disabled={passkeyStep.status === 'pending'}
            onClick={() => void handleAddPasskey()}>
            {isAddingPasskey ? <Spinner aria-hidden="true" /> : <KeyRoundIcon aria-hidden="true" />}
            {isAddingPasskey ? 'Waiting for passkey...' : 'Add a passkey'}
          </Button>
        ) : null}
        <SetupError problem={setupError} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={onLock}>
          Lock keys
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-destructive pointer-coarse:h-11"
          onClick={handleRemoveSavedKeys}>
          Remove saved keys
        </Button>
      </div>
    </SettingsCard>
  );
};

export default UnlockMethodsSection;
