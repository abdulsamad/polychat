import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { useUser } from '@/hooks/useAccount';
import { useAtomValue } from 'jotai';
import {
  ChevronRightIcon,
  ClapperboardIcon,
  Columns3Icon,
  FileTextIcon,
  ImageIcon,
  KeyRoundIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PencilRulerIcon,
  ScanSearchIcon,
  ScrollTextIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';

import { threadsRefreshAtom, workspaceReadyAtom, type IThreads } from '@/store';
import { DEMO_COMPARE_PARAM } from '@/utils/demo-compare';
import { demoSummaries } from '@/utils/demo-threads';
import { cn } from '@/utils';
import { getThreads } from '@/utils/storage';

import { START_CARD, START_CARD_ICON } from './start-card';

const demoIcons: Record<string, LucideIcon> = {
  'demo-sketch': PencilRulerIcon,
  'demo-profit': TrendingDownIcon,
  'demo-image': ImageIcon,
  'demo-contract': ScrollTextIcon,
  'demo-video': ClapperboardIcon,
  'demo-spending': WalletIcon,
  'demo-photo': ScanSearchIcon,
  'demo-survey': FileTextIcon,
  'demo-diagram': WorkflowIcon,
  'demo-customers': ListChecksIcon,
  'demo-forecast': TrendingUpIcon,
};

/** Marks what used an API key. The line above the cards says what it means. */
const KEY_ICON = 'inline size-3 align-[-0.125em]';

interface DemoCard {
  id: string;
  name: string;
  href: string;
  summary?: string;
  usedKey: boolean;
  /** Set on a card that fills a row of three, with room to say more. */
  wideSummary?: string;
  Icon: LucideIcon;
}

// Compare is a page of its own, so its example is a saved run rather than a chat, and it can't be
// deleted. It comes first: answers from several models are what sets PolyChat apart.
const compareCard: DemoCard = {
  id: 'demo-compare',
  name: 'Compare 3 models',
  href: `/compare?${DEMO_COMPARE_PARAM}=1`,
  summary: '3 answers',
  usedKey: true,
  Icon: Columns3Icon,
};

const compareWideSummary = 'Gemini, GPT and Claude answer the same question side by side';

/**
 * The example chats as cards on the empty home screen. Phones keep the sidebar closed, so without
 * these a phone visitor never finds the examples. Shows only the demos the visitor still has.
 */
const DemoCards = () => {
  const threadsRefresh = useAtomValue(threadsRefreshAtom);
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const [demos, setDemos] = useState<IThreads>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const idPrefix = useId();
  const { isSignedIn } = useUser();

  useEffect(() => {
    if (!workspaceReady) return;
    let isActive = true;
    void getThreads()
      .then((threads) => {
        if (!isActive) return;
        setDemos(
          (threads || [])
            .filter(({ metadata }) => metadata.isDemo)
            .sort((a, b) => b.metadata.timestamp - a.metadata.timestamp)
        );
        setHasLoaded(true);
      })
      .catch(() => {
        if (isActive) setHasLoaded(true);
      });
    return () => {
      isActive = false;
    };
  }, [threadsRefresh, workspaceReady]);

  // Most first visits have demos, so hold their row on phones while storage loads; otherwise
  // the centered greeting jumps up when the cards arrive.
  if (!hasLoaded) return <div aria-hidden="true" className="mt-10 min-h-[11.875rem] sm:hidden" />;
  if (!demos.length) return null;

  const cards: DemoCard[] = [
    // Filling the first row keeps the rows below it full, so no card is left alone on the last one.
    demos.length % 3 ? compareCard : { ...compareCard, wideSummary: compareWideSummary },
    ...demos.map(({ id, metadata: { name, demoKeyModel } }) => ({
      id,
      name,
      href: `/${id}`,
      summary: demoSummaries[id],
      usedKey: Boolean(demoKeyModel),
      Icon: demoIcons[id] ?? MessageSquareIcon,
    })),
  ];

  return (
    <section
      className="@container mt-10 w-full max-w-3xl sm:mt-6"
      aria-labelledby="demo-cards-heading">
      <h2
        id="demo-cards-heading"
        className="text-left text-sm font-medium text-foreground @min-[30.5rem]:mt-3 @min-[30.5rem]:text-center @min-[30.5rem]:text-base @min-[30.5rem]:font-semibold">
        Explore examples
      </h2>
      <p className="mt-0.5 mb-2 text-left text-xs text-muted-foreground @min-[30.5rem]:mb-3 @min-[30.5rem]:text-center">
        <KeyRoundIcon aria-hidden="true" className={KEY_ICON} />{' '}
        <span aria-hidden="true">= used</span>
        <span className="sr-only">Key icon: used</span> an API key. The rest work free
        {isSignedIn ? '' : ' after you sign in'}.
      </p>
      {/* Phones scroll two rows of cards sideways above the composer; wider screens wrap them in
          centered rows. Sized by this section, not the window: the sidebar takes part of that. role="list" keeps Safari announcing a list once Tailwind removes the markers. */}
      <ul
        role="list"
        className="-mx-4 grid auto-cols-[15rem] grid-flow-col grid-rows-2 snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 py-1 sm:-mx-9 sm:scroll-px-9 sm:px-9 [scrollbar-width:none] @min-[30.5rem]:mx-0 @min-[30.5rem]:flex @min-[30.5rem]:flex-wrap @min-[30.5rem]:justify-center @min-[30.5rem]:overflow-visible @min-[30.5rem]:p-0 [&::-webkit-scrollbar]:hidden">
        {cards.map(({ id, name, href, summary, wideSummary, usedKey, Icon }, index) => {
          const titleId = `${idPrefix}-${id}-title`;
          const summaryId = `${idPrefix}-${id}-summary`;
          return (
            <li
              key={id}
              className={cn(
                'min-w-0 shrink-0 snap-start @min-[30.5rem]:w-[calc(50%-0.25rem)]',
                wideSummary ? '@min-[46rem]:w-full' : '@min-[46rem]:w-[calc(33.333%-0.334rem)]'
              )}>
              <Link
                to={href}
                aria-labelledby={titleId}
                aria-describedby={summary ? summaryId : undefined}
                style={{ animationDelay: `${index * 40}ms` }}
                className={START_CARD}>
                <span className={START_CARD_ICON}>
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span id={titleId} className="text-sm font-medium text-foreground">
                    {name}
                  </span>
                  {summary && (
                    <span id={summaryId} className="text-xs text-muted-foreground">
                      <span className={cn(wideSummary && '@min-[46rem]:hidden')}>{summary}</span>
                      {wideSummary && (
                        <span className="hidden @min-[46rem]:inline">{wideSummary}</span>
                      )}
                      {usedKey && (
                        <>
                          {' '}
                          <KeyRoundIcon
                            role="img"
                            aria-label="Used an API key"
                            className={cn('ml-0.5', KEY_ICON)}
                          />
                        </>
                      )}
                    </span>
                  )}
                </span>
                {/* Opens a chat to read, so it reads as a link rather than a prompt to run. */}
                <ChevronRightIcon
                  aria-hidden="true"
                  className="ml-auto size-4 shrink-0 self-center text-muted-foreground"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default DemoCards;
