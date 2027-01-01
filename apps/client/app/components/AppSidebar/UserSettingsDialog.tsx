import { useEffect, useRef, useState } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { XIcon } from 'lucide-react';
import { useUser } from '@/hooks/useAccount';
import { toast } from 'sonner';

import type { profilesType } from 'utils';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  assistantsAtom,
  byokProviderRequestAtom,
  hasMessagesAtom,
  messagesAtom,
  threadAssistantAtom,
  threadAtom,
  updateThreadSettingsAtom,
  userSettingsScrollTargetAtom,
  workspaceReadyAtom,
  type AssistantForm,
} from '@/store';
import { memoryDraftAtom, memoryEditsAtom, settleMemoriesAtom } from '@/store/memories';
import {
  findAssistant,
  getActiveProfile,
  toAssistantSettings,
  type Assistant,
} from '@/utils/assistants';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { isEditChanged } from '@/utils/memories';
import { restoreReportAtom, runningRestoreAtom } from '@/utils/backup/running-restore';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { scrollToSection } from '@/utils/scroll-to-section';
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
import { cn } from '@/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import AssistantsSection from '@/components/AppSidebar/UserSettings/AssistantsSection';
import AppearanceSection from '@/components/AppSidebar/UserSettings/AppearanceSection';
import BuiltInAssistantsSection from '@/components/AppSidebar/UserSettings/BuiltInAssistantsSection';
import BackupSection from '@/components/AppSidebar/UserSettings/BackupSection';
import ByokKeysSection from '@/components/AppSidebar/UserSettings/ByokKeysSection';
import ChatsSection from '@/components/AppSidebar/UserSettings/ChatsSection';
import ConfirmActionDialog from '@/components/AppSidebar/UserSettings/ConfirmActionDialog';
import DangerZoneSection from '@/components/AppSidebar/UserSettings/DangerZoneSection';
import InstallSection from '@/components/AppSidebar/UserSettings/InstallSection';
import LanguageSection from '@/components/AppSidebar/UserSettings/LanguageSection';
import MemoriesSection from '@/components/AppSidebar/UserSettings/MemoriesSection';
import ReadAloudSection from '@/components/AppSidebar/UserSettings/ReadAloudSection';
import UnlockMethodsSection from '@/components/AppSidebar/UserSettings/UnlockMethodsSection';
import VoiceInputSection from '@/components/AppSidebar/UserSettings/VoiceInputSection';
import {
  readSettingsPage,
  readSettingsSection,
  settingsPages,
  type SettingsEntry,
  type SettingsPageId,
} from '@/components/AppSidebar/UserSettings/pages';
import { SavedStatus, useSavedStatus } from '@/components/AppSidebar/UserSettings/SavedStatus';
import SettingsNav from '@/components/AppSidebar/UserSettings/SettingsNav';
import SettingsPagePanel from '@/components/AppSidebar/UserSettings/SettingsPagePanel';
import SettingsSearch from '@/components/AppSidebar/UserSettings/SettingsSearch';
import ThreadDefaultsSection from '@/components/AppSidebar/UserSettings/ThreadDefaultsSection';
import ToolsSection from '@/components/AppSidebar/UserSettings/ToolsSection';
import type { ConfirmState, DangerAction } from '@/components/AppSidebar/UserSettings/shared';
import { useByokSettings } from '@/components/AppSidebar/UserSettings/useByokSettings';
import { useDangerActions } from '@/components/AppSidebar/UserSettings/useDangerActions';
import { useThreadDefaults } from '@/components/AppSidebar/UserSettings/useThreadDefaults';
import { useSettingsPanel, useUrlPanel } from '@/hooks/useUrlPanel';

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
const DESCRIPTION = 'Personalize PolyChat and choose how new chats begin.';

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
  const contentRef = useRef<HTMLDivElement>(null);
  const appearanceRef = useRef<HTMLElement>(null);
  const installRef = useRef<HTMLElement>(null);
  const assistantsRef = useRef<HTMLElement>(null);
  const byokRef = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLElement>(null);
  const languageRef = useRef<HTMLElement>(null);
  const readAloudRef = useRef<HTMLElement>(null);
  const voiceInputRef = useRef<HTMLElement>(null);
  const memoriesRef = useRef<HTMLElement>(null);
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
  const { pickForChat, pickProfileForChat, preparePreferredModel } =
    useAssistantPicker(availability);
  const assistants = useAtomValue(assistantsAtom);
  const workspaceReady = useAtomValue(workspaceReadyAtom);

  // Form state lives in this shell rather than in the sections: Radix unmounts the
  // dialog content on close, and the original single-component dialog kept these
  // values across close, reopen and mobile/desktop switches.
  const { saved, showSaved, showDone } = useSavedStatus();
  const byok = useByokSettings({ open, accountId, confirm, onDone: showDone });
  const { focusFirecrawl } = byok;
  const focusFirecrawlRef = useRef(focusFirecrawl);
  focusFirecrawlRef.current = focusFirecrawl;
  // The key whose removal was last asked for, to find its field once the row is gone.
  const lastProviderToRemove = useRef(providerToRemove);
  if (providerToRemove) lastProviderToRemove.current = providerToRemove;
  else if (dangerAction) lastProviderToRemove.current = null;

  // Signed out, keys are the way to start chatting, so they come first.
  const pages = user
    ? settingsPages
    : [...settingsPages].sort((a, b) => Number(b.id === 'keys') - Number(a.id === 'keys'));
  const { section, openSettings } = useSettingsPanel();
  const { open: setAddress } = useUrlPanel('settings');
  const [page, setPage] = useState<SettingsPageId>('general');
  const [query, setQuery] = useState('');
  const isSearching = query.trim() !== '';

  // Set while rendering, so a page is on screen before anything on it is given the focus.
  const [shownOpen, setShownOpen] = useState(false);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      // A restore that went on while this was closed is what to come back to.
      const isRestoring = store.get(runningRestoreAtom) || store.get(restoreReportAtom);
      setPage(readSettingsPage(section) ?? (isRestoring ? 'data' : pages[0].id));
      setQuery('');
    }
  }
  const targetPage = readSettingsPage(scrollTarget);
  if (targetPage && targetPage !== page) setPage(targetPage);

  // Opened by its address, such as after a reload, it starts at the section named there.
  useEffect(() => {
    const target = readSettingsSection(section);
    if (target) setScrollTarget(target);
    // The first load only: presses set the target themselves.
  }, []);

  const showPage = (next: SettingsPageId) => {
    setPage(next);
    setAddress(next);
  };

  // The card a search result is in, which is pointed out once it is in view.
  const foundCard = useRef<{ name?: string } | null>(null);
  const showFound = ({ section: target, card, isPage }: SettingsEntry) => {
    foundCard.current = isPage ? null : { name: card };
    setQuery('');
    openSettings(target);
  };

  useEffect(() => {
    if (!open || !scrollTarget) return;

    const frame = requestAnimationFrame(() => {
      const sectionElement = {
        appearance: appearanceRef,
        install: installRef,
        assistants: assistantsRef,
        byok: byokRef,
        tools: toolsRef,
        language: languageRef,
        'read-aloud': readAloudRef,
        'voice-input': voiceInputRef,
        memories: memoriesRef,
        defaults: defaultsRef,
        chats: chatsRef,
        backup: backupRef,
        danger: dangerRef,
      }[scrollTarget].current;
      const found = foundCard.current;
      foundCard.current = null;
      const target =
        (found?.name &&
          sectionElement
            ?.closest('.settings-page')
            ?.querySelector<HTMLElement>(`[data-setting="${found.name}"]`)) ||
        sectionElement;
      if (target) scrollToSection(target);
      // Tab goes on from here, not from the top. A field that has the focus already keeps it.
      if (!target?.contains(document.activeElement)) target?.focus({ preventScroll: true });
      if (found) {
        target?.animate(
          [{ boxShadow: '0 0 0 2px hsl(var(--ring))' }, { boxShadow: '0 0 0 2px transparent' }],
          { duration: 900, delay: 300, fill: 'backwards', easing: 'ease' }
        );
      }
      // Only links about the Firecrawl key lead here.
      if (scrollTarget === 'tools') focusFirecrawlRef.current();
      setScrollTarget(null);
    });

    return () => cancelAnimationFrame(frame);
  }, [open, scrollTarget, setScrollTarget]);

  // Nothing is stored on a page that opens no chats, such as the one for an unknown address.
  const showStored = () => {
    if (store.get(workspaceReadyAtom)) showSaved();
  };
  const defaults = useThreadDefaults({
    open,
    availability,
    preparePreferredModel,
    onSaved: showStored,
  });
  const { threadSettings, setThreadSettings, isLoading, unavailableModel } = defaults;
  // An empty chat counts as a new one: "New chat" leads back to it. So one left open takes the
  // assistant too, unless it was left or written in while a key was being unlocked.
  const getEmptyChatId = () =>
    store.get(workspaceReadyAtom) && !store.get(hasMessagesAtom)
      ? store.get(threadAtom)?.id
      : undefined;
  const pickBuiltIn = async (profile: profilesType) => {
    const chatId = getEmptyChatId();
    const isSaved = await defaults.pickProfile(profile);
    if (isSaved && chatId && getEmptyChatId() === chatId) pickProfileForChat(profile);
  };
  const pickOwn = async (assistant: Assistant) => {
    const chatId = getEmptyChatId();
    const picked = await defaults.pickAssistant(assistant);
    if (!picked || !chatId || getEmptyChatId() !== chatId) return;
    // Without its model when that can't be used, or a key left locked would be asked for again.
    await pickForChat(picked.canUseModel ? assistant : { ...assistant, model: undefined });
  };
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
    if (!isOpenRef.current) store.set(settleMemoriesAtom);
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
    openSettings('byok');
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

  /** The card with the Lock button goes away, so what unlocks the keys again is brought into view. */
  const lockKeys = () => {
    byok.handleLock();
    requestAnimationFrame(() => {
      const panel = byokRef.current?.querySelector<HTMLElement>('[data-unlock-panel]');
      if (!panel) return;
      scrollToSection(panel);
      if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    });
  };

  const savesItself = settingsPages.find(({ id }) => id === page)?.savesItself;
  const hasUnsavedKey = page === 'keys' && Boolean(byok.apiKey.trim() || byok.toolKey.trim());
  const hasUnsavedMemory = Boolean(useAtomValue(memoryDraftAtom).trim()) && page === 'general';
  const hasUnsavedEdit = useAtomValue(memoryEditsAtom).some(isEditChanged) && page === 'general';
  const note = hasUnsavedKey
    ? "The key you typed isn't added yet"
    : hasUnsavedEdit
      ? "Your edit isn't saved yet"
      : hasUnsavedMemory
        ? "The memory you typed isn't added yet"
        : savesItself
          ? 'Changes save automatically'
          : undefined;

  const search = (
    <SettingsSearch
      query={query}
      onQueryChange={setQuery}
      onPick={showFound}
      hasSavedKeys={byok.vaultExists}
    />
  );

  // Escape cancels an edit in the page, or empties the search, before it closes Settings.
  const handleEscape = (event: KeyboardEvent) => {
    if (document.activeElement?.closest(`[${OWN_ESCAPE_ATTRIBUTE}]`)) return event.preventDefault();
    if (!query || !document.activeElement?.matches('[data-settings-search]')) return;
    event.preventDefault();
    setQuery('');
  };

  const panels = (
    <>
      <SettingsPagePanel id="general" current={page}>
        <AppearanceSection sectionRef={appearanceRef} onSaved={showSaved} />
        <InstallSection sectionRef={installRef} />
        <LanguageSection sectionRef={languageRef} onSaved={showStored} />
        <MemoriesSection sectionRef={memoriesRef} onSaved={showStored} />
        <VoiceInputSection sectionRef={voiceInputRef} onSaved={showStored} />
        <ReadAloudSection sectionRef={readAloudRef} onSaved={showStored} />
      </SettingsPagePanel>
      <SettingsPagePanel id="keys" current={page}>
        <ByokKeysSection sectionRef={byokRef} byok={byok} />
        <UnlockMethodsSection byok={byok} onLock={lockKeys} />
        <ToolsSection sectionRef={toolsRef} byok={byok} onUnlock={goToUnlock} />
      </SettingsPagePanel>
      <SettingsPagePanel id="defaults" current={page}>
        <ThreadDefaultsSection
          sectionRef={defaultsRef}
          threadSettings={threadSettings}
          onSave={(settings) => void defaults.save(settings)}
          assistantNotice={defaults.assistantNotice}
          onPickAssistant={(assistant) => void defaults.pickAssistant(assistant)}
          onPickProfile={(profile) => void defaults.pickProfile(profile)}
          isLoading={isLoading}
          unavailableModel={unavailableModel}
          availability={availability}
          onOpenAssistantForm={(id) => {
            store.set(assistantFormAtom, { id, focus: true });
            openSettings('assistants');
          }}
          onOpenSettings={openSettings}
          onAddProviderKey={addProviderKey}
        />
      </SettingsPagePanel>
      <SettingsPagePanel id="assistants" current={page}>
        <AssistantsSection
          sectionRef={assistantsRef}
          textModels={availability.textModels}
          defaultId={findAssistant(assistants, threadSettings)?.id}
          isDefaultLoading={isLoading}
          onUse={(assistant) => void pickOwn(assistant)}
          notice={defaults.assistantNotice}
          onAddProviderKey={addProviderKey}
          onFormOpen={() => setScrollTarget('assistants')}
          onSavedFromChat={handleSavedFromChat}
        />
        <BuiltInAssistantsSection
          profile={getActiveProfile(assistants, threadSettings)}
          disabled={isLoading || !workspaceReady}
          onPick={(profile) => void pickBuiltIn(profile)}
        />
      </SettingsPagePanel>
      <SettingsPagePanel id="data" current={page}>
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
      </SettingsPagePanel>
      <ConfirmActionDialog
        confirm={confirm}
        onConfirm={handleConfirmAction}
        onBackUp={() => setIsBackingUp(true)}
        getFallbackFocus={() => {
          const field = (
            lastProviderToRemove.current === 'firecrawl'
              ? byok.toolKeyInputRef
              : byok.apiKeyInputRef
          ).current;
          field?.scrollIntoView({ block: 'nearest' });
          return field;
        }}
      />
    </>
  );

  if (isMobile) {
    // The drawer is built on the same dialog primitives, so the header's title labels it.
    // autoFocus lands on the close button, not a field, so no keyboard pops up on open.
    return (
      <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground autoFocus>
        <DrawerContent
          className="group/settings glass-glow h-[92dvh] rounded-t-2xl border-t border-border/70 bg-background p-0 shadow-[0_-12px_32px_hsl(var(--foreground)/0.08)] [&>div:first-child]:mt-3 [&>div:first-child]:mb-1 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10 [&>div:first-child]:bg-muted-foreground/40"
          onEscapeKeyDown={handleEscape}
          onCloseAutoFocus={() => {
            handleContentUnmount();
            // Opened from the sidebar sheet, which closed first: focus has nowhere to return, so
            // the sidebar toggle that opens the sheet again takes it.
            requestAnimationFrame(() => {
              if (document.activeElement !== document.body) return;
              document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus();
            });
          }}>
          <div className="flex shrink-0 items-center gap-3 pr-2 pl-5">
            <DialogTitle className="flex-1">Settings</DialogTitle>
            <DialogDescription className="sr-only">{DESCRIPTION}</DialogDescription>
            <DrawerClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 text-muted-foreground">
                <XIcon className="size-5" />
                <span className="sr-only">Close settings</span>
              </Button>
            </DrawerClose>
          </div>
          {/* On a phone on its side it sits between the title and the close button. */}
          <div
            className={cn(
              'flex min-h-0 flex-col px-4 pb-2 short:-mt-12 short:mr-12 short:ml-24 short:px-2 short:pb-1',
              isSearching && 'flex-1'
            )}>
            {search}
          </div>
          <div hidden={isSearching} className="shrink-0 border-b border-border/60 pb-2">
            <SettingsNav isRow pages={pages} page={page} onPick={showPage} />
          </div>
          <div hidden={isSearching} data-settings-pages className="min-h-0 flex-1">
            {panels}
          </div>
          {/* Gone while a field on a page has the keyboard open, which leaves little room. It is back a
              moment later, or it would take the tap that left the field. Not `hidden`, which can't wait. */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/60 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] [transition:position_0s_300ms_allow-discrete,visibility_0s_300ms] group-has-[[data-settings-pages]_:is(input,textarea):focus]/settings:invisible group-has-[[data-settings-pages]_:is(input,textarea):focus]/settings:absolute group-has-[[data-settings-pages]_:is(input,textarea):focus]/settings:[transition:none] short:sr-only">
            <SavedStatus saved={saved} note={note} />
            <Button
              type="button"
              className="h-11 px-8 short:hidden"
              onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        className="glass-glow glass-light flex h-[min(60rem,calc(100dvh-5.25rem))] low:h-[calc(100dvh-2rem)] short:h-[calc(100dvh-0.5rem)] w-[calc(100%-2rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-2xl"
        onEscapeKeyDown={handleEscape}
        onOpenAutoFocus={(event) => {
          returnFocus.onOpenAutoFocus();
          // Not the search, which would open the keyboard of a tablet.
          event.preventDefault();
          contentRef.current
            ?.querySelector<HTMLElement>('[aria-current="page"]')
            ?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          // Still open, it is being swapped for the drawer.
          if (!isOpenRef.current) returnFocus.onCloseAutoFocus(event);
          // After it, as a chat that opened the assistant form has its own place for the focus.
          handleContentUnmount();
        }}>
        {/* Room for the dialog's own close button, top right. */}
        <DialogHeader className="shrink-0 border-b border-border/60 py-5 pr-14 pl-6 text-left short:py-2.5">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="short:sr-only">{DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-60 shrink-0 flex-col gap-3 border-r border-border/60 bg-muted/20 p-3 lg:w-64">
            {search}
            <div hidden={isSearching} className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
              <SettingsNav pages={pages} page={page} onPick={showPage} />
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1">{panels}</div>
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/60 px-6.5 py-3 short:sr-only">
              <SavedStatus saved={saved} note={note} />
              <Button type="button" className="short:hidden" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default UserSettingsDialog;
