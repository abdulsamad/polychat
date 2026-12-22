import { useRef } from 'react';
import { useAtom, useSetAtom } from 'jotai';

import {
  userSettingsOpenAtom,
  userSettingsScrollTargetAtom,
  vaultUnlockRequestAtom,
  type VaultUnlockRequest,
} from '@/store';
import { cancelPasskeyPrompt } from '@/utils/byok-vault';
import { useIsMobile } from '@/hooks/use-mobile';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import VaultUnlockPanel from '@/components/Vault/VaultUnlockPanel';

/**
 * The one place saved keys are unlocked outside Settings. It opens only when something needs
 * a locked key and a direct passkey prompt was not enough; the rest of the app stays usable.
 */
const VaultUnlockDialog = () => {
  const [request, setRequest] = useAtom(vaultUnlockRequestAtom);
  const setSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const isMobile = useIsMobile();
  const returnFocus = useReturnFocus(() =>
    document.querySelector<HTMLElement>('.composer-shell .tiptap')
  );
  // Keeps the content in place while the dialog animates out.
  const lastRequest = useRef<VaultUnlockRequest | null>(null);
  if (request) lastRequest.current = request;
  const shown = request ?? lastRequest.current;
  // The open request, read when finishing: a toast action can outlive the request it came from.
  const openRequest = useRef(request);
  openRequest.current = request;

  const finish = (unlocked: boolean) => {
    const current = openRequest.current;
    if (!current) return;
    if (!unlocked) cancelPasskeyPrompt();
    current.resolve(unlocked);
    openRequest.current = null;
    setRequest(null);
  };
  const openSettings = () => {
    finish(false);
    setSettingsScrollTarget('byok');
    setSettingsOpen(true);
  };

  const title = 'Unlock your keys';
  // The panel's first line already says what to do, so this is for screen readers only.
  // Unless something other than the model needs them.
  const description = shown?.reason ?? 'Unlock the keys saved in this browser.';
  const descriptionClassName = shown?.reason ? undefined : 'sr-only';
  const panel = shown ? (
    <VaultUnlockPanel
      // Each request starts from its own error, not the last one's state.
      key={shown.id}
      accountId={shown.accountId}
      initialError={shown.error}
      onUnlocked={() => finish(true)}
      onOpenSettings={openSettings}
    />
  ) : null;

  if (isMobile) {
    return (
      <Drawer open={Boolean(request)} onOpenChange={(open) => !open && finish(false)}>
        <DrawerContent {...returnFocus}>
          <DrawerHeader className="text-left">
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription className={descriptionClassName}>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{panel}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => !open && finish(false)}>
      <DialogContent className="max-w-sm gap-5 rounded-2xl" {...returnFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={descriptionClassName}>{description}</DialogDescription>
        </DialogHeader>
        {panel}
      </DialogContent>
    </Dialog>
  );
};

export default VaultUnlockDialog;
