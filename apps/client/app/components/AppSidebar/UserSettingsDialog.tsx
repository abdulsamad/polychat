import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAtom, useSetAtom } from 'jotai';
import { SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { useUser } from '@clerk/react-router';

import {
  byokProviderRequestAtom,
  userSettingsScrollTargetAtom,
  userSettingsScrollTargets,
} from '@/store';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import type { VaultKeyId } from '@/utils/byok-vault';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Drawer, DrawerClose, DrawerContent } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import AppearanceSection from '@/components/AppSidebar/UserSettings/AppearanceSection';
import ByokKeysSection from '@/components/AppSidebar/UserSettings/ByokKeysSection';
import ChatsSection from '@/components/AppSidebar/UserSettings/ChatsSection';
import ConfirmActionDialog from '@/components/AppSidebar/UserSettings/ConfirmActionDialog';
import CustomInstructionsSection from '@/components/AppSidebar/UserSettings/CustomInstructionsSection';
import DangerZoneSection from '@/components/AppSidebar/UserSettings/DangerZoneSection';
import LanguageSection from '@/components/AppSidebar/UserSettings/LanguageSection';
import ThreadDefaultsSection from '@/components/AppSidebar/UserSettings/ThreadDefaultsSection';
import ToolsSection from '@/components/AppSidebar/UserSettings/ToolsSection';
import type { ConfirmState, DangerAction } from '@/components/AppSidebar/UserSettings/shared';
import { useByokSettings } from '@/components/AppSidebar/UserSettings/useByokSettings';
import { useDangerActions } from '@/components/AppSidebar/UserSettings/useDangerActions';
import { useThreadDefaults } from '@/components/AppSidebar/UserSettings/useThreadDefaults';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

interface UserSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the chat import file picker. */
  onImportChats: () => void;
  /**
   * Runs when the content unmounts: once it has closed and animated out, or when the dialog is
   * swapped for the drawer (and on open in development, where StrictMode runs effects twice).
   */
  onContentUnmount?: () => void;
}

const UserSettingsDialog = ({
  open,
  onOpenChange,
  onImportChats,
  onContentUnmount,
}: UserSettingsDialogProps) => {
  const [scrollTarget, setScrollTarget] = useAtom(userSettingsScrollTargetAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const isMobile = useIsMobile();
  const customInstructionsRef = useRef<HTMLElement>(null);
  const byokRef = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLElement>(null);
  const [customInstructionsDraft, setCustomInstructionsDraft] = useState('');
  const [dangerAction, setDangerAction] = useState<DangerAction | null>(null);
  const [providerToRemove, setProviderToRemove] = useState<VaultKeyId | null>(null);
  const [isDangerActionPending, setIsDangerActionPending] = useState(false);
  const confirm: ConfirmState = {
    dangerAction,
    setDangerAction,
    providerToRemove,
    setProviderToRemove,
    isPending: isDangerActionPending,
    setIsPending: setIsDangerActionPending,
  };
  // Going back in the browser closes Settings with a question still open, which must not be there
  // the next time.
  useEffect(() => {
    if (open || isDangerActionPending) return;
    setDangerAction(null);
    setProviderToRemove(null);
  }, [isDangerActionPending, open]);
  const availability = useByokModelAvailability();

  // Form state lives in this shell rather than in the sections: Radix unmounts the
  // dialog content on close, and the original single-component dialog kept these
  // values across close, reopen and mobile/desktop switches.
  const byok = useByokSettings({ open, accountId, confirm });
  const { focusFirecrawl } = byok;
  const focusFirecrawlRef = useRef(focusFirecrawl);
  focusFirecrawlRef.current = focusFirecrawl;
  // The key whose removal was last asked for, to find its field once the row is gone.
  const lastProviderToRemove = useRef(providerToRemove);
  if (providerToRemove) lastProviderToRemove.current = providerToRemove;
  else if (dangerAction) lastProviderToRemove.current = null;

  // Opened by its address, such as after a reload, it starts at the section named there.
  const { section } = useSettingsPanel();
  useEffect(() => {
    const target = userSettingsScrollTargets.find((name) => name === section);
    if (target) setScrollTarget(target);
    // The first load only: presses set the target themselves.
  }, []);

  useEffect(() => {
    if (!open || !scrollTarget) return;

    const frame = requestAnimationFrame(() => {
      const target = {
        'custom-instructions': customInstructionsRef,
        byok: byokRef,
        tools: toolsRef,
      }[scrollTarget];
      target.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // Only links about the Firecrawl key lead here.
      if (scrollTarget === 'tools') focusFirecrawlRef.current();
      setScrollTarget(null);
    });

    return () => cancelAnimationFrame(frame);
  }, [open, scrollTarget, setScrollTarget]);

  const { threadSettings, setThreadSettings, isLoading, unavailableModel } = useThreadDefaults({
    open,
    availability,
    setCustomInstructionsDraft,
  });
  const danger = useDangerActions({
    accountId,
    onOpenChange,
    confirm,
    setThreadSettings,
    setCustomInstructionsDraft,
    clearVaultState: byok.clearVaultState,
  });

  const handleConfirmAction = () => {
    if (providerToRemove) void byok.handleConfirmRemoveKey();
    else if (dangerAction === 'remove-keys') void byok.handleConfirmRemoveSavedKeys();
    else void danger.handleDangerAction();
  };

  /** Tool keys unlock with the provider keys, in their section. */
  const goToUnlock = () => {
    byokRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    byokRef.current
      ?.querySelector<HTMLElement>('[data-unlock-panel] :is(input, button)')
      ?.focus({ preventScroll: true });
  };

  const keysSection = (
    <>
      <ByokKeysSection sectionRef={byokRef} byok={byok} />
      <ToolsSection sectionRef={toolsRef} byok={byok} onUnlock={goToUnlock} />
    </>
  );

  // The header stays put while the sections scroll, so closing is always within reach.
  const settingsHeader = (close?: ReactNode) => (
    <div className="flex shrink-0 items-start gap-3 border-b border-border/60 bg-background px-6 py-5">
      <DialogHeader className="min-w-0 flex-1 text-left">
        <DialogTitle className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <SlidersHorizontalIcon className="size-4" />
          </span>
          Settings
        </DialogTitle>
        <DialogDescription>Personalize PolyChat and choose how new chats begin.</DialogDescription>
      </DialogHeader>
      {close}
    </div>
  );

  const settingsSections = (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-6">
      {/* Signed out, keys are the way to start chatting, so they come first. */}
      {user ? null : keysSection}
      <AppearanceSection />
      <CustomInstructionsSection
        sectionRef={customInstructionsRef}
        customInstructions={customInstructionsDraft}
        setCustomInstructionsDraft={setCustomInstructionsDraft}
      />
      {user ? keysSection : null}
      <LanguageSection />
      <ThreadDefaultsSection
        threadSettings={threadSettings}
        setThreadSettings={setThreadSettings}
        isLoading={isLoading}
        unavailableModel={unavailableModel}
        availability={availability}
        customInstructions={customInstructionsDraft}
        onOpenSettings={setScrollTarget}
        onAddProviderKey={(provider) => {
          setByokProviderRequest(provider);
          setScrollTarget('byok');
        }}
      />
      <ChatsSection onImport={onImportChats} />
      <DangerZoneSection isPending={isDangerActionPending} onRequestAction={setDangerAction} />
      <ConfirmActionDialog
        confirm={confirm}
        onConfirm={handleConfirmAction}
        getFallbackFocus={() =>
          (lastProviderToRemove.current === 'firecrawl'
            ? byok.toolKeyInputRef
            : byok.apiKeyInputRef
          ).current
        }
      />
    </div>
  );

  if (isMobile) {
    // The drawer is built on the same dialog primitives, so the header's title labels it.
    // autoFocus lands on the close button, not a field, so no keyboard pops up on open.
    return (
      <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground autoFocus>
        <DrawerContent
          className="max-h-[92dvh] rounded-t-2xl border-t border-border/70 bg-background p-0 shadow-[0_-12px_32px_hsl(var(--foreground)/0.08)] [&>div:first-child]:mb-3"
          onCloseAutoFocus={() => {
            onContentUnmount?.();
            // Opened from the sidebar sheet, which closed first: focus has nowhere to return, so
            // the sidebar toggle that opens the sheet again takes it.
            requestAnimationFrame(() => {
              if (document.activeElement !== document.body) return;
              document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus();
            });
          }}>
          {settingsHeader(
            <DrawerClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-mr-2 -mt-1 size-11 shrink-0 text-muted-foreground">
                <XIcon className="size-5" />
                <span className="sr-only">Close settings</span>
              </Button>
            </DrawerClose>
          )}
          <div className="min-h-0 overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            {settingsSections}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[min(46rem,calc(100dvh-2rem))] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl border-border/70 p-0"
        onCloseAutoFocus={() => onContentUnmount?.()}>
        {/* Room for the dialog's own close button, top right. */}
        {settingsHeader(<span className="size-6 shrink-0" aria-hidden="true" />)}
        <div className="min-h-0 flex-1 overflow-y-auto">{settingsSections}</div>
      </DialogContent>
    </Dialog>
  );
};

export default UserSettingsDialog;
