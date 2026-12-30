import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from 'react';
import { useAtomValue, type ExtractAtomValue } from 'jotai';
import { ChevronLeftIcon, ListIcon, MessageSquareIcon, TrendingUpIcon, XIcon } from 'lucide-react';
import { motion, useTransform, type MotionValue } from 'motion/react';

import { Button } from '@/components/ui/button';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import useLiveFigures from '@/hooks/useLiveFigures';
import usePageStack from '@/hooks/usePageStack';
import useSentContext from '@/hooks/useSentContext';
import { threadAtom } from '@/store';
import { chatUsageAtom, endedMessagesAtom, settledUsageAtom } from '@/store/chat-usage';
import { cn } from '@/utils';
import { getLiveModels, getLiveStats } from '@/utils/live-usage';
import { hasPictureOfOther, type ModelUsage } from '@/utils/model-usage';
import { formatReplyPrice } from '@/utils/reply-requests';
import {
  findMostExpensive,
  getChatTokens,
  type ListedReply,
  type TokenSplit,
} from '@/utils/reply-usage';
import {
  formatChatCost,
  formatDuration,
  formatExactTokens,
  formatSpeed,
  type ThreadStats,
} from '@/utils/thread-stats';
import { count, InfoNotes, ROW_ID, RowButton, Section, SmallNote, Tag, TokenRows } from './parts';
import ModelList, { getModelRow } from './ModelList';
import ReplyList from './ReplyList';
import RequestList, { ModelName, RequestId } from './RequestList';
import TimeBar, { getTimeParts } from './TimeBar';
import TokenBar from './TokenBar';

const ESTIMATE_NOTE =
  'An estimate comes from tokens and public prices. Web search fees and some other charges are left out, so your bill may differ.';
const FIRST_WORD_NOTE = 'The wait for the first word includes thinking and searches.';
const WAITING_NOTE =
  'Waiting is the time before the model starts, and again after each tool it uses.';
const SPEED_NOTE = 'tok/s is how many tokens the model writes each second.';
const CACHED_NOTE = 'Cached input was sent before, and providers usually charge less for it.';
const THINKING_NOTE = 'Thinking is part of the output.';
const HIDDEN_THINKING_NOTE = 'It includes thinking that the model does not show.';
const LIVE_NOTE =
  'Output is an estimate while the reply is written. Its input, price and exact numbers are added when it ends.';
const MORE_ROW = 'more';
const TOP_ROW = 'top';

const describeThinkingApart = (tokens: number) =>
  `${formatExactTokens(tokens)} thinking tokens were reported, more than the output they'd be part of, so they aren't shown there.`;

const Tokens = ({
  tokens,
  notes,
  isLive,
}: {
  tokens: TokenSplit;
  notes: (string | false)[];
  isLive?: boolean;
}) => (
  <Section
    name="Tokens"
    about={
      (isLive || Boolean(tokens.cached) || Boolean(tokens.thinking)) && (
        <InfoNotes
          label="About these tokens"
          notes={[
            isLive && LIVE_NOTE,
            tokens.cached && CACHED_NOTE,
            tokens.thinking && THINKING_NOTE,
          ]}
        />
      )
    }
    isMissing={tokens.total === undefined}
    figure={
      tokens.total === undefined
        ? 'Total not reported'
        : `${isLive ? '~' : ''}${formatExactTokens(tokens.total)}`
    }>
    <TokenBar
      tokens={isLive && tokens.input === undefined ? { other: 0 } : tokens}
      className="h-2.5 rounded-full"
    />
    <TokenRows tokens={tokens} isLive={isLive} />
    {[
      tokens.other > 0 && "Not split: in the total, but the provider doesn't say as what.",
      ...notes,
    ].map((note) => note && <SmallNote key={note}>{note}</SmallNote>)}
  </Section>
);

const NoTokens = ({ children }: { children: ReactNode }) => (
  <Section name="Tokens" isMissing figure="Not reported">
    <SmallNote>{children}</SmallNote>
  </Section>
);

const PriceInfo = () => <InfoNotes label="About estimated prices" notes={[ESTIMATE_NOTE]} />;

const Credits = ({ credits }: { credits: number }) => (
  <Section name="Firecrawl" figure={count(credits, 'credit')} />
);

type ChatUsage = ExtractAtomValue<typeof chatUsageAtom>;

/** The requests that have a page of their own. A single one fits on the reply's. */
const getListedRequests = ({ tokens, requests }: ListedReply) =>
  tokens && requests.length === 1 ? [] : requests;

const ReplyPrice = ({ price }: { price: NonNullable<ListedReply['price']> }) => {
  const { cost, isPartial } = price;
  return (
    <Section
      name="Price"
      isMissing={!cost}
      about={
        cost?.isEstimate ? (
          <>
            <Tag>Estimated</Tag>
            <PriceInfo />
          </>
        ) : (
          cost && cost.usd > 0 && !isPartial && <Tag>Reported by provider</Tag>
        )
      }
      figure={formatReplyPrice(price)}>
      {!cost && <SmallNote>Not reported, or from before prices were saved.</SmallNote>}
      {isPartial && <SmallNote>Part of the price isn&apos;t known.</SmallNote>}
    </Section>
  );
};

const ReplyTime = ({ reply, ms }: { reply: ListedReply; ms: number }) => {
  const { tokens, firstWordMs, timeSplit, tokensPerSecond, requests } = reply;
  return (
    <Section
      name="Time"
      about={
        <>
          {tokensPerSecond !== undefined && <Tag>{formatSpeed(tokensPerSecond)}</Tag>}
          {(timeSplit || firstWordMs !== undefined || tokensPerSecond !== undefined) && (
            <InfoNotes
              label="About this time"
              notes={[
                timeSplit ? WAITING_NOTE : firstWordMs !== undefined && FIRST_WORD_NOTE,
                timeSplit &&
                  !timeSplit.thinking &&
                  Boolean(tokens?.thinking) &&
                  HIDDEN_THINKING_NOTE,
                tokensPerSecond !== undefined && SPEED_NOTE,
              ]}
            />
          )}
        </>
      }
      figure={formatDuration(ms)}>
      {timeSplit ? (
        <TimeBar parts={getTimeParts(timeSplit)} />
      ) : (
        firstWordMs !== undefined && (
          <TimeBar
            parts={[
              { part: 'waiting', label: 'To first word', ms: firstWordMs },
              {
                part: 'writing',
                label: requests.length > 1 ? 'The rest' : 'Writing',
                ms: ms - firstWordMs,
              },
            ]}
          />
        )
      )}
    </Section>
  );
};

const ReplyDetails = ({
  reply,
  hasPrice,
  onJump,
  onMore,
}: {
  reply: ListedReply;
  hasPrice: boolean;
  /** Unset where it opened from the reply itself. */
  onJump?: () => void;
  onMore: () => void;
}) => {
  const { tokens, ms, credits, requests } = reply;
  const listed = getListedRequests(reply);
  const [only] = listed.length ? [] : requests;
  // An example names its model in the chat, which isn't always the one saved with it.
  const model = hasPrice ? reply.model : undefined;

  return (
    <>
      {tokens ? (
        <Tokens
          tokens={tokens}
          notes={[
            reply.isPictureUncounted &&
              "The picture isn't in the tokens: its model didn't report any.",
            tokens.thinkingApart !== undefined && describeThinkingApart(tokens.thinkingApart),
          ]}
        />
      ) : (
        <NoTokens>
          {reply.isUncounted
            ? `This reply ended early${listed.length ? '. Only the requests it finished are known' : ''}.`
            : 'The provider sent no token count with it.'}
        </NoTokens>
      )}
      {hasPrice && reply.price && <ReplyPrice price={reply.price} />}
      {ms !== undefined && <ReplyTime reply={reply} ms={ms} />}
      {credits !== undefined && <Credits credits={credits} />}
      {(model || reply.hadMemories) && (
        <dl className="grid gap-1.5 border-t border-border/70 px-4 py-3">
          {model && (
            <Fact name="Model">
              <span className="[overflow-wrap:anywhere]">{model}</span>
            </Fact>
          )}
          {reply.hadMemories && <Fact name="Also sent">Your memories</Fact>}
        </dl>
      )}
      {onJump && <RowButton icon={MessageSquareIcon} label="Show in chat" onOpen={onJump} />}
      {listed.length > 0 && (
        <RowButton
          {...{ [ROW_ID]: MORE_ROW }}
          icon={ListIcon}
          label={count(listed.length, 'request')}
          onOpen={onMore}
        />
      )}
      {only?.id && (
        <section className="grid gap-2 border-t border-border/70 px-4 pt-3 pb-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h3 className="text-muted-foreground">Request ID</h3>
            {only.model && only.model !== model && <ModelName>{only.model}</ModelName>}
          </div>
          <RequestId id={only.id} label="Request ID" />
        </section>
      )}
    </>
  );
};

type Seen = ReturnType<typeof useSentContext>;

const Fact = ({
  name,
  about,
  children,
}: {
  name: string;
  about?: ReactNode;
  children: ReactNode;
}) => (
  <div className="flex items-baseline justify-between gap-4">
    <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
      {name}
      {about}
    </dt>
    <dd className="text-right font-medium text-balance tabular-nums">{children}</dd>
  </div>
);

const SeenFact = ({ seen }: { seen: NonNullable<Seen> }) => (
  <dl className="border-t border-border/70 px-4 py-3">
    <Fact name="The model sees">{seen}</Fact>
  </dl>
);

const Unlisted = ({ replies }: { replies: number }) =>
  replies > 0 && (
    <div className="border-t border-border/70 px-4 py-3">
      <SmallNote>
        {replies === 1
          ? "1 reply isn't listed, as nothing is known of what it used."
          : `${formatExactTokens(replies)} replies aren't listed, as nothing is known of what they used.`}
      </SmallNote>
    </div>
  );

/** Kept, as every page is drawn again when one opens and a long chat has hundreds of rows. */
const ChatMore = memo(function ChatMore({
  usage,
  hasPrice,
  hasModels,
  seen,
  onShow,
}: {
  usage: ChatUsage;
  hasModels: boolean;
  hasPrice: boolean;
  seen: Seen;
  onShow: (id: string, row: string) => void;
}) {
  const { stats, replies, replyCount } = usage;
  const { medianTtftMs, cost } = stats;
  const unlisted = replyCount - replies.length;
  return (
    <>
      {(medianTtftMs !== undefined || seen) && (
        <dl className="grid gap-1.5 px-4 py-3 [&:has(+ol)]:border-b [&:has(+ol)]:border-border/70">
          {medianTtftMs !== undefined && (
            <Fact
              name="Typical first word"
              about={<InfoNotes label="About the first word" notes={[FIRST_WORD_NOTE]} />}>
              {formatDuration(medianTtftMs)}
            </Fact>
          )}
          {seen && <Fact name="The model sees">{seen}</Fact>}
        </dl>
      )}
      <ReplyList
        replies={replies}
        hasUnlisted={unlisted > 0}
        isPaid={hasPrice && Boolean(cost?.usd)}
        showsModel={hasModels}
        onShow={onShow}
      />
      <Unlisted replies={unlisted} />
    </>
  );
});

/** The replies of one of the chat's models. */
const ModelReplies = memo(function ModelReplies({
  usage: { model, replies: replyCount, cost },
  replies,
  onShow,
}: {
  usage: ModelUsage;
  replies: ListedReply[];
  onShow: (id: string, row: string) => void;
}) {
  const own = useMemo(() => replies.filter((reply) => reply.model === model), [replies, model]);
  const unlisted = replyCount - own.length;
  const withPictures = own.filter(hasPictureOfOther).length;
  return (
    <>
      {withPictures > 0 && (
        <div className="border-b border-border/70 px-4 py-3">
          <SmallNote>
            {withPictures === 1
              ? "1 reply includes a picture another model made. It counts for that model, not in this one's total."
              : `${formatExactTokens(withPictures)} replies include pictures another model made. They count for that model, not in this one's total.`}
          </SmallNote>
        </div>
      )}
      <ReplyList
        replies={own}
        hasUnlisted={unlisted > 0}
        isPaid={Boolean(cost?.usd)}
        showsModel={false}
        onShow={onShow}
      />
      <Unlisted replies={unlisted} />
    </>
  );
});

const ChatTime = ({
  stats,
  replyCount,
  isLive,
}: Pick<ChatUsage, 'stats' | 'replyCount'> & { isLive: boolean }) => {
  const { averageTokensPerSecond, medianReplyMs, timedReplies, splitReplies, timeSplit } = stats;
  return (
    <Section
      name="Time"
      about={
        <>
          {timedReplies > 1 && medianReplyMs !== undefined && (
            <Tag>{formatDuration(medianReplyMs)} typical reply</Tag>
          )}
          {averageTokensPerSecond !== undefined && <Tag>{formatSpeed(averageTokensPerSecond)}</Tag>}
          {(timeSplit || averageTokensPerSecond !== undefined) && (
            <InfoNotes
              label="About this time"
              notes={[
                timeSplit && WAITING_NOTE,
                averageTokensPerSecond !== undefined && SPEED_NOTE,
              ]}
            />
          )}
        </>
      }
      figure={formatDuration(stats.totalReplyMs, isLive)}>
      {timeSplit && <TimeBar parts={getTimeParts(timeSplit)} isLive={isLive} />}
      {replyCount > timedReplies && timedReplies > 0 && (
        <SmallNote>Of {count(timedReplies, 'reply', 'replies')} with a time.</SmallNote>
      )}
      {timeSplit && splitReplies < timedReplies && (
        <SmallNote>
          The bar is of {splitReplies} of {timedReplies} replies: the others are from before it was
          recorded, or are pictures and videos.
        </SmallNote>
      )}
    </Section>
  );
};

const ChatDetails = ({
  usage,
  liveStats,
  models,
  liveModel,
  hasPrice,
  seen,
  onShow,
  onShowModel,
  onMore,
}: {
  usage: ChatUsage;
  /** The chat's figures with those of the reply being written, which `usage` leaves out. */
  liveStats?: ThreadStats;
  /** Empty with fewer than two. */
  models: readonly ModelUsage[];
  liveModel?: string;
  hasPrice: boolean;
  seen: Seen;
  onShow: (id: string, row: string) => void;
  onShowModel: (model: string) => void;
  onMore: () => void;
}) => {
  const { replies } = usage;
  const stats = liveStats ?? usage.stats;
  const replyCount = usage.replyCount + (liveStats ? 1 : 0);
  const { unpricedReplies, estimatedReplies, uncountedReplies } = stats;
  const tokens = stats.totalTokens ? getChatTokens(stats) : undefined;
  // One that ended early may have cost the most, for all that is known.
  const top = hasPrice && !uncountedReplies ? findMostExpensive(replies) : undefined;
  const cost = formatChatCost(stats);
  const thinkingApart = replies.reduce(
    (total, reply) => total + (reply.tokens?.thinkingApart ?? 0),
    0
  );

  return (
    <>
      {tokens ? (
        <Tokens
          tokens={tokens}
          isLive={Boolean(liveStats)}
          notes={[
            uncountedReplies > 0 &&
              `${count(uncountedReplies, 'reply', 'replies')} ended early, so ${uncountedReplies === 1 ? 'its' : 'their'} tokens aren't counted.`,
            thinkingApart > 0 && describeThinkingApart(thinkingApart),
          ]}
        />
      ) : liveStats ? (
        <Section name="Tokens" isMissing figure="None yet" />
      ) : (
        <NoTokens>
          {uncountedReplies === replyCount
            ? replyCount === 1
              ? 'The reply ended early.'
              : 'Every reply ended early.'
            : 'The provider sent no token counts.'}
        </NoTokens>
      )}
      {hasPrice && (replies.length > 0 || (liveStats && cost)) && (
        <Section
          name="Price"
          isMissing={!cost}
          about={
            cost &&
            estimatedReplies > 0 && (
              <>
                <Tag>
                  {stats.isAllEstimated
                    ? 'Estimated'
                    : `${estimatedReplies} of ${replyCount} estimated`}
                </Tag>
                <PriceInfo />
              </>
            )
          }
          figure={cost ?? 'Unknown'}>
          {unpricedReplies > 0 && (
            <SmallNote>
              The full price of {count(unpricedReplies, 'reply', 'replies')} isn&apos;t known.
            </SmallNote>
          )}
        </Section>
      )}
      {models.length > 0 && (
        <ModelList
          models={models}
          liveModel={liveModel}
          listedModels={new Set(replies.map(({ model }) => model))}
          onShow={onShowModel}
        />
      )}
      {stats.timedReplies > 0 && (
        <ChatTime stats={stats} replyCount={replyCount} isLive={Boolean(liveStats)} />
      )}
      {stats.firecrawlCredits > 0 && <Credits credits={stats.firecrawlCredits} />}
      {top?.price && (
        <RowButton
          {...{ [ROW_ID]: TOP_ROW }}
          icon={TrendingUpIcon}
          label="Most expensive"
          onOpen={() => onShow(top.id, TOP_ROW)}>
          <span className="min-w-0 truncate text-muted-foreground @max-[21rem]:sr-only">
            {top.question}
          </span>
          <span className="shrink-0 font-medium tabular-nums">{formatReplyPrice(top.price)}</span>
        </RowButton>
      )}
      {usage.replyCount > 1 && replies.length > 0 && (
        <RowButton
          {...{ [ROW_ID]: MORE_ROW }}
          icon={ListIcon}
          label="Every reply"
          onOpen={onMore}
        />
      )}
      {!replies.length && seen && <SeenFact seen={seen} />}
    </>
  );
};

/** A page of the card: the chat or one reply, or what is behind that. */
export interface UsagePage {
  replyId?: string;
  /** The replies of this one. */
  model?: string;
  isMore?: boolean;
  /** The row pressed on it, once another page is open over it. */
  row?: string;
}

const getPageKey = ({ replyId, model, isMore }: UsagePage, index: number) =>
  `${index} ${replyId ?? model ?? 'chat'} ${isMore ? 'more' : ''}`;

const PageView = ({
  position,
  index,
  isOpen,
  children,
}: {
  position: MotionValue<number>;
  index: number;
  isOpen: boolean;
  children: ReactNode;
}) => {
  const x = useTransform(position, (at) => `${(index - at) * 100}%`);
  return (
    <motion.div
      style={{ x }}
      inert={!isOpen}
      className={cn(
        'max-h-[calc(var(--usage-room)-var(--usage-header,3.25rem))] w-full touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]',
        isOpen ? 'relative' : 'absolute top-0 left-0'
      )}>
      {children}
    </motion.div>
  );
};

/** A line of the header. It fades into the next page's, unless that says the same. */
const HeaderLine = ({
  position,
  index,
  lines,
  children,
}: {
  position: MotionValue<number>;
  index: number;
  /** This line on every page. */
  lines: string[];
  children: ReactNode;
}) => {
  const opacity = useTransform(position, (at) => {
    const away = Math.abs(index - at);
    if (lines[index] === lines[index + Math.sign(at - index)]) return away <= 0.5 ? 1 : 0;
    // Readable for most of a slow swipe, and never both in full.
    return Math.min(1, Math.max(0, 3 - 5.5 * away));
  });
  return <motion.div style={{ opacity }}>{children}</motion.div>;
};

/** What the open chat used, or one of its replies, in pages that lie beside each other. */
const UsageDetails = ({
  pages,
  onPagesChange,
  openedOnId,
  Title,
  onClose,
  onJump,
}: {
  /** The open page last, over those it was opened from. */
  pages: UsagePage[];
  onPagesChange: (pages: UsagePage[]) => void;
  openedOnId?: string;
  /** Names the popover or drawer around it. */
  Title: ElementType;
  onClose: () => void;
  onJump: (id: string) => void;
}) => {
  const live = useLiveFigures();
  const messages = useAtomValue(endedMessagesAtom);
  const liveStats = live && getLiveStats(messages, live);
  // It keeps this shape until it is opened again, or it would jump as the reply ends.
  const [wasLive, setWasLive] = useState(false);
  if (live && !wasLive) setWasLive(true);
  const usage = useAtomValue(live ? settledUsageAtom : chatUsageAtom);
  const seen = useSentContext();
  // The example chats were not the person's own run, so they have no price.
  const hasPrice = !useAtomValue(threadAtom)?.metadata.isDemo;
  const allModels = live ? getLiveModels(messages, live) : usage.models;
  const models = hasPrice && allModels.length > 1 ? allModels : [];
  const hasReplyModels = models.filter(({ replies }) => replies).length > 1;
  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownRef = useRef(pages);
  /** Closed pages that are still on their way out. */
  const [leaving, setLeaving] = useState<UsagePage[]>([]);
  const depth = pages.length - 1;

  const open = (next: UsagePage, row: string) => {
    setLeaving([]);
    onPagesChange([...pages.slice(0, -1), { ...pages[depth], row }, next]);
  };
  const goBack = () => {
    if (!depth) return;
    setLeaving([pages[depth], ...leaving]);
    onPagesChange(pages.slice(0, -1));
  };
  const { boxRef, position, swipeHandlers } = usePageStack({
    depth,
    onBack: goBack,
    onSettle: () => setLeaving([]),
  });
  // One opened on a reply closes from there: nobody has been on the chat's page under it.
  useBackDismiss(goBack, depth > (pages[0].row ? 0 : 1));

  // The pressed button goes with the page it was on.
  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = pages;
    if (before === pages) return;
    const id = pages.length < before.length ? pages[pages.length - 1].row : undefined;
    const view = boxRef.current?.children[pages.length - 1];
    const row = id && view?.querySelector<HTMLElement>(`[${ROW_ID}="${CSS.escape(id)}"]`);
    (row || titleRef.current)?.focus({ preventScroll: true });
    if (!row || !view) return;
    // Out of view when the page was drawn again. scrollIntoView would move the box sideways.
    const [{ top }, box] = [row.getBoundingClientRect(), view.getBoundingClientRect()];
    // The buttons that stay on top of a list cover this much of it.
    const start = box.top + (parseFloat(getComputedStyle(row).scrollMarginTop) || 0);
    if (top < start || top >= box.bottom) view.scrollTop += top - start;
  }, [pages, boxRef]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const observer = new ResizeObserver(() =>
      rootRef.current?.style.setProperty('--usage-header', `${header.offsetHeight}px`)
    );
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  const replyCount = count(usage.replyCount, 'reply', 'replies');
  const views = [...pages, ...leaving].map((page, index) => {
    const reply = usage.replies.find(({ id }) => id === page.replyId);
    // A reply that is gone, as while it is written again, leaves the chat.
    const listed = reply ? getListedRequests(reply) : [];
    const isMore = Boolean(
      page.isMore && (reply ? listed.length : !page.replyId && usage.replyCount > 1)
    );
    const model = page.model && usage.models.find((one) => one.model === page.model);
    const about = reply ? 'This reply' : 'This chat';
    const more = isMore && (reply ? count(listed.length, 'request') : 'Every reply');
    return {
      key: getPageKey(page, index),
      reply,
      model,
      isMore,
      title: model ? model.model : more || about,
      about: reply
        ? reply.question
        : model
          ? `${about}, ${count(model.replies, 'reply', 'replies')} of ${formatExactTokens(usage.replyCount)}`
          : more
            ? `${about}, ${replyCount}`
            : !live
              ? replyCount
              : usage.replyCount
                ? `${replyCount}, writing another`
                : 'Writing a reply',
      backLabel: model
        ? `the replies of ${model.model}`
        : isMore
          ? 'every reply'
          : about.toLowerCase(),
    };
  });
  // Its figures are the chat's, so a page between them would say all of it twice.
  const onlyReply = !wasLive && usage.replyCount === 1 ? usage.replies[0] : undefined;
  const titles = views.map(({ title }) => title);
  const abouts = views.map(({ about }) => about);
  const backOpacity = useTransform(position, [0, 1], [0, 1]);
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  });
  const openReply = useCallback(
    (replyId: string, row: string) => openRef.current({ replyId }, row),
    []
  );
  const openModel = (model: string) => open({ model }, getModelRow(model));
  const openMore = () => open({ replyId: views[depth].reply?.id, isMore: true }, MORE_ROW);

  return (
    <div
      ref={rootRef}
      {...swipeHandlers}
      className="@container flex touch-pan-y min-h-0 flex-col text-[0.8125rem] leading-5 contrast-more:[&_.text-muted-foreground]:text-foreground">
      <div
        ref={headerRef}
        className="relative flex shrink-0 items-center gap-1 border-b border-border/70 px-4 py-2.5">
        {views.length > 1 && (
          <motion.div
            style={{ opacity: backOpacity }}
            inert={!depth}
            className="absolute top-1/2 left-2 z-10 -translate-y-1/2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 pointer-coarse:size-11"
              onClick={goBack}>
              <ChevronLeftIcon className="size-4" />
              <span className="sr-only">Back to {views[Math.max(0, depth - 1)].backLabel}</span>
            </Button>
          </motion.div>
        )}
        <div className="relative min-w-0 flex-1">
          {views.map(({ key, title, about }, index) => {
            const isOpen = index === depth;
            const Heading = isOpen ? Title : 'p';
            return (
              <div
                key={key}
                aria-hidden={!isOpen || undefined}
                className={cn(
                  index > 0 && 'pl-7 pointer-coarse:pl-10',
                  !isOpen && 'pointer-events-none absolute inset-x-0 top-0'
                )}>
                <HeaderLine position={position} index={index} lines={titles}>
                  <Heading
                    {...(isOpen && { ref: titleRef, tabIndex: -1, 'data-usage-title': true })}
                    className="truncate text-[0.9375rem] leading-5 font-semibold tracking-normal outline-none">
                    {title}
                  </Heading>
                </HeaderLine>
                <HeaderLine position={position} index={index} lines={abouts}>
                  <p className="truncate text-xs text-muted-foreground">{about}</p>
                </HeaderLine>
              </div>
            );
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mr-2 size-8 shrink-0 text-muted-foreground pointer-coarse:size-11"
          onClick={onClose}>
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </Button>
      </div>
      <div ref={boxRef} className="relative overflow-clip">
        {views.map(({ key, reply, model, isMore }, index) => (
          <PageView key={key} position={position} index={index} isOpen={index === depth}>
            {reply ? (
              isMore ? (
                <RequestList requests={getListedRequests(reply)} />
              ) : (
                <ReplyDetails
                  reply={reply}
                  hasPrice={hasPrice}
                  onJump={reply.id === openedOnId ? undefined : () => onJump(reply.id)}
                  onMore={openMore}
                />
              )
            ) : model ? (
              <ModelReplies usage={model} replies={usage.replies} onShow={openReply} />
            ) : onlyReply ? (
              <>
                <ReplyDetails
                  reply={onlyReply}
                  hasPrice={hasPrice}
                  onMore={() => open({ replyId: onlyReply.id, isMore: true }, MORE_ROW)}
                />
                {seen && <SeenFact seen={seen} />}
              </>
            ) : isMore ? (
              <ChatMore
                usage={usage}
                hasPrice={hasPrice}
                hasModels={hasReplyModels}
                seen={seen}
                onShow={openReply}
              />
            ) : (
              <ChatDetails
                usage={usage}
                liveStats={liveStats}
                models={models}
                liveModel={live?.model}
                hasPrice={hasPrice}
                seen={seen}
                onShow={openReply}
                onShowModel={openModel}
                onMore={openMore}
              />
            )}
          </PageView>
        ))}
      </div>
    </div>
  );
};

export default UsageDetails;
