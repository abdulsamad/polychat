import { useEffect, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import clsx from 'clsx';
import {
  ChartColumnIcon,
  FileTextIcon,
  HatGlassesIcon,
  LanguagesIcon,
  SendHorizonalIcon,
  SquareTerminalIcon,
  type LucideIcon,
} from 'lucide-react';

import { profiles } from 'utils';

import useSubmitMessage from '@/hooks/useSubmitMessage';
import {
  assistantsAtom,
  byokProviderRequestAtom,
  threadAssistantAtom,
  threadAssistantNoticeAtom,
  threadAtom,
  threadSettingsOpenAtom,
} from '@/store';
import { getActiveProfile, getDeletedAssistantText } from '@/utils/assistants';
import { getPaletteShortcut } from '@/utils/palette-shortcut';
import { getStarterTasks, type StarterTask } from '@/utils/starter-tasks';
import { cn } from '@/utils';
import AssistantNoticeText from '@/components/AssistantNoticeText';
import { Button } from '@/components/ui/button';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { composerAtom } from '@/hooks/useChatTools';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import AssistantPicker from './AssistantPicker';
import DemoCards from './DemoCards';
import { START_CARD, START_CARD_ICON } from './start-card';

interface IEmpty {
  name: string;
  showHints: boolean;
  models: readonly ModelOption[];
  findModel: (name: string) => ModelOption | undefined;
}

const taskIcons: Record<StarterTask['id'], LucideIcon> = {
  summarize: FileTextIcon,
  python: SquareTerminalIcon,
  chart: ChartColumnIcon,
  write: LanguagesIcon,
};

interface EmptyTip {
  before: string;
  link?: string;
  after: string;
  target?: 'thread' | 'byok';
}

const emptyTips: readonly EmptyTip[] = [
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

const Empty = ({ name, showHints, models, findModel }: IEmpty) => {
  const thread = useAtomValue(threadAtom);
  const assistants = useAtomValue(assistantsAtom);
  const assistant = useAtomValue(threadAssistantAtom);
  const profile = thread && getActiveProfile(assistants, thread.settings);
  const composer = useAtomValue(composerAtom);
  const modelType =
    (thread && findModel(thread.settings.model)?.type) ?? thread?.settings.modelType ?? 'text';
  const isText = modelType === 'text';
  const pickNotice = useAtomValue(threadAssistantNoticeAtom);
  const deletedText = thread && isText && getDeletedAssistantText(assistants, thread.settings);
  const notice = deletedText ? { text: deletedText } : pickNotice;
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);

  const { isChatLoading, isQueued, submitMessage } = useSubmitMessage();
  const isIncognito = Boolean(thread?.metadata.incognito);

  const profileInfo = profiles.find(({ code }) => code === profile);
  const prompts: readonly string[] = (isText && profileInfo?.hints) || [];
  const tasks = isText && profile === 'normal' ? getStarterTasks(composer?.taskAccept) : [];
  const description = !isText
    ? `Describe the ${modelType} you want.`
    : assistant
      ? 'Follows the instructions you wrote.'
      : profileInfo?.description;
  const [randomTip, setTip] = useState(emptyTips[0]);
  // Only a text model has something to read aloud.
  const tip = isText || randomTip.target !== 'thread' ? randomTip : emptyTips[1];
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

  const hasCards = tasks.length + prompts.length > 0;
  const tipLine = showHints && (
    <p
      className={clsx(
        'mx-auto hidden max-w-2xl px-4 text-center text-xs leading-5 text-muted-foreground sm:block sm:text-sm',
        hasCards ? 'mt-8' : 'mt-5'
      )}>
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
  );

  const greeting = (
    /* The greeting and its incognito version share one cell and cross-fade, so the switch in
            the header never moves anything here. */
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
  );

  if (!showHints) {
    return (
      <div
        data-start-page
        className="flex flex-1 flex-col items-center px-1 py-6 sm:justify-center sm:px-4 sm:py-8">
        <div className="flex w-full max-w-3xl flex-1 flex-col items-center justify-center text-center sm:flex-none">
          {greeting}
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground sm:mt-6">
            Chat with many AI models in one place.
          </p>
        </div>
        <DemoCards />
      </div>
    );
  }

  // What is below the picker always has the room of four tasks, so the picker stays under the pointer
  // whoever is picked. Phones keep the cards just above the composer, within thumb reach.
  return (
    <div
      data-start-page
      className="@container flex w-full flex-1 flex-col items-center px-1 py-6 text-center max-sm:[@media(max-height:700px)]:py-2.5 sm:justify-center sm:px-4 sm:py-8">
      <div
        aria-hidden="true"
        className={clsx('flex-1 sm:hidden', isText && 'max-sm:[@media(max-height:700px)]:hidden')}
      />
      {greeting}
      {thread && isText && (
        <div className="mt-5 max-w-full max-sm:[@media(max-height:700px)]:mt-3 sm:mt-6">
          <AssistantPicker thread={thread} availability={{ models, findModel }} />
        </div>
      )}
      <div
        className={clsx(
          'flex w-full max-w-3xl flex-col items-center sm:flex-none',
          isText
            ? 'min-h-[26.5rem] flex-[4_1_0px] max-sm:[@media(max-height:700px)]:min-h-fit @min-[30.5rem]:min-h-[18.5rem]'
            : 'flex-1'
        )}>
        <div className="mt-3 grid max-w-2xl max-sm:[@media(max-height:700px)]:mt-2 text-sm text-muted-foreground sm:text-base">
          <p
            aria-hidden={isIncognito || undefined}
            className={clsx(swapClass, 'text-balance', isIncognito && hiddenClass)}>
            {description}
          </p>
          <p
            aria-hidden={!isIncognito || undefined}
            className={clsx(swapClass, 'text-balance', !isIncognito && hiddenClass)}>
            Not saved. Ends when this tab closes or reloads.
          </p>
        </div>
        <AssistantNoticeText
          notice={notice}
          className="mt-2 text-balance"
          onAddProviderKey={(provider) => {
            setByokProviderRequest(provider);
            openSettings('byok');
          }}
        />
        {!hasCards && tipLine}
        {hasCards && (
          <section
            aria-labelledby="start-heading"
            className="mt-auto w-full pt-6 text-left max-sm:[@media(max-height:700px)]:pt-4 sm:mt-0 sm:pt-8">
            {tasks.length > 0 && (
              <>
                <h2 id="start-heading" className="sr-only">
                  Start with a task
                </h2>
                <ul role="list" className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  {tasks.map((task, index) => {
                    const Icon = taskIcons[task.id];
                    return (
                      <li key={task.id} className="min-w-0">
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={task.title}
                          aria-describedby={`task-${task.id}`}
                          style={{ animationDelay: `${index * 40}ms` }}
                          onClick={() => composer?.startTask(task)}
                          className={cn(
                            START_CARD,
                            'w-full flex-col justify-start gap-2 max-sm:[@media(max-height:700px)]:gap-1.5 max-sm:[@media(max-height:700px)]:py-2.5 font-normal whitespace-normal @min-[30.5rem]:flex-row @min-[30.5rem]:gap-3 @min-[30.5rem]:p-4'
                          )}>
                          <span className={START_CARD_ICON}>
                            <Icon aria-hidden="true" />
                          </span>
                          <span className="grid min-w-0 gap-1">
                            <span className="text-sm font-medium text-foreground">
                              {task.title}
                            </span>
                            <span
                              id={`task-${task.id}`}
                              className="text-xs text-pretty text-muted-foreground max-sm:[@media(max-height:700px)]:hidden">
                              {task.line}
                            </span>
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {prompts.length > 0 && (
              <>
                <h2 id="start-heading" className="sr-only">
                  Try a prompt
                </h2>
                <ul role="list" className="grid gap-2 sm:gap-3 @min-[30.5rem]:grid-cols-2">
                  {prompts.map((prompt, index) => (
                    <li key={prompt} className="min-w-0">
                      <Button
                        type="button"
                        variant="outline"
                        style={{ animationDelay: `${index * 40}ms` }}
                        onClick={() => void submitMessage(prompt)}
                        disabled={isChatLoading || isQueued}
                        className={cn(
                          START_CARD,
                          'w-full items-center justify-between font-normal whitespace-normal @min-[30.5rem]:px-4'
                        )}>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{prompt}</span>
                        <SendHorizonalIcon
                          aria-hidden="true"
                          className="size-3.5! text-muted-foreground"
                        />
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        {hasCards && tipLine}
      </div>
    </div>
  );
};

export default Empty;
