import { useEffect, useMemo, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import clsx from 'clsx';
import { HatGlassesIcon } from 'lucide-react';

import { profiles } from 'utils';

import useSubmitMessage from '@/hooks/useSubmitMessage';
import {
  assistantsAtom,
  byokProviderRequestAtom,
  threadAssistantAtom,
  threadAtom,
  threadSettingsOpenAtom,
} from '@/store';
import { getActiveProfile } from '@/utils/assistants';
import { getPaletteShortcut } from '@/utils/palette-shortcut';
import { Button } from '@/components/ui/button';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import DemoCards from './DemoCards';

interface IEmpty {
  name: string;
  showHints: boolean;
}

interface EmptyTip {
  before: string;
  link?: string;
  after: string;
  target?: 'thread' | 'byok';
}

const emptyTips: readonly EmptyTip[] = [
  {
    before: 'Open ',
    link: 'chat settings',
    after: ' to change the assistant.',
    target: 'thread',
  },
  {
    before: 'Turn on "Remember the chat" in ',
    link: 'chat settings',
    after: ' so replies know what came before.',
    target: 'thread',
  },
  {
    before: 'Turn on text-to-speech from ',
    link: 'chat settings',
    after: '.',
    target: 'thread',
  },
  {
    before: 'Add your own provider key in ',
    link: 'Settings',
    after: '.',
    target: 'byok',
  },
  { before: 'Type / in the message box for commands, such as /model or /search.', after: '' },
  // The tips aren't shown on phones, which have no such keys.
  { before: `Press ${getPaletteShortcut()} to find a chat or an action.`, after: '' },
];

// The wave greets once per tab; new chats after that start still instead of waving every time.
const WAVED_KEY = 'polychat-greeting-waved';
const hasWaved = () => {
  try {
    return sessionStorage.getItem(WAVED_KEY) === '1';
  } catch {
    return false;
  }
};

// Both versions of a line sit in one grid cell; the hidden one fades and blurs out.
const swapClass =
  'col-start-1 row-start-1 transition-[opacity,filter] duration-150 ease-out motion-reduce:transition-none';
const hiddenClass = 'pointer-events-none opacity-0 blur-[2px]';

const Empty = ({ name, showHints }: IEmpty) => {
  const thread = useAtomValue(threadAtom);
  const assistants = useAtomValue(assistantsAtom);
  const assistant = useAtomValue(threadAssistantAtom);
  const profile = thread && getActiveProfile(assistants, thread.settings);
  const isTextModel = (thread?.settings.modelType ?? 'text') === 'text';
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);

  const { isChatLoading, isQueued, submitMessage } = useSubmitMessage();
  const isIncognito = Boolean(thread?.metadata.incognito);

  const hints = useMemo(() => profiles.find(({ code }) => code === profile)?.hints, [profile]);
  const profileDescription = useMemo(
    () => profiles.find(({ code }) => code === profile)?.description,
    [profile]
  );
  const description =
    assistant && isTextModel ? `Chatting with ${assistant.name}` : profileDescription;
  const [tip, setTip] = useState(emptyTips[0]);
  const [shouldWave] = useState(() => !hasWaved());

  useEffect(() => {
    try {
      sessionStorage.setItem(WAVED_KEY, '1');
    } catch {
      // Without sessionStorage the wave simply plays each time.
    }
  }, []);

  useEffect(() => {
    const nextTip = emptyTips[Math.floor(Math.random() * emptyTips.length)];
    setTip(nextTip);
  }, []);

  const showPrompts = Boolean(description && hints?.length);
  const showDescription = showPrompts || Boolean(assistant && isTextModel);

  // Phones keep the greeting centered and the prompts just above the composer, within thumb reach.
  return (
    <div className="flex flex-1 flex-col items-center px-1 py-6 sm:justify-center sm:px-4 sm:py-8">
      <div className="flex w-full max-w-3xl flex-1 flex-col items-center justify-center text-center sm:flex-none">
        {/* The greeting and its incognito version share one cell and cross-fade, so the switch in
            the header never moves anything here. */}
        <h1 className="grid text-2xl font-semibold tracking-tight text-balance sm:text-3xl lg:text-4xl">
          <span
            aria-hidden={isIncognito || undefined}
            className={clsx(swapClass, isIncognito && hiddenClass)}>
            <span
              role="img"
              className={clsx('mr-2 inline-block origin-[70%_70%]', shouldWave && 'animate-wave')}
              aria-hidden={true}>
              👋
            </span>
            Hi <span className={clsx(name && 'capitalize')}>{name || 'there'}</span>,
          </span>
          <span
            aria-hidden={!isIncognito || undefined}
            className={clsx(
              swapClass,
              'inline-flex items-center justify-center gap-3',
              !isIncognito && hiddenClass
            )}>
            <HatGlassesIcon aria-hidden="true" className="size-[1em] shrink-0" />
            Incognito chat
          </span>
        </h1>
        {/* Before the composer opens, say what PolyChat is; the profile only matters once chatting. */}
        {!showHints ? (
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground sm:mt-6">
            Chat with many AI models in one place.
          </p>
        ) : showDescription || isIncognito ? (
          <div className="mx-auto mt-4 grid max-w-2xl text-muted-foreground sm:mt-6">
            {showDescription && (
              <blockquote
                aria-hidden={isIncognito || undefined}
                className={clsx(
                  swapClass,
                  assistant ? '[overflow-wrap:anywhere]' : 'italic',
                  isIncognito && hiddenClass
                )}>
                {description}
              </blockquote>
            )}
            {/* With no description to swap with, the hidden line would only leave a gap. */}
            {(showDescription || isIncognito) && (
              <p
                aria-hidden={!isIncognito || undefined}
                className={clsx(swapClass, 'text-balance', !isIncognito && hiddenClass)}>
                Not saved. Ends when this tab closes or reloads.
              </p>
            )}
          </div>
        ) : null}
      </div>
      {/* Before someone can chat, the example chats show what a reply can be. */}
      {!showHints && <DemoCards />}
      {showPrompts && showHints && (
        <section className="mt-6 w-full max-w-3xl" aria-labelledby="empty-prompts-heading">
          <h2
            id="empty-prompts-heading"
            className="mb-2 text-left text-xs font-medium text-muted-foreground sm:my-3 sm:text-center sm:text-base sm:font-semibold sm:text-foreground">
            Try a prompt
          </h2>
          <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden">
            {hints!.map((hint, index) => (
              <Button
                key={hint}
                style={{ animationDelay: `${index * 40}ms` }}
                variant="outline"
                onClick={() => void submitMessage(hint)}
                disabled={isChatLoading || isQueued}
                className="empty-hint-entry h-auto w-[15rem] min-w-0 shrink-0 snap-start items-start justify-start rounded-xl bg-card/70 px-3 py-3 text-left shadow-sm hover:border-primary/50 hover:bg-accent/70 sm:h-full sm:w-auto">
                <p className="line-clamp-3 max-w-full whitespace-break-spaces [overflow-wrap:anywhere] sm:line-clamp-none">
                  {hint}
                </p>
              </Button>
            ))}
          </div>
        </section>
      )}
      {showHints && (
        <p className="mx-auto mt-10 hidden max-w-2xl border-t border-border/60 px-4 pt-4 text-center text-xs leading-5 text-muted-foreground sm:block sm:text-sm">
          Tip: {tip.before}
          {tip.link && (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-inherit underline underline-offset-2"
              onClick={() => {
                if (tip.target === 'thread') {
                  setThreadSettingsOpen(true);
                  return;
                }

                // The tip is about pasting a key, so Settings opens at the key field.
                setByokProviderRequest('any');
                openSettings('byok');
              }}>
              {tip.link}
            </Button>
          )}
          {tip.after}
        </p>
      )}
    </div>
  );
};

export default Empty;
