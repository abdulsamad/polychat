import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ElementType,
  type ReactNode,
} from 'react';
import { useAtomValue, type ExtractAtomValue } from 'jotai';
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from 'lucide-react';
import { motion, useTransform, type MotionValue } from 'motion/react';

import { Button } from '@/components/ui/button';
import CopyButton from '@/components/Message/CopyButton';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import usePageStack from '@/hooks/usePageStack';
import useSentContext from '@/hooks/useSentContext';
import { threadAtom } from '@/store';
import { chatUsageAtom } from '@/store/chat-usage';
import { cn } from '@/utils';
import { formatReplyPrice } from '@/utils/reply-requests';
import {
  describePrice,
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
  formatTokens,
} from '@/utils/thread-stats';
import RequestList from './RequestList';
import TimeBar from './TimeBar';
import TokenBar, { getTokenParts, Swatch } from './TokenBar';

const ESTIMATE_NOTE =
  'An estimate comes from tokens and public prices. Web search fees and some other charges are left out, so your bill may differ.';
const FIRST_WORD_NOTE = 'The wait for the first word includes thinking and searches.';
const WAITING_NOTE = 'Waiting is for the model to begin, also after each tool.';
const HIDDEN_THINKING_NOTE = 'It includes thinking that the model does not show.';
/** Names a row that opens another page of the card, for the focus to go back to. */
const ROW_ID = 'data-usage-row';
const MORE_ROW = 'more';
const TOP_ROW = 'top';

const count = (amount: number, one: string, many = `${one}s`) =>
  `${formatExactTokens(amount)} ${amount === 1 ? one : many}`;

const Row = ({
  label,
  children,
  note,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
}) => (
  <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 border-t border-border/70 py-2.5">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right font-medium text-balance tabular-nums">{children}</dd>
    {note && (
      <dd className="col-span-2 text-right text-xs text-balance text-muted-foreground tabular-nums">
        {note}
      </dd>
    )}
  </div>
);

const PART_NOTES = {
  input: ({ cached }: TokenSplit) =>
    cached === undefined ? '' : cached ? `${formatExactTokens(cached)} cached` : 'none cached',
  output: ({ thinking }: TokenSplit) => (thinking ? `${formatExactTokens(thinking)} thinking` : ''),
  other: () => '',
};

/** What each color is, with its numbers. */
export const TokenRows = ({ tokens }: { tokens: TokenSplit }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-2 gap-y-1 tabular-nums @max-[18rem]:grid-cols-[auto_minmax(0,1fr)_auto]">
    {getTokenParts(tokens).map(({ part, label, tokens: size, percent }) => (
      <div key={part} className="col-span-full grid grid-cols-subgrid items-baseline">
        <Swatch part={part} />
        <dt className="min-w-0 @max-[18rem]:row-span-2">
          <span className="font-medium">{label}</span>{' '}
          <span className="text-muted-foreground">{PART_NOTES[part](tokens)}</span>
        </dt>
        <dd className="text-right font-medium">{formatExactTokens(size)}</dd>
        <dd className="min-w-10 pl-1 text-right text-muted-foreground @max-[18rem]:col-start-3 @max-[18rem]:row-start-2">
          {percent}
        </dd>
      </div>
    ))}
  </dl>
);

const SmallNote = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-balance text-muted-foreground">{children}</p>
);

const Tokens = ({ tokens, note }: { tokens: TokenSplit; note?: ReactNode }) => (
  <section className="grid gap-2 pb-3">
    <p className="flex items-baseline justify-between gap-4">
      <span className="text-muted-foreground">Tokens</span>
      <span className="font-medium tabular-nums">
        {tokens.total === undefined ? 'Total not reported' : formatExactTokens(tokens.total)}
      </span>
    </p>
    <TokenBar tokens={tokens} className="h-2.5 rounded-sm" />
    <TokenRows tokens={tokens} />
    {tokens.other > 0 && (
      <SmallNote>Not split: in the total, but the provider doesn&apos;t say as what.</SmallNote>
    )}
    {note}
  </section>
);

const NoTokens = ({ children }: { children: ReactNode }) => (
  <section className="grid gap-1 pb-3">
    <p className="flex items-baseline justify-between gap-4">
      <span className="text-muted-foreground">Tokens</span>
      <span className="font-medium">Not reported</span>
    </p>
    <SmallNote>{children}</SmallNote>
  </section>
);

const CreditsRow = ({ credits, note }: { credits: number; note: string }) => (
  <Row label="Firecrawl" note={note}>
    {count(credits, 'credit')}
  </Row>
);

/** "2 requests, speed and notes" */
const nameParts = (parts: (string | false | undefined)[]) => {
  const said = parts.filter(Boolean).join(', ');
  const last = said.lastIndexOf(', ');
  const text = last < 0 ? said : `${said.slice(0, last)} and ${said.slice(last + 2)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const Notes = ({ notes }: { notes: (string | false | undefined)[] }) => {
  const said = notes.filter(Boolean);
  if (!said.length) return null;
  return (
    <p className="border-t border-border/70 py-2.5 text-xs leading-5 text-muted-foreground">
      {said.join(' ')}
    </p>
  );
};

const describeThinkingApart = (tokens: number) =>
  `${formatExactTokens(tokens)} thinking tokens were reported, more than the output they'd be part of, so they aren't shown there.`;

/** Wider than the text in it, so that neither its color nor the focus ring touches a letter. */
const PRESSABLE =
  '-mx-2 w-[calc(100%+1rem)] rounded-sm px-2 text-left outline-none hover:bg-muted/60 active:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11';

const RowButton = ({ className, ...props }: ComponentProps<'button'>) => (
  <div className="border-t border-border/70">
    <button
      type="button"
      className={cn(PRESSABLE, 'flex min-h-10 items-center gap-x-4', className)}
      {...props}
    />
  </div>
);

const MoreRow = ({ label, onOpen }: { label: string; onOpen: () => void }) =>
  label && (
    <RowButton {...{ [ROW_ID]: MORE_ROW }} onClick={onOpen} className="font-medium text-primary">
      {label}
      <ChevronRightIcon aria-hidden="true" className="ml-auto size-3.5 shrink-0" />
    </RowButton>
  );

/** Prices in a chat that has any, and tokens otherwise. */
const describeListed = ({ price, tokens, ms, isUncounted }: ListedReply, isPaid: boolean) => {
  if (isPaid) return describePrice(price);
  if (tokens?.total !== undefined) return `${formatTokens(tokens.total)} tokens`;
  if (isUncounted) return 'Ended early';
  return ms === undefined ? 'Not reported' : formatDuration(ms);
};

type ChatUsage = ExtractAtomValue<typeof chatUsageAtom>;

/** What the page behind a reply's own has, and what it is called. */
const getReplyMore = (reply: ListedReply) => {
  const { tokens, tokensPerSecond, credits, requests } = reply;
  // Of a single request the reply says all but the ID, unless it ended before it could.
  const requestId = tokens && requests.length === 1 ? requests[0].id : undefined;
  const listed = tokens && requests.length === 1 ? [] : requests;
  const label = nameParts([
    listed.length > 0 && count(listed.length, 'request'),
    tokensPerSecond !== undefined && 'speed',
    tokens && credits !== undefined && 'credits',
    requestId && 'request ID',
  ]);
  return { label, listed, requestId };
};

const ReplyCredits = ({ credits }: Pick<ListedReply, 'credits'>) =>
  credits !== undefined && (
    <CreditsRow credits={credits} note="For searches and page reads, as Firecrawl reports it" />
  );

const ReplyMore = ({ reply }: { reply: ListedReply }) => {
  const { tokens, tokensPerSecond, credits } = reply;
  const { listed, requestId } = getReplyMore(reply);
  return (
    <>
      <dl>
        {tokensPerSecond !== undefined && <Row label="Speed">{formatSpeed(tokensPerSecond)}</Row>}
        {tokens && <ReplyCredits credits={credits} />}
        {requestId && (
          <Row label="Request ID">
            <span className="flex min-w-0 items-center justify-end gap-1">
              <span
                title={requestId}
                className="min-w-0 truncate font-mono text-[0.6875rem] font-normal select-text [font-variant-ligatures:none]">
                {requestId}
              </span>
              <CopyButton
                text={requestId}
                label="Request ID"
                className="-my-1 size-6 shrink-0 pointer-coarse:-my-2.5 pointer-coarse:size-11"
              />
            </span>
          </Row>
        )}
      </dl>
      {listed.length > 0 && <RequestList requests={listed} />}
    </>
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
  const { tokens, ms, firstWordMs, timeSplit, credits, requests } = reply;
  const { label, listed } = getReplyMore(reply);
  const price = hasPrice ? reply.price : undefined;
  const cost = price?.cost;
  const priceNote = !cost
    ? 'Not reported, or from before prices were saved'
    : price.isPartial
      ? "Part of the price isn't known"
      : cost.isEstimate
        ? 'Estimated from public prices'
        : cost.usd > 0
          ? 'As your provider reported it'
          : undefined;

  return (
    <>
      {tokens ? (
        <Tokens
          tokens={tokens}
          note={
            reply.isPictureUncounted && (
              <SmallNote>
                The picture isn&apos;t in the tokens: its model didn&apos;t report any.
              </SmallNote>
            )
          }
        />
      ) : (
        <NoTokens>
          {reply.isUncounted
            ? `This reply ended early${listed.length ? '. Only the requests it finished are known' : ''}.`
            : 'The provider sent no token count with it.'}
        </NoTokens>
      )}
      <dl>
        {price && (
          <Row label="Price" note={priceNote}>
            {formatReplyPrice(price)}
          </Row>
        )}
        {!tokens && <ReplyCredits credits={credits} />}
        {ms !== undefined && (
          <Row
            label="Time"
            note={
              !timeSplit &&
              firstWordMs !== undefined && (
                <>
                  <span
                    aria-hidden="true"
                    className="my-1 ml-auto flex h-1 w-full max-w-56 gap-0.5">
                    <span
                      className="min-w-1 basis-0 rounded-full bg-muted-foreground/50"
                      style={{ flexGrow: firstWordMs }}
                    />
                    <span
                      className="min-w-1 basis-0 rounded-full bg-muted-foreground"
                      style={{ flexGrow: ms - firstWordMs }}
                    />
                  </span>
                  {formatDuration(firstWordMs)} to the first word,{' '}
                  {formatDuration(ms - firstWordMs)}{' '}
                  {requests.length > 1 ? 'for the rest' : 'writing'}
                </>
              )
            }>
            {formatDuration(ms)}
          </Row>
        )}
      </dl>
      {timeSplit && <TimeBar split={timeSplit} />}
      <Notes
        notes={[
          cost?.isEstimate && ESTIMATE_NOTE,
          !timeSplit && firstWordMs !== undefined && FIRST_WORD_NOTE,
          timeSplit && WAITING_NOTE,
          timeSplit && !timeSplit.thinking && Boolean(tokens?.thinking) && HIDDEN_THINKING_NOTE,
          tokens?.thinkingApart !== undefined && describeThinkingApart(tokens.thinkingApart),
        ]}
      />
      {onJump && (
        <RowButton onClick={onJump}>
          Show in chat
          <ChevronRightIcon aria-hidden="true" className="ml-auto size-3.5 shrink-0" />
        </RowButton>
      )}
      <MoreRow label={label} onOpen={onMore} />
    </>
  );
};

type Seen = ReturnType<typeof useSentContext>;

/** What the page behind the chat's own has, and what it is called. */
const getChatMore = ({ stats, replies, replyCount }: ChatUsage, hasPrice: boolean, seen: Seen) => {
  const { estimatedReplies, averageTokensPerSecond, medianTtftMs, uncountedReplies } = stats;
  const thinkingApart = replies.reduce(
    (total, reply) => total + (reply.tokens?.thinkingApart ?? 0),
    0
  );
  const listed = replyCount === 1 ? [] : replies;
  const notes = [
    hasPrice && estimatedReplies > 0 && ESTIMATE_NOTE,
    stats.timeSplit ? WAITING_NOTE : medianTtftMs !== undefined && FIRST_WORD_NOTE,
    thinkingApart > 0 && describeThinkingApart(thinkingApart),
    uncountedReplies > 0 &&
      `${count(uncountedReplies, 'reply', 'replies')} ended early, so ${uncountedReplies === 1 ? 'its' : 'their'} tokens aren't counted.`,
  ];
  const label = nameParts([
    averageTokensPerSecond !== undefined && 'speed',
    stats.timeSplit && 'time',
    listed.length > 0 && 'every reply',
    (stats.firecrawlCredits > 0 || seen || notes.some(Boolean)) && 'more',
  ]);
  return { label, listed, notes };
};

/** Kept, as every page is drawn again when one opens and a long chat has hundreds of rows. */
const ChatMore = memo(function ChatMore({
  usage,
  hasPrice,
  seen,
  onShow,
}: {
  usage: ChatUsage;
  hasPrice: boolean;
  seen: Seen;
  onShow: (id: string, row: string) => void;
}) {
  const { stats, replyCount } = usage;
  const { averageTokensPerSecond, medianTtftMs, timeSplit, splitReplies, timedReplies } = stats;
  const { listed, notes } = getChatMore(usage, hasPrice, seen);
  const isPaid = hasPrice && Boolean(stats.cost?.usd);
  const isOnly = replyCount === 1;
  return (
    <>
      <dl>
        {averageTokensPerSecond !== undefined && (
          <Row label="Speed" note={!isOnly && 'Average'}>
            {formatSpeed(averageTokensPerSecond)}
          </Row>
        )}
        {medianTtftMs !== undefined && (
          <Row label="First word" note={!isOnly && 'Typical wait'}>
            {formatDuration(medianTtftMs)}
          </Row>
        )}
        {stats.firecrawlCredits > 0 && (
          <CreditsRow credits={stats.firecrawlCredits} note="Replies that ended early included" />
        )}
        {seen && <Row label="The model sees">{seen}</Row>}
        {timeSplit && (
          <Row
            label={
              splitReplies < timedReplies
                ? `Time, ${splitReplies} of ${timedReplies} replies`
                : 'Time'
            }>
            {formatDuration(Object.values(timeSplit).reduce((total, ms) => total + ms, 0))}
          </Row>
        )}
      </dl>
      {timeSplit && <TimeBar split={timeSplit} />}
      <Notes notes={notes} />
      {listed.length > 0 && (
        <ol className="pb-2">
          {listed.map((reply) => (
            <li key={reply.id} className="border-t border-border/70">
              <button
                type="button"
                {...{ [ROW_ID]: reply.id }}
                onClick={() => onShow(reply.id, reply.id)}
                className={cn(
                  PRESSABLE,
                  'grid min-h-9 grid-cols-[1.75rem_minmax(0,1fr)_auto_auto] items-center gap-x-2 @max-[18rem]:grid-cols-[minmax(0,1fr)_auto_auto]'
                )}>
                <span className="text-xs text-muted-foreground tabular-nums @max-[18rem]:sr-only">
                  {reply.position}
                </span>
                <span className="truncate">{reply.question}</span>
                <span className="tabular-nums">{describeListed(reply, isPaid)}</span>
                <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
});

const ChatDetails = ({
  usage,
  hasPrice,
  seen,
  onShow,
  onMore,
}: {
  usage: ChatUsage;
  hasPrice: boolean;
  seen: Seen;
  onShow: (id: string, row: string) => void;
  onMore: () => void;
}) => {
  const { stats, replies, replyCount } = usage;
  const { unpricedReplies, estimatedReplies, timedReplies, medianReplyMs, uncountedReplies } =
    stats;
  const tokens = stats.totalTokens ? getChatTokens(stats) : undefined;
  // One that ended early may have cost the most, for all that is known.
  const top = hasPrice && !uncountedReplies ? findMostExpensive(replies) : undefined;
  const cost = formatChatCost(stats);
  const isOnly = replyCount === 1;
  const priceNotes = [
    cost &&
      estimatedReplies > 0 &&
      (stats.isAllEstimated
        ? 'Estimated from public prices'
        : `${count(estimatedReplies, 'reply is', 'replies are')} estimated`),
    unpricedReplies > 0 &&
      `The full price of ${count(unpricedReplies, 'reply', 'replies')} isn't known`,
  ].filter(Boolean);

  return (
    <>
      {tokens ? (
        <Tokens tokens={tokens} />
      ) : (
        <NoTokens>
          {uncountedReplies === replyCount
            ? isOnly
              ? 'The reply ended early.'
              : 'Every reply ended early.'
            : 'The provider sent no token counts.'}
        </NoTokens>
      )}
      <dl>
        {hasPrice && replies.length > 0 && (
          <Row
            label="Price"
            note={priceNotes.length > 1 ? `${priceNotes.join('. ')}.` : priceNotes[0]}>
            {cost ?? 'Unknown'}
          </Row>
        )}
        {medianReplyMs !== undefined && (
          <Row
            label={isOnly ? 'Time' : 'Time per reply'}
            note={
              timedReplies > 1 &&
              `${formatDuration(stats.totalReplyMs)} in total, ${timedReplies} replies`
            }>
            {formatDuration(medianReplyMs)}
            {timedReplies > 1 && ' typical'}
          </Row>
        )}
      </dl>
      {top?.price && (
        <RowButton
          {...{ [ROW_ID]: TOP_ROW }}
          onClick={() => onShow(top.id, TOP_ROW)}
          className="flex-wrap">
          <span className="text-muted-foreground">Most expensive reply</span>
          <span className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <span className="min-w-0 truncate @max-[21rem]:sr-only">{top.question}</span>
            <span className="shrink-0 font-medium tabular-nums">{formatReplyPrice(top.price)}</span>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
          </span>
        </RowButton>
      )}
      <MoreRow label={getChatMore(usage, hasPrice, seen).label} onOpen={onMore} />
    </>
  );
};

/** A page of the card: the chat or one reply, or what is behind that. */
export interface UsagePage {
  replyId?: string;
  isMore?: boolean;
  /** The row pressed on it, once another page is open over it. */
  row?: string;
}

const getPageKey = ({ replyId, isMore }: UsagePage, index: number) =>
  `${index} ${replyId ?? 'chat'} ${isMore ? 'more' : ''}`;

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
        'max-h-[calc(var(--usage-room)-var(--usage-header,3.25rem))] w-full touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))]',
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
  const usage = useAtomValue(chatUsageAtom);
  const seen = useSentContext();
  // The example chats were not the person's own run, so they have no price.
  const hasPrice = !useAtomValue(threadAtom)?.metadata.isDemo;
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
    // Out of view only when the page was drawn again. scrollIntoView would move the box sideways.
    const [{ top, bottom }, box] = [row.getBoundingClientRect(), view.getBoundingClientRect()];
    if (bottom <= box.top || top >= box.bottom) view.scrollTop += top - box.top;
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

  const views = [...pages, ...leaving].map((page, index) => {
    const reply = usage.replies.find(({ id }) => id === page.replyId);
    // A reply that is gone, as while it is written again, leaves the chat.
    const isMore = Boolean(page.isMore && (reply || !page.replyId));
    const about = reply ? 'This reply' : 'This chat';
    const more =
      isMore && (reply ? getReplyMore(reply).label : getChatMore(usage, hasPrice, seen).label);
    return {
      key: getPageKey(page, index),
      reply,
      isMore,
      title: more || about,
      about: reply ? reply.question : more ? about : count(usage.replyCount, 'reply', 'replies'),
      backLabel: isMore ? 'every reply' : about.toLowerCase(),
    };
  });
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
  const openMore = () => open({ replyId: views[depth].reply?.id, isMore: true }, MORE_ROW);

  return (
    <div
      ref={rootRef}
      {...swipeHandlers}
      className="@container flex touch-pan-y min-h-0 flex-col text-[0.8125rem] leading-5 contrast-more:[&_.text-muted-foreground]:text-foreground">
      <div ref={headerRef} className="relative flex shrink-0 items-center gap-1 px-4 py-2.5">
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
                    className="text-sm leading-5 font-semibold tracking-normal outline-none">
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
        {views.map(({ key, reply, isMore }, index) => (
          <PageView key={key} position={position} index={index} isOpen={index === depth}>
            {reply ? (
              isMore ? (
                <ReplyMore reply={reply} />
              ) : (
                <ReplyDetails
                  reply={reply}
                  hasPrice={hasPrice}
                  onJump={reply.id === openedOnId ? undefined : () => onJump(reply.id)}
                  onMore={openMore}
                />
              )
            ) : isMore ? (
              <ChatMore usage={usage} hasPrice={hasPrice} seen={seen} onShow={openReply} />
            ) : (
              <ChatDetails
                usage={usage}
                hasPrice={hasPrice}
                seen={seen}
                onShow={openReply}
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
