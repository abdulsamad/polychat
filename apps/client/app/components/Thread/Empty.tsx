import { useEffect, useMemo, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import clsx from 'clsx';
import { HatGlassesIcon } from 'lucide-react';

import { profiles } from 'utils';

import useSubmitMessage from '@/hooks/useSubmitMessage';
import { useThreadForks } from '@/hooks/useThreadForks';
import {
  byokProviderRequestAtom,
  threadAtom,
  threadSettingsOpenAtom,
  userSettingsOpenAtom,
  userSettingsScrollTargetAtom,
} from '@/store';
import { Button } from '@/components/ui/button';
import DemoCards from './DemoCards';

interface IEmpty {
  name: string;
  showHints: boolean;
}

const emptyTips = [
  {
    before: 'Open ',
    link: 'chat settings',
    after: ' to change the assistant profile.',
    target: 'thread',
  },
  {
    before: 'Enable context in ',
    link: 'chat settings',
    after: ' to keep earlier messages in view.',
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
] as const;

// The wave greets once per tab; new chats after that start still instead of waving every time.
const WAVED_KEY = 'polychat-greeting-waved';
const hasWaved = () => {
  try {
    return sessionStorage.getItem(WAVED_KEY) === '1';
  } catch {
    return false;
  }
};

const Empty = ({ name, showHints }: IEmpty) => {
  const thread = useAtomValue(threadAtom);
  const profile = thread?.settings.profile;
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const setUserSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setUserSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);

  const { isChatLoading, isQueued, submitMessage } = useSubmitMessage();
  const { setIncognito } = useThreadForks();
  const isIncognito = Boolean(thread?.metadata.incognito);

  const hints = useMemo(
    () => profiles.find(({ code }) => code === profile)?.hints,
    [profile]
  );
  const description = useMemo(
    () => profiles.find(({ code }) => code === profile)?.description,
    [profile]
  );
  const [tip, setTip] = useState<(typeof emptyTips)[number]>(emptyTips[0]);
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

  // Phones keep the greeting centered and the prompts just above the composer, within thumb reach.
  return (
    <div className="flex flex-1 flex-col items-center px-1 py-6 sm:justify-center sm:px-4 sm:py-8">
      <div className="flex w-full max-w-3xl flex-1 flex-col items-center justify-center text-center sm:flex-none">
        <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl lg:text-4xl">
          <span
            role="img"
            className={clsx('mr-2 inline-block origin-[70%_70%]', shouldWave && 'animate-wave')}
            aria-hidden={true}>
            👋
          </span>
          Hi <span className={clsx(name && 'capitalize')}>{name || 'there'}</span>,
        </h1>
        {/* Before the composer opens, say what PolyChat is; the profile only matters once chatting. */}
        {!showHints ? (
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground sm:mt-6">
            Chat with many AI models in one place.
          </p>
        ) : showPrompts ? (
          <blockquote className="mx-auto mt-4 max-w-2xl text-muted-foreground italic sm:mt-6">
            {description}
          </blockquote>
        ) : null}
        {/* Only before the first message: after that, the chat is either saved or not. */}
        {showHints && thread && !thread.metadata.isDemo && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={isIncognito}
            onClick={() => void setIncognito(!isIncognito)}
            className="mt-5 h-8 gap-1.5 rounded-full px-3 text-xs text-muted-foreground transition-colors hover:text-foreground aria-pressed:border-foreground/40 aria-pressed:bg-accent aria-pressed:text-foreground pointer-coarse:h-10 sm:mt-6">
            <HatGlassesIcon className="size-3.5" />
            {isIncognito ? 'Incognito on' : 'Incognito'}
          </Button>
        )}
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
                onClick={() => submitMessage(hint)}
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
        <p className="mx-auto mt-10 hidden max-w-2xl border-t border-border/60 px-4 pt-4 text-center text-xs leading-5 text-muted-foreground/80 sm:block sm:text-sm">
          Tip: {tip.before}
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
              setUserSettingsScrollTarget('byok');
              setUserSettingsOpen(true);
            }}>
            {tip.link}
          </Button>
          {tip.after}
        </p>
      )}
    </div>
  );
};

export default Empty;
