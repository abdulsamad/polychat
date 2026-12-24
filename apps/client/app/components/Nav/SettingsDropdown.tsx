import { useCallback, useEffect, useState, useRef } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';

import {
  assistantFormAtom,
  byokProviderRequestAtom,
  messagesAtom,
  threadAssistantNoticeAtom,
  threadAtom,
  updateThreadSettingsAtom,
  selectThreadModelAtom,
  threadSettingsOpenAtom,
  type UserSettingsScrollTarget,
} from '@/store';
import type { Assistant } from '@/utils/assistants';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import ThreadSettingsFields from '@/components/ThreadSettingsFields';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

const SettingsDropdown = () => {
  const store = useStore();
  const thread = useAtomValue(threadAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const [isThreadSettingsOpen, setThreadSettingsOpen] = useAtom(threadSettingsOpenAtom);
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const availability = useByokModelAvailability();
  const isMobile = useIsMobile();
  const openedFrom = useRef<Element | null>(null);
  const [pendingUserSettingsTarget, setPendingUserSettingsTarget] =
    useState<UserSettingsScrollTarget | null>(null);

  const setAssistantForm = useSetAtom(assistantFormAtom);
  const assistantNotice = useAtomValue(threadAssistantNoticeAtom);
  const { pickForChat, pickProfileForChat } = useAssistantPicker(availability);

  const pickAssistant = async (assistant: Assistant) => {
    const notice = await pickForChat(assistant);
    // The unlock prompt can close this menu, and only an empty chat shows the notice elsewhere.
    if (notice && !store.get(threadSettingsOpenAtom) && store.get(messagesAtom).length) {
      toast.info(notice.text);
    }
  };

  const openUserSettings = useCallback(
    (target: UserSettingsScrollTarget) => {
      setThreadSettingsOpen(false);
      setPendingUserSettingsTarget(target);
    },
    [setThreadSettingsOpen]
  );

  useEffect(() => {
    if (isThreadSettingsOpen || !pendingUserSettingsTarget) return;

    const frame = requestAnimationFrame(() => {
      openSettings(pendingUserSettingsTarget);
      setPendingUserSettingsTarget(null);
    });

    return () => cancelAnimationFrame(frame);
  }, [isThreadSettingsOpen, openSettings, pendingUserSettingsTarget]);

  if (!thread) return null;

  const trigger = (
    <Button variant="ghost" size="icon" data-chat-settings>
      <SlidersHorizontal className="size-[18px]" />
      <span className="sr-only">Open chat settings</span>
    </Button>
  );
  const settingsHeader = (
    <div className="flex items-center gap-3 border-b border-border/60 px-4 py-3.5">
      <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <SlidersHorizontal className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold">Chat settings</p>
        <p className="truncate text-xs text-muted-foreground">Tune how this chat responds</p>
      </div>
    </div>
  );
  const settingsList = (
    <div className="p-4">
      <ThreadSettingsFields
        settings={thread.settings}
        scope="chat"
        availability={availability}
        assistantNotice={assistantNotice}
        onPickAssistant={(assistant) => void pickAssistant(assistant)}
        onPickProfile={pickProfileForChat}
        onOpenAssistantForm={(id) => {
          setAssistantForm({ id, threadId: thread.id, focus: true });
          openUserSettings('assistants');
        }}
        onModelChange={(name) => selectThreadModel({ name, option: availability.findModel(name) })}
        onChange={updateThreadSettings}
        onOpenSettings={openUserSettings}
        onAddProviderKey={(provider) => {
          setByokProviderRequest(provider);
          openUserSettings('byok');
        }}
      />
    </div>
  );

  // Phones get a bottom sheet: swipe down, tap outside or Escape all close it, and the content
  // scrolls inside the sheet. Desktop keeps the anchored dropdown.
  if (isMobile) {
    return (
      <Drawer
        open={isThreadSettingsOpen}
        onOpenChange={setThreadSettingsOpen}
        shouldScaleBackground={false}>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent className="max-h-[88dvh] rounded-t-2xl border-t border-border/70 bg-background p-0 [&>div:first-child]:mt-3 [&>div:first-child]:mb-1 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10">
          <DrawerHeader className="sr-only">
            <DrawerTitle>Chat settings</DrawerTitle>
            <DrawerDescription>Tune how this chat responds</DrawerDescription>
          </DrawerHeader>
          {settingsHeader}
          <div className="min-h-0 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            {settingsList}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  // A popover, not a menu: it holds form fields, so Tab must move between them.
  return (
    <Popover open={isThreadSettingsOpen} onOpenChange={setThreadSettingsOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        aria-label="Chat settings"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[calc(100vw-1rem)] max-w-sm flex-col rounded-2xl border-border/70 bg-popover/95 p-0 shadow-xl backdrop-blur"
        align="end"
        sideOffset={4}
        // Opened from elsewhere, such as the composer, it gives focus back there.
        onOpenAutoFocus={() => {
          openedFrom.current = document.activeElement;
        }}
        // A press elsewhere, such as in the message box, keeps the focus it took.
        onInteractOutside={() => {
          openedFrom.current = null;
        }}
        onCloseAutoFocus={(event) => {
          const opener = openedFrom.current;
          if (!(opener instanceof HTMLElement) || opener === document.body || !opener.isConnected)
            return;
          event.preventDefault();
          opener.focus();
        }}
        // Keeps the box 8px inside the window and the tail off the rounded corner. Radix hides a
        // tail it cannot center on the button: the button's center sits 26px from the box's
        // furthest right edge, so a 20px tail allows at most 16, and 14 leaves room for rounding.
        arrowPadding={14}
        collisionPadding={8}
        onPointerDownOutside={(event) => {
          if ((event.target as HTMLElement).closest('[data-model-combobox-popover]')) {
            event.preventDefault();
          }
        }}>
        {/* A tail pointing at the settings button. It sits outside the box, so the box must not
            clip: only the inner wrapper scrolls. The tail starts inside the border and its open
            path outlines just the two sides, so the box's outline runs into the tail. */}
        <PopoverArrow asChild width={20} height={10}>
          <svg viewBox="0 0 20 10" aria-hidden="true" className="overflow-visible">
            <path d="M0 0 L10 10 L20 0" className="fill-popover stroke-border/70" />
          </svg>
        </PopoverArrow>
        <div className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl">
          {settingsHeader}
          {settingsList}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default SettingsDropdown;
