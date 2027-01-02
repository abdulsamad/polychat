import { useCallback, useEffect, useState, useRef } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { Settings2Icon } from 'lucide-react';
import { toast } from 'sonner';

import {
  assistantFormAtom,
  byokProviderRequestAtom,
  messagesAtom,
  openThreadHasMessagesAtom,
  threadAssistantNoticeAtom,
  threadAtom,
  updateThreadSettingsAtom,
  threadSettingsOpenAtom,
  type UserSettingsScrollTarget,
} from '@/store';
import type { Assistant } from '@/utils/assistants';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useIsMobile } from '@/hooks/use-mobile';
import { Badge } from '@/components/ui/badge';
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
import { getDisplayName } from '@/components/ModelCombobox';
import ThreadSettingsFields from '@/components/ThreadSettingsFields';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

const SettingsDropdown = () => {
  const store = useStore();
  const thread = useAtomValue(threadAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const [isThreadSettingsOpen, setThreadSettingsOpen] = useAtom(threadSettingsOpenAtom);
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const availability = useByokModelAvailability();
  const isMobile = useIsMobile();
  const openedFrom = useRef<Element | null>(null);
  const [pendingUserSettingsTarget, setPendingUserSettingsTarget] =
    useState<UserSettingsScrollTarget | null>(null);

  const setAssistantForm = useSetAtom(assistantFormAtom);
  const hasMessages = useAtomValue(openThreadHasMessagesAtom);
  const getKeyStatus = useProviderKeyStatus();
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

  // Keeps its place, at full strength, or it would blink each time a chat loads.
  if (!thread) {
    return (
      <Button variant="ghost" size="icon" disabled className="disabled:opacity-100">
        <Settings2Icon className="size-[18px]" />
        <span className="sr-only">Open chat settings</span>
      </Button>
    );
  }

  const model = availability.findModel(thread.settings.model);
  const provider = model?.provider ?? thread.settings.modelProvider;
  // Not listed while its key is locked: named by its id, as in the composer.
  const summary = `For ${model ? getDisplayName(model) : thread.settings.model}`;

  const trigger = (
    <Button variant="ghost" size="icon" data-chat-settings>
      <Settings2Icon className="move-knobs size-[18px]" />
      <span className="sr-only">Open chat settings</span>
    </Button>
  );
  const settingsHeader = (
    <div className="flex items-center gap-3 border-b border-border/60 px-4 py-3.5">
      <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Settings2Icon className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Chat settings</p>
        <p className="truncate text-xs text-muted-foreground">{summary}</p>
      </div>
      {provider && getKeyStatus(provider) !== 'missing' && (
        <Badge
          variant="outline"
          className="shrink-0 border-transparent bg-primary/[0.07] px-1.5 font-medium text-accent-foreground">
          {/* Ollama has no key: its models run on the person's own server. */}
          {provider === 'ollama' ? 'Your server' : 'Own key'}
        </Badge>
      )}
    </div>
  );
  const settingsList = (
    <div className="px-4 pb-1">
      <ThreadSettingsFields
        settings={thread.settings}
        scope="chat"
        availability={availability}
        isAssistantHidden={!hasMessages}
        assistantNotice={assistantNotice}
        onPickAssistant={(assistant) => void pickAssistant(assistant)}
        onPickProfile={pickProfileForChat}
        onOpenAssistantForm={(id) => {
          setAssistantForm({ id, threadId: thread.id, focus: true });
          openUserSettings('assistants');
        }}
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
        <DrawerContent
          // Vaul leaves the focus on the page behind.
          onOpenAutoFocus={({ currentTarget }) =>
            (currentTarget as HTMLElement).focus({ preventScroll: true })
          }
          className="glass-glow-side outline-none max-h-[88dvh] rounded-t-2xl border-t border-border/70 bg-background p-0 [&>div:first-child]:mt-3 [&>div:first-child]:mb-1 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10">
          <DrawerHeader className="sr-only">
            <DrawerTitle>Chat settings</DrawerTitle>
            <DrawerDescription>{summary}</DrawerDescription>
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
        className="glass-glow-side glass-light relative flex max-h-[var(--radix-popover-content-available-height)] w-[calc(100vw-1rem)] max-w-sm flex-col rounded-2xl p-0 [&>span]:z-10"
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
        collisionPadding={8}>
        {/* A tail pointing at the settings button. It sits outside the box, so the box must not
            clip: only the inner wrapper scrolls. The tail starts inside the border and its open
            path outlines just the two sides, so the box's outline runs into the tail. It is above the
            light on the box's edge (`z-10` on Radix's span), and has the box's glow at that spot. */}
        <PopoverArrow asChild width={20} height={10}>
          <svg viewBox="0 0 20 10" aria-hidden="true" className="overflow-visible">
            <path d="M0 0 L10 10 L20 0" className="fill-popover stroke-(--glass-line)" />
            <path
              d="M0 0 L10 10 L20 0"
              className="fill-[hsl(var(--glow-a)/calc(var(--glass-glow)*0.85))]"
            />
            <path d="M0 0 L10 10 L20 0" className="fill-(--glass-sheen)" />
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
