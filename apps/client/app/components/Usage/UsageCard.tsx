import {
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import { useAtomValue } from 'jotai';
import { useNavigate } from 'react-router';

import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { threadAtom } from '@/store';
import { getMessageLink } from '@/utils/message-link';
import UsageDetails, { type UsagePage } from './UsageDetails';

type Side = ComponentProps<typeof PopoverContent>['side'];

/** Beside its button there is no room for it, on phones held sideways too. */
const SMALL_SCREEN = '(max-width: 767px), (max-height: 500px)';

const onScreenChange = (onChange: () => void) => {
  const query = window.matchMedia(SMALL_SCREEN);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

const focusTitle = (event: Event) => {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget
      .querySelector<HTMLElement>('[data-usage-title]')
      ?.focus({ preventScroll: true });
  }
};

/** React also sends what happens in the card to the message it opens from, which has a menu. */
const keepFromMessage = {
  onContextMenu: (event: SyntheticEvent) => event.stopPropagation(),
  onPointerDown: (event: SyntheticEvent) => event.stopPropagation(),
};

/** Opens from the button given to it. */
const UsageCard = ({
  children,
  chatId,
  replyId,
  align,
  open,
  onOpenChange,
}: {
  children: ReactElement;
  /** For a button that stays as chats change: a card closed by that goes at once. */
  chatId?: string;
  /** The reply it opens on, or else on the whole chat. */
  replyId?: string;
  align: 'start' | 'center';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const isSmall = useSyncExternalStore(
    onScreenChange,
    () => window.matchMedia(SMALL_SCREEN).matches,
    () => false
  );
  const threadId = useAtomValue(threadAtom)?.id;
  const navigate = useNavigate();
  const jumpIdRef = useRef<string | null>(null);
  // Kept here, as another screen size swaps the popover for the drawer with all that is in it.
  const [pages, setPages] = useState<UsagePage[]>([{}]);
  // Opened again while it still closes, it starts afresh.
  const [openings, setOpenings] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<Side>();

  const change = (isOpen: boolean) => {
    if (isOpen) {
      setSide(undefined);
      setOpenings((times) => times + 1);
      setPages(replyId === undefined ? [{}] : [{}, { replyId }]);
    }
    onOpenChange(isOpen);
  };
  const details = (Title: typeof DrawerTitle | typeof PopoverTitle) => (
    <UsageDetails
      key={openings}
      pages={pages}
      onPagesChange={(next) => {
        // It stays on the side it opened on, or a short page that fits on the other would jump there.
        setSide(cardRef.current?.dataset.side as Side);
        setPages(next);
      }}
      openedOnId={replyId}
      Title={Title}
      onClose={() => change(false)}
      onJump={(id) => {
        jumpIdRef.current = id;
        change(false);
      }}
    />
  );
  // The message takes the focus once it is in view, which an open dialog would keep from it.
  const jumpOnceClosed = (event: Event) => {
    const id = jumpIdRef.current;
    jumpIdRef.current = null;
    if (!id || !threadId) return;
    event.preventDefault();
    // The chat is open already: another entry would only be a Back that does nothing.
    void navigate(getMessageLink(threadId, id).to, { replace: true });
  };

  if (isSmall) {
    return (
      <Drawer open={open} onOpenChange={change} shouldScaleBackground={false}>
        <DrawerTrigger asChild>{children}</DrawerTrigger>
        <DrawerContent
          key={chatId}
          {...keepFromMessage}
          aria-describedby={undefined}
          onOpenAutoFocus={focusTitle}
          onCloseAutoFocus={jumpOnceClosed}
          className="mx-auto max-h-[88dvh] max-w-lg rounded-t-2xl bg-popover text-popover-foreground [--usage-room:calc(88dvh-1.125rem)] contrast-more:border-foreground [&>div:first-child]:mt-2.5 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10 [&>div:first-child]:shrink-0 [&>div:first-child]:bg-muted-foreground/50">
          {details(DrawerTitle)}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        key={chatId}
        {...keepFromMessage}
        ref={cardRef}
        side={side}
        align={align}
        collisionPadding={8}
        hideWhenDetached
        onOpenAutoFocus={focusTitle}
        onCloseAutoFocus={jumpOnceClosed}
        className="flex max-h-(--usage-room) w-[26rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border-0 p-0 shadow-lg ring-1 ring-border [--usage-room:min(38rem,var(--radix-popover-content-available-height))] contrast-more:ring-foreground motion-reduce:animate-none">
        {details(PopoverTitle)}
      </PopoverContent>
    </Popover>
  );
};

export default UsageCard;
