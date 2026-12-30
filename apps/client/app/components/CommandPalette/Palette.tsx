import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  AudioLinesIcon,
  BoxIcon,
  Columns3Icon,
  GlobeIcon,
  HatGlassesIcon,
  ListRestartIcon,
  LogInIcon,
  LogOutIcon,
  MessageSquareIcon,
  PlusIcon,
  SettingsIcon,
  TerminalIcon,
  UserRoundPenIcon,
  type LucideIcon,
} from 'lucide-react';

import { clearThreadChatErrorAtom, threadAtom, unseenRepliesAtom, type IThreads } from '@/store';
import { projectsAtom } from '@/store/projects';
import { openSavedReportsAtom, savedReportsAtom } from '@/store/saved-reports';
import { features } from '@/utils/features';
import { startsWords } from '@/utils/match-words';
import { getMessageLink } from '@/utils/message-link';
import { findProject } from '@/utils/projects';
import type { ThreadSearchResult } from '@/utils/thread-search';
import { useAccountActions } from '@/hooks/useAccountActions';
import { useChatSearch } from '@/hooks/useChatSearch';
import {
  composerAtom,
  fixLabels,
  modelPickerOpenAtom,
  useChatTools,
  useToolFix,
  type ChatTool,
} from '@/hooks/useChatTools';
import { useNewChat } from '@/hooks/useNewChat';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { useAllThreads } from '@/hooks/useThreadForks';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { getDisplayName } from '@/components/ModelCombobox';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  commandReasonRow,
} from '@/components/ui/command';
import { useSidebar } from '@/components/ui/sidebar';
import { useSettingsActions } from './useSettingsActions';

const RECENT_CHATS = 6;
const MAX_CHATS = 30;
/** Said once typing pauses, or a screen reader would count the results of every letter. */
const SAY_AFTER_MS = 600;

export interface Action {
  id: string;
  label: string;
  /** Other words people look for it by. */
  keywords?: string;
  icon: LucideIcon;
  /** Beside the label: how it is now, or why it can't be used. */
  detail?: string;
  disabled?: boolean;
  run: () => void;
}

const Row = ({
  icon: Icon,
  label,
  detail,
  children,
}: Pick<Action, 'icon' | 'label' | 'detail'> & { children?: ReactNode }) => (
  <>
    <Icon aria-hidden="true" className="text-muted-foreground" />
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate">{label}</span>
      {children}
    </span>
    {detail && (
      <span className="max-w-[55%] shrink-0 text-right text-xs text-pretty text-muted-foreground">
        {detail}
      </span>
    )}
  </>
);

const useActions = (): Action[] => {
  const composer = useAtomValue(composerAtom);
  const tools = useChatTools(composer?.model);
  const thread = useAtomValue(threadAtom);
  const setModelPickerOpen = useSetAtom(modelPickerOpenAtom);
  const hasSavedReports = Boolean(useAtomValue(savedReportsAtom)?.length) && features.savedReports;
  const showSavedReports = useSetAtom(openSavedReportsAtom);
  const isCompareRoute = Boolean(useMatch('/compare'));
  const navigate = useNavigate();
  const { openNewChat } = useNewChat();
  const { openSettings } = useSettingsPanel();
  const fixTool = useToolFix();

  const toolAction = (
    tool: ChatTool,
    { id, name, ...rest }: Pick<Action, 'id' | 'icon' | 'keywords'> & { name: string }
  ): Action => {
    const { isOn, unavailable, fix, setOn } = tool;
    const reason =
      unavailable && [unavailable, fix && `${fixLabels[fix]}.`].filter(Boolean).join(' ');
    return {
      ...rest,
      id,
      label: unavailable
        ? name.charAt(0).toUpperCase() + name.slice(1)
        : `Turn ${isOn ? 'off' : 'on'} ${name}`,
      detail: reason ?? (isOn ? 'On' : 'Off'),
      disabled: Boolean(unavailable) && !fix,
      run: () => {
        if (fix) fixTool(fix);
        else setOn(!isOn);
      },
    };
  };

  return [
    {
      id: 'new-chat',
      label: 'New chat',
      keywords: 'start',
      icon: PlusIcon,
      run: openNewChat,
    },
    ...(composer && thread
      ? [
          {
            id: 'model',
            label: 'Switch model',
            keywords: `change ${composer.model?.text ?? ''}`,
            icon: BoxIcon,
            detail: composer.model ? getDisplayName(composer.model) : thread.settings.model,
            run: () => setModelPickerOpen(true),
          },
          ...(composer.conversation
            ? [
                {
                  id: 'conversation',
                  label: `${composer.conversation.isOn ? 'End' : 'Start'} voice conversation`,
                  keywords: 'talk speak call microphone hands-free',
                  icon: AudioLinesIcon,
                  run: composer.conversation.toggle,
                },
              ]
            : []),
          toolAction(tools.search, {
            id: 'search',
            name: 'web search',
            keywords: 'internet tool',
            icon: GlobeIcon,
          }),
          toolAction(tools.python, {
            id: 'python',
            name: 'Python',
            keywords: 'run code tool',
            icon: TerminalIcon,
          }),
        ]
      : []),
    ...(isCompareRoute
      ? []
      : [
          {
            id: 'compare',
            label: 'Compare models',
            icon: Columns3Icon,
            run: () => void navigate('/compare'),
          },
        ]),
    ...(hasSavedReports
      ? [
          {
            id: 'saved-reports',
            label: 'Saved reports',
            icon: ListRestartIcon,
            run: () => showSavedReports(),
          },
        ]
      : []),
    {
      id: 'settings',
      label: 'Settings',
      keywords: 'preferences',
      icon: SettingsIcon,
      run: () => openSettings(),
    },
  ];
};

const useAccountRows = (): Action[] => {
  const { canSignIn, canLogOut, signIn, openProfile, askToLogOut } = useAccountActions();
  return [
    ...(canLogOut
      ? [
          {
            id: 'profile',
            label: 'My profile',
            keywords: 'account',
            icon: UserRoundPenIcon,
            run: openProfile,
          },
          {
            id: 'log-out',
            label: 'Log out',
            keywords: 'logout sign signout account',
            icon: LogOutIcon,
            run: askToLogOut,
          },
        ]
      : []),
    ...(canSignIn
      ? [
          {
            id: 'sign-in',
            label: 'Sign in',
            keywords: 'log login account profile',
            icon: LogInIcon,
            run: signIn,
          },
        ]
      : []),
  ];
};

const useOpenChat = () => {
  const openId = useAtomValue(threadAtom)?.id;
  const isChatRoute = Boolean(useMatch('/:threadId'));
  const unseenReplies = useAtomValue(unseenRepliesAtom);
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
  const navigate = useNavigate();
  const { isMobile } = useSidebar();

  /** As its link in the sidebar does. */
  return (id: string, { snippet, messageId }: Partial<ThreadSearchResult>, query: string) => {
    const link = messageId && snippet && getMessageLink(id, messageId, { snippet, query });
    const isOpen = isChatRoute && window.location.pathname === `/${id}` && id === openId;
    if (isOpen && !link) return;
    if (!isOpen && unseenReplies[id] !== 'failed') clearThreadChatError(id);
    void navigate(link ? link.to : `/${id}`, {
      state: link ? link.state : undefined,
      replace: isOpen,
      preventScrollReset: true,
      viewTransition: !isOpen && !isMobile,
    });
  };
};

interface PaletteContentProps {
  /** The highlighted row's value. */
  value: string;
  onValueChange: (value: string) => void;
  onRun: (action: () => void) => void;
}

const PaletteContent = ({ value, onValueChange, onRun }: PaletteContentProps) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // From the start of a word, or "tin" would put Settings before the chat someone looks for.
  const actions = useActions().filter(({ label, keywords }) =>
    startsWords(`${label} ${keywords ?? ''}`, query)
  );
  // Only once something is typed, or they would push the recent chats out of sight.
  const settings = useSettingsActions().filter(
    ({ label, keywords }) =>
      query.trim() && startsWords(`${label} ${keywords ?? ''} settings`, query)
  );
  const account = useAccountRows().filter(
    ({ label, keywords }) => query.trim() && startsWords(`${label} ${keywords}`, query)
  );
  // Found only by a keyword, an action is the lesser match.
  const isNamed = ({ label }: Action) => startsWords(label, query);
  const areActionsFirst = actions.some(isNamed);
  const areSettingsFirst = settings.some(isNamed) || /^\s*settings\s*$/i.test(query);
  const threads = useAllThreads();
  const projects = useAtomValue(projectsAtom);
  const { deferredQuery, areChatsLoading, searchResults } = useChatSearch(threads, query);
  const openChat = useOpenChat();
  const { pathname } = useLocation();

  const results: (ThreadSearchResult & { thread: IThreads[number] })[] = searchResults
    ? searchResults.slice(0, MAX_CHATS).flatMap((result) => {
        const thread = threads.find(({ id }) => id === result.id);
        return thread ? [{ ...result, thread }] : [];
      })
    : threads
        .filter(({ id, metadata }) => pathname !== `/${id}` && !metadata.isDemo)
        .slice(0, RECENT_CHATS)
        .map((thread) => ({ id: thread.id, thread }));
  const isSimilarOnly = Boolean(results[0]?.isSimilar);
  const hidden = (searchResults?.length ?? 0) - results.length;
  const count = actions.length + settings.length + account.length + results.length;

  const getRows = () =>
    Array.from(
      inputRef.current?.closest('[cmdk-root]')?.querySelectorAll<HTMLElement>('[cmdk-item]') ?? []
    );

  // The best match is highlighted for each search. cmdk picks one too, but chats come a moment
  // after the letter typed, and it can pick one that is just leaving.
  const settledQuery = useRef<string>(undefined);
  const rowKey = [...actions, ...settings, ...account, ...results].map(({ id }) => id).join(' ');
  useLayoutEffect(() => {
    const rows = getRows().filter((row) => row.getAttribute('aria-disabled') !== 'true');
    // As older chats load, the row someone moved to stays.
    const isKept =
      settledQuery.current === query && rows.some(({ dataset }) => dataset.value === value);
    if (!isKept) onValueChange(rows[0]?.dataset.value ?? '');
    if (deferredQuery === query) settledQuery.current = query;
  }, [deferredQuery, query, rowKey]);

  // cmdk names the row it had before the results changed, or none.
  useEffect(() => {
    const row = getRows().find(({ dataset }) => dataset.value === value);
    if (row) inputRef.current?.setAttribute('aria-activedescendant', row.id);
    else inputRef.current?.removeAttribute('aria-activedescendant');
  });

  const status = query.trim()
    ? [
        `${count + hidden} ${count + hidden === 1 ? 'result' : 'results'}`,
        // The arrows skip these rows.
        ...actions
          .filter(({ disabled }) => disabled)
          .map(({ label, detail }) => `${label}: ${detail}`),
      ].join('. ')
    : '';
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSaid(status), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const toGroup = (heading: string, rows: Action[]) =>
    rows.length > 0 && (
      <CommandGroup key={heading} heading={heading}>
        {rows.map(({ id, icon, label, detail, disabled, run }) => (
          <CommandItem
            key={id}
            value={`action:${id}`}
            disabled={disabled}
            className={commandReasonRow}
            onSelect={() => onRun(run)}>
            <Row icon={icon} label={label} detail={detail} />
          </CommandItem>
        ))}
      </CommandGroup>
    );
  const actionGroup = toGroup('Actions', actions);
  const settingsGroup = toGroup('Settings', settings);
  const chatGroup = results.length > 0 && (
    <CommandGroup
      key="chats"
      heading={isSimilarOnly ? 'Similar titles' : searchResults ? 'Chats' : 'Recent chats'}>
      {results.map(({ id, thread: { metadata }, snippet, messageId }) => (
        <CommandItem
          key={id}
          value={`chat:${id}`}
          onSelect={() => onRun(() => openChat(id, { snippet, messageId }, deferredQuery.trim()))}>
          <Row
            icon={metadata.incognito ? HatGlassesIcon : MessageSquareIcon}
            label={metadata.name || 'Untitled chat'}
            detail={
              [
                metadata.incognito && 'Incognito',
                metadata.isDemo && 'Example',
                findProject(projects, metadata)?.name,
              ]
                .filter(Boolean)
                .join(', ') || undefined
            }>
            {snippet && (
              <span className="truncate text-xs text-muted-foreground">
                {snippet.before}
                <span className="font-medium text-foreground">{snippet.match}</span>
                {snippet.after}
              </span>
            )}
          </Row>
        </CommandItem>
      ))}
    </CommandGroup>
  );

  return (
    <>
      <CommandInput
        ref={inputRef}
        value={query}
        onValueChange={setQuery}
        placeholder="Search chats, actions and settings..."
        className="pr-8"
      />
      <CommandList className="max-h-none min-h-0 flex-1 overscroll-contain" label="Results">
        <CommandEmpty>
          {areChatsLoading
            ? 'Still loading older chats...'
            : 'No chats, actions or settings found.'}
        </CommandEmpty>
        {areActionsFirst && actionGroup}
        {areSettingsFirst && settingsGroup}
        {chatGroup}
        {!areActionsFirst && actionGroup}
        {!areSettingsFirst && settingsGroup}
        {/* Always last, or a search for a chat about logs would highlight Log out. */}
        {toGroup('Account', account)}
      </CommandList>
      {/* Below the list, where it is seen without scrolling to the end. */}
      {(hidden > 0 || (searchResults && areChatsLoading && count > 0)) && (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          {areChatsLoading
            ? 'Still loading older chats...'
            : `${hidden} more ${hidden === 1 ? 'chat' : 'chats'}. Type more to narrow it down.`}
        </p>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
};

const Palette = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => {
  const chosen = useRef<(() => void) | null>(null);
  const [value, setValue] = useState('');
  const returnFocus = useReturnFocus(() => document.querySelector<HTMLElement>('.composer-editor'));

  return (
    <CommandDialog
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      title="Commands"
      description="Search your chats, actions and settings. Use the arrow keys to move and Enter to choose."
      // What is found is already filtered, and Ctrl+K closes the palette instead of moving up.
      commandProps={{
        label: 'Search chats, actions and settings',
        value,
        onValueChange: setValue,
        shouldFilter: false,
        vimBindings: false,
        loop: true,
      }}
      onOpenAutoFocus={() => {
        chosen.current = null;
        returnFocus.onOpenAutoFocus();
      }}
      // Once the focus is back where it was, so what opens next can take it and return it.
      onCloseAutoFocus={(event) => {
        returnFocus.onCloseAutoFocus(event);
        const run = chosen.current;
        chosen.current = null;
        if (run) setTimeout(run);
      }}>
      <PaletteContent
        value={value}
        onValueChange={setValue}
        onRun={(action) => {
          chosen.current = action;
          onClose();
        }}
      />
    </CommandDialog>
  );
};

export default Palette;
