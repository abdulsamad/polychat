import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate } from 'motion/react';

import SegmentedControl from '@/components/SegmentedControl';
import { cn } from '@/utils';
import {
  describePrice,
  describeTokens,
  getMeasure,
  sortReplies,
  type ListedReply,
  type ReplyMeasure,
  type ReplyOrder,
} from '@/utils/reply-usage';
import { formatDuration } from '@/utils/thread-stats';
import { onFirstClick, PRESSABLE, ROW_ID, RowChevron } from './parts';

/** Fewer than this are compared at a glance. */
const MIN_COMPARED = 5;
/** More bars than this are too thin to tell apart. */
const MAX_BARS = 90;

const MEASURES = {
  price: { label: 'Price', most: 'Highest' },
  time: { label: 'Time', most: 'Longest' },
  tokens: { label: 'Tokens', most: 'Highest' },
} satisfies Record<ReplyMeasure, unknown>;

const describe = (reply: ListedReply, measure: ReplyMeasure) => {
  if (measure === 'price') return describePrice(reply.price);
  if (measure === 'time') return reply.ms === undefined ? undefined : formatDuration(reply.ms);
  if (reply.tokens) return describeTokens(reply.tokens);
  return reply.isUncounted ? 'Ended early' : 'Tokens not reported';
};

/** One bar per reply in the chat's order, whatever the list is sorted by. */
const Chart = ({
  replies,
  measure,
  hasUnlisted,
}: {
  replies: ListedReply[];
  measure: ReplyMeasure;
  hasUnlisted: boolean;
}) => {
  const shown = replies.slice(-MAX_BARS);
  const amounts = shown.map((reply) => getMeasure(reply, measure));
  const most = Math.max(0, ...amounts.map((amount) => amount ?? 0));
  // The last of equals, which the list has first.
  const top = amounts.lastIndexOf(most);
  if (top < 0) return null;
  const { label, most: name } = MEASURES[measure];
  // One that says nothing of it could be the one, but a reply that was stopped has no time on purpose.
  const isSure =
    !hasUnlisted &&
    shown.every((reply, at) =>
      amounts[at] === undefined
        ? measure === 'time' && reply.isUncounted
        : !(measure === 'price' && reply.price?.isPartial)
    );

  return (
    <div className="grid gap-2 px-4 pt-2 pb-3 first:pt-3.5">
      <p className="flex flex-wrap justify-between gap-x-4 text-muted-foreground tabular-nums">
        <span>
          {label} of{' '}
          {shown.length < replies.length ? `the last ${shown.length} replies` : 'each reply'}
        </span>
        <span>
          {name}
          {!isSure && ' known'} {describe(shown[top], measure)}
        </span>
      </p>
      <div
        aria-hidden="true"
        className={cn(
          'flex h-10 border-b border-border',
          shown.length > 40 ? 'gap-px' : 'gap-[3px]'
        )}>
        {shown.map(({ id }, at) => (
          <span
            key={id}
            style={{ transform: `scaleY(${most ? (amounts[at] ?? 0) / most : 0})` }}
            className={cn(
              'max-w-6 flex-1 origin-bottom rounded-t-[2px] transition-[transform,background-color] duration-250 ease-[var(--ease-in-out)] forced-color-adjust-none motion-reduce:transition-none',
              at === top ? 'bg-foreground' : 'bg-muted-foreground/70'
            )}
          />
        ))}
      </div>
    </div>
  );
};

/** Every reply of a chat, the newest first or by what it took. */
const ReplyList = ({
  replies,
  hasUnlisted,
  isPaid,
  showsModel,
  onShow,
}: {
  replies: ListedReply[];
  /** The chat has replies that nothing is known of. */
  hasUnlisted: boolean;
  /** Prices in a chat that has any, and tokens otherwise. */
  isPaid: boolean;
  showsModel: boolean;
  onShow: (id: string, row: string) => void;
}) => {
  const [order, setOrder] = useState<ReplyOrder>('newest');
  const labelId = useId();
  const startRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  /** Where the page was when it was sorted, as browsers move it along with the rows. */
  const scrolledRef = useRef(0);

  const measures = (['price', 'time', 'tokens'] as const).filter(
    (measure) =>
      (measure !== 'price' || isPaid) &&
      replies.filter((reply) => getMeasure(reply, measure)).length > 1
  );
  const isCompared = replies.length >= MIN_COMPARED && measures.length > 0;
  // One of the figures can go with a reply that is deleted or written again.
  const by = order !== 'newest' && isCompared && measures.includes(order) ? order : 'newest';
  const sorted = useMemo(() => sortReplies(replies, by), [replies, by]);
  const shown = by === 'newest' ? (isPaid ? 'price' : 'tokens') : by;
  const others = (['price', 'tokens', 'time'] as const).filter(
    (measure) => measure !== shown && (measure !== 'price' || isPaid)
  );

  const drawnRef = useRef(by);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (drawnRef.current === by || !list) return;
    drawnRef.current = by;
    // Its start, which is right under the buttons once they stick.
    const start = startRef.current;
    const view = start?.parentElement;
    if (view) view.scrollTop = Math.min(scrolledRef.current, start.offsetTop);
    // The rows would cross each other on the way to their places, and nobody could read them.
    const fade = animate(list, { opacity: [0.5, 1] }, { duration: 0.2, ease: 'easeOut' });
    return () => fade.complete();
  }, [by]);

  return (
    <>
      {isCompared && (
        <>
          <Chart
            replies={replies}
            hasUnlisted={hasUnlisted}
            measure={by === 'newest' ? (measures.includes(shown) ? shown : measures[0]) : by}
          />
          <div ref={startRef} />
          <div className="sticky top-0 z-10 border-b border-border/70 bg-popover px-4 pt-1 pb-2.5">
            <span id={labelId} className="sr-only">
              Sort replies by
            </span>
            <SegmentedControl
              className="@max-[18rem]:-mx-3 pointer-coarse:[&_button]:h-11 @max-[18rem]:[&_button]:px-0"
              labelledBy={labelId}
              value={by}
              onChange={(next) => {
                scrolledRef.current = startRef.current?.parentElement?.scrollTop ?? 0;
                setOrder(next);
              }}
              options={[
                { value: 'newest', label: 'Newest' },
                ...measures.map((value) => ({ value, label: MEASURES[value].label })),
              ]}
            />
          </div>
        </>
      )}
      <ol ref={listRef} className="[&>li:first-child]:border-t-0">
        {sorted.map((reply) => (
          <li
            key={reply.id}
            // Rows out of view are not laid out, or a long chat's list opens late on slow phones.
            className="border-t border-border/70 [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto]">
            <button
              type="button"
              {...{ [ROW_ID]: reply.id }}
              onClick={onFirstClick(() => onShow(reply.id, reply.id))}
              className={cn(
                PRESSABLE,
                'flex min-h-13 scroll-mt-13 items-center gap-2.5 py-1.5 pointer-coarse:scroll-mt-17'
              )}>
              <span className="min-w-5 shrink-0 text-xs text-muted-foreground tabular-nums @max-[18rem]:sr-only">
                {reply.position}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{reply.question}</span>
                <span className="block truncate text-xs text-muted-foreground tabular-nums">
                  {others.flatMap((measure) => describe(reply, measure) ?? []).join(' · ')}
                  {showsModel && reply.model && (
                    // On a line of its own where it would be cut to nothing.
                    <span className="@max-[26rem]:block @max-[26rem]:truncate">
                      <span className="@max-[26rem]:hidden"> · </span>
                      {reply.model}
                    </span>
                  )}
                </span>
              </span>
              <span
                className={cn(
                  'shrink-0 tabular-nums',
                  getMeasure(reply, shown) === undefined
                    ? 'text-xs text-muted-foreground'
                    : 'font-medium'
                )}>
                {describe(reply, shown) ?? 'No time'}
              </span>
              <RowChevron />
            </button>
          </li>
        ))}
      </ol>
    </>
  );
};

export default ReplyList;
