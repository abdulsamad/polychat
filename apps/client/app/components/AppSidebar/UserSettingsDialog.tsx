import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAtom, useSetAtom, useStore } from 'jotai';
import { SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { useUser } from '@/hooks/useAccount';
import { toast } from 'sonner';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  byokProviderRequestAtom,
  messagesAtom,
  threadAssistantAtom,
  threadAtom,
  updateThreadSettingsAtom,
  userSettingsScrollTargetAtom,
  userSettingsScrollTargets,
  type AssistantForm,
} from '@/store';
import { toAssistantSettings, type Assistant } from '@/utils/assistants';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import type { ByokProvider, VaultKeyId } from '@/utils/byok-vault';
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
import AssistantsSection from '@/components/AppSidebar/UserSettings/AssistantsSection';
import AppearanceSection from '@/components/AppSidebar/UserSettings/AppearanceSection';
import BackupSection from '@/components/AppSidebar/UserSettings/BackupSection';
import ByokKeysSection from '@/components/AppSidebar/UserSettings/ByokKeysSection';
import ChatsSection from '@/components/AppSidebar/UserSettings/ChatsSection';
import ConfirmActionDialog from '@/components/AppSidebar/UserSettings/ConfirmActionDialog';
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

const DRAFT_TOAST = 'assistant-draft';

/** The composer after a save with a mouse; on touch it would open the keyboard, so a button. */
const focusChatAfterForm = (savedId?: string) => {
  const hasMouse = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const selectors = [
    savedId && hasMouse && '.composer-editor',
    savedId && `[data-assistant="${CSS.escape(savedId)}"]`,
    '[data-new-assistant]',
    '[data-chat-settings]',
  ];
  for (const selector of selectors) {
    const target = selector && document.querySelector<HTMLElement>(selector);
    if (target) {
      target.focus({ preventScroll: true });
      return;
    }
  }
};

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
  const appearanceRef = useRef<HTMLElement>(null);
  const assistantsRef = useRef<HTMLElement>(null);
  const byokRef = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLElement>(null);
  const languageRef = useRef<HTMLElement>(null);
  const defaultsRef = useRef<HTMLElement>(null);
  const chatsRef = useRef<HTMLElement>(null);
  const backupRef = useRef<HTMLElement>(null);
  const dangerRef = useRef<HTMLElement>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const store = useStore();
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
  const { pickForChat } = useAssistantPicker(availability);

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
  const { section, openSettings } = useSettingsPanel();
  useEffect(() => {
    const target =
      // What the section was called before; links to it still work.
      section === 'custom-instructions'
        ? 'assistants'
        : userSettingsScrollTargets.find((name) => name === section);
    if (target) setScrollTarget(target);
    // The first load only: presses set the target themselves.
  }, []);

  useEffect(() => {
    if (!open || !scrollTarget) return;

    const frame = requestAnimationFrame(() => {
      const target = {
        appearance: appearanceRef,
        assistants: assistantsRef,
        byok: byokRef,
        tools: toolsRef,
        language: languageRef,
        defaults: defaultsRef,
        chats: chatsRef,
        backup: backupRef,
        danger: dangerRef,
      }[scrollTarget].current;
      target?.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
      // Tab goes on from here, not from the top. A field that has the focus already keeps it.
      if (!target?.contains(document.activeElement)) target?.focus({ preventScroll: true });
      // Only links about the Firecrawl key lead here.
      if (scrollTarget === 'tools') focusFirecrawlRef.current();
      setScrollTarget(null);
    });

    return () => cancelAnimationFrame(frame);
  }, [open, scrollTarget, setScrollTarget]);

  const { threadSettings, setThreadSettings, isLoading, unavailableModel } = useThreadDefaults({
    open,
    availability,
  });
  const danger = useDangerActions({
    accountId,
    onOpenChange,
    confirm,
    setThreadSettings,
    clearVaultState: byok.clearVaultState,
  });

  const handleConfirmAction = () => {
    if (providerToRemove) void byok.handleConfirmRemoveKey();
    else if (dangerAction === 'remove-keys') void byok.handleConfirmRemoveSavedKeys();
    else void danger.handleDangerAction();
  };

  // Settings hides toasts from screen readers and keeps their actions from being pressed, so
  // what an assistant has to say waits until it has closed.
  const afterClose = useRef<{ run: () => void; isDraftToast?: boolean } | null>(null);
  // The dialog has no trigger to give focus back to, so a chat that opened the form gets it here.
  const returnsToChat = useRef<{ savedId?: string } | null>(null);
  const isOpenRef = useRef(open);
  isOpenRef.current = open;
  const runAfterClose = () => {
    const pending = afterClose.current;
    afterClose.current = null;
    pending?.run();
  };
  const returnFocus = useReturnFocus(
    () =>
      document.querySelector<HTMLElement>('.composer-editor') ??
      document.querySelector<HTMLElement>('[data-sidebar="trigger"]')
  );
  const handleContentUnmount = () => {
    onContentUnmount?.();
    if (returnsToChat.current && !isOpenRef.current) {
      focusChatAfterForm(returnsToChat.current.savedId);
      returnsToChat.current = null;
    }
    runAfterClose();
  };
  const wasOpen = useRef(open);
  useEffect(() => {
    const hasClosed = wasOpen.current && !open;
    const hasOpened = !wasOpen.current && open;
    wasOpen.current = open;
    const form = store.get(assistantFormAtom);
    if (hasOpened) {
      toast.dismiss(DRAFT_TOAST);
      returnsToChat.current = form?.threadId ? {} : null;
      // Opened again before it had finished closing: a save still has to reach its chat.
      if (afterClose.current?.isDraftToast) afterClose.current = null;
      runAfterClose();
    }
    if (!hasClosed || !form) return;
    if (!store.get(assistantDraftsAtom)[form.id ?? '']) {
      store.set(assistantFormAtom, null);
      return;
    }
    store.set(assistantFormAtom, { ...form, focus: false });
    const showDraftToast = () =>
      toast("Your assistant isn't saved yet", {
        id: DRAFT_TOAST,
        duration: 10_000,
        action: {
          label: 'Keep editing',
          onClick: () => {
            store.set(assistantFormAtom, (current) => current && { ...current, focus: true });
            openSettings('assistants');
          },
        },
      });
    afterClose.current = { run: showDraftToast, isDraftToast: true };
  }, [open, openSettings, store]);

  const addProviderKey = (provider: ByokProvider) => {
    setByokProviderRequest(provider);
    setScrollTarget('byok');
  };

  /** Written from a chat, it goes back to that chat, which uses a new one at once. */
  const handleSavedFromChat = (assistant: Assistant, form: AssistantForm) => {
    if (!form.threadId || store.get(threadAtom)?.id !== form.threadId) return false;
    returnsToChat.current = { savedId: assistant.id };
    const applyToChat = () => {
      if (form.id) {
        // The chat's reference carries the name, which may have changed.
        if (store.get(threadAssistantAtom)?.id === assistant.id) {
          store.set(updateThreadSettingsAtom, toAssistantSettings(assistant));
        }
        toast.success(`${assistant.name} updated`);
        return;
      }
      void pickForChat(assistant).then((outcome) => {
        // An empty chat shows it above the composer.
        const notice = store.get(messagesAtom).length ? outcome : undefined;
        const provider = notice?.provider;
        toast.success(`${assistant.name} is ready`, {
          description: notice?.text,
          action: provider && {
            label: provider === 'ollama' ? 'Add your server' : 'Add your key',
            onClick: () => {
              setByokProviderRequest(provider);
              openSettings('byok');
            },
          },
        });
      });
    };
    afterClose.current = { run: applyToChat };
    onOpenChange(false);
    return true;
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
      <AppearanceSection sectionRef={appearanceRef} />
      <AssistantsSection
        sectionRef={assistantsRef}
        textModels={availability.textModels}
        onAddProviderKey={addProviderKey}
        onFormOpen={() => setScrollTarget('assistants')}
        onSavedFromChat={handleSavedFromChat}
      />
      {user ? keysSection : null}
      <LanguageSection sectionRef={languageRef} />
      <ThreadDefaultsSection
        sectionRef={defaultsRef}
        threadSettings={threadSettings}
        setThreadSettings={setThreadSettings}
        isLoading={isLoading}
        unavailableModel={unavailableModel}
        availability={availability}
        onOpenAssistantForm={(id) => {
          store.set(assistantFormAtom, { id, focus: true });
          setScrollTarget('assistants');
        }}
        onOpenSettings={setScrollTarget}
        onAddProviderKey={addProviderKey}
      />
      <ChatsSection sectionRef={chatsRef} onImport={onImportChats} />
      <BackupSection
        sectionRef={backupRef}
        isBackingUp={isBackingUp}
        onBackingUpChange={setIsBackingUp}
      />
      <DangerZoneSection
        sectionRef={dangerRef}
        isPending={isDangerActionPending}
        onRequestAction={setDangerAction}
      />
      <ConfirmActionDialog
        confirm={confirm}
        onConfirm={handleConfirmAction}
        onBackUp={() => setIsBackingUp(true)}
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
            handleContentUnmount();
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
        onOpenAutoFocus={returnFocus.onOpenAutoFocus}
        onCloseAutoFocus={(event) => {
          // Still open, it is being swapped for the drawer.
          if (!isOpenRef.current) returnFocus.onCloseAutoFocus(event);
          // After it, as a chat that opened the assistant form has its own place for the focus.
          handleContentUnmount();
        }}>
        {/* Room for the dialog's own close button, top right. */}
        {settingsHeader(<span className="size-6 shrink-0" aria-hidden="true" />)}
        <div className="relative min-h-0 flex-1 overflow-y-auto">{settingsSections}</div>
      </DialogContent>
    </Dialog>
  );
};

export default UserSettingsDialog;
