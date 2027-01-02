import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertCircleIcon,
  BrainCircuitIcon,
  ChevronRightIcon,
  CircleStopIcon,
  CoinsIcon,
  Maximize2Icon,
  RotateCcwIcon,
  TriangleAlertIcon,
  ZapIcon,
  ImageOffIcon,
  type LucideIcon,
} from 'lucide-react';

import { PICTURES_LEFT_OUT_TEXT } from '@/utils/document-pictures/describe';
import { cn, isDrawableImage } from '@/utils';
import type { ChatFiles } from '@/utils/python/chat-files';
import {
  didPythonFailToStart,
  formatCost,
  formatDuration,
  formatSpeed,
  getAnswerOutcome,
  getRankingBlocker,
  hasOutput,
  incompleteNotes,
  thinkingMs,
  tokensPerSecond,
  wordCount,
} from '@/utils/compare-metrics';
import { describeCompareError } from '@/utils/compare-errors';
import { describeSettings, formatLimit } from '@/utils/compare-settings';
import type { CompareColumnState } from '@/hooks/useCompareRun';
import type { CompareOutputType, CompareRubricCriterion } from '@/utils/storage';
import OutcomeMark from '@/components/Compare/OutcomeMark';
import CompareVoteButton from '@/components/Compare/CompareVoteButton';
import RubricPopover from '@/components/Compare/RubricPopover';
import ImageAttachment from '@/components/Message/ImageAttachment';
import ReplyStatus from '@/components/Message/ReplyStatus';
import ReplySteps, { RunResults } from '@/components/Message/ReplySteps';
import { CodeRunContext } from '@/components/Message/code-run';
import Text from '@/components/Message/Text';
import CopyButton from '@/components/Message/CopyButton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';

/** What a pane and the full screen view are both told about one answer. */
export interface CompareAnswerProps {
  column: CompareColumnState;
  canVote: boolean;
  isWinner: boolean;
  /** performance.now() when the run started; 0 for saved runs, which never tick. */
  startedAt: number;
  isBestTtft: boolean;
  isBestTotal: boolean;
  isBestSpeed: boolean;
  isCheapest: boolean;
  /** Provider-reported or estimated cost, passed as primitives to keep memo effective. */
  costUsd?: number;
  isCostEstimate: boolean;
  /** Set in blind runs ("A"-"D"): the column shows this letter and hides its identity. */
  blindLetter?: string;
  /** True until a blind run's vote reveals the model. */
  isIdentityHidden: boolean;
  /** The run has ended with nothing to vote on, so only turning Blind off reveals the models. */
  isUnvotable: boolean;
  /** The read-only example run: no rating or voting, and Free columns show no cost. */
  isExample: boolean;
  /** Rubric scores can be given once the run has settled. */
  canRate: boolean;
  /** Passes the column id too, so a model shown in several columns can win in just one. */
  onVote: (model: CompareColumnState['model'], columnId: string) => void;
  /** Set when a column that failed, or got no Python, can be sent again (live runs). */
  onRetry?: (columnId: string) => void;
  /** The limit this cut-off answer can be retried with: null for none at all. */
  higherLimit?: number | null;
  /** The limit that cut it off, when known. */
  cutOffLimit?: number;
  /** In place of that retry, why there is none or where else to raise the limit. */
  limitNote?: string;
  /** Retrying may cost the person again, which free and local models never do. */
  isRetryBilled?: boolean;
  onRaiseLimit?: (columnId: string, maxTokens: number | null) => void;
  onStop: (columnId: string) => void;
  onRate: (columnId: string, criterion: CompareRubricCriterion, score?: number) => void;
  /** The data files Run can open for this column's code. */
  getFiles: (columnId: string) => ChatFiles;
  /** A run opened from history had files, and only their names were kept. */
  areFilesGone: boolean;
  outputType: CompareOutputType;
  /** The saved run is older than the newest media runs, so its media was not kept. */
  isMediaPruned: boolean;
  /** Other answers in this run used Python, and this one could not. */
  isWithoutPython: boolean;
  /** The prompt this answer responds to; set only for follow-up turns, where it adds context. */
  currentPrompt?: string;
}

/** Every accessible name uses this, so screen readers do not leak a blind model. */
export const getDisplayLabel = ({
  column,
  blindLetter,
  isIdentityHidden,
}: Pick<CompareAnswerProps, 'column' | 'blindLetter' | 'isIdentityHidden'>) =>
  isIdentityHidden ? `Model ${blindLetter}` : column.modelLabel;

/** Its settings and sample are part of the experiment's design, so they show in blind runs too. */
export const describeVariant = ({ settings, sample }: CompareColumnState) =>
  [describeSettings(settings), sample !== undefined && `sample ${sample}`]
    .filter(Boolean)
    .join(' - ');

/** For a button that leaves once it is pressed, or focus would fall to the page. */
export const focusAnswer = (button: HTMLElement) => {
  const answer = button.closest<HTMLElement>('[data-answer]');
  (answer?.querySelector<HTMLElement>('[data-answer-scroller]') ?? answer)?.focus({
    preventScroll: true,
  });
};

const formatTokens = (value?: number) =>
  value === undefined ? '-' : new Intl.NumberFormat().format(value);

/**
 * Plain status text, deliberately without a border or fill so it never reads as a control.
 * The settled icon is keyed by outcome, so it settles in once when a column finishes.
 */
export const AnswerStatus = ({
  column,
  isIdentityHidden,
  isMedia,
  labelClassName,
}: {
  column: CompareColumnState;
  isIdentityHidden: boolean;
  /** Image and video columns generate rather than stream. */
  isMedia: boolean;
  labelClassName?: string;
}) => {
  const outcome = getAnswerOutcome(column);
  if (outcome) {
    return (
      <OutcomeMark
        key={outcome}
        outcome={outcome}
        className="gap-1.5 text-xs font-medium"
        iconClassName={cn(
          'duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:zoom-in-90',
          outcome === 'complete' && 'text-primary'
        )}
        labelClassName={labelClassName}
      />
    );
  }
  const isStreaming = column.status === 'streaming';
  // Whether and how long it thinks can give a blind model away.
  const isThinking = column.isThinking && !isIdentityHidden;
  const pausedLabel =
    column.pausedAt === undefined
      ? undefined
      : column.pythonProgress?.phase === 'waiting'
        ? 'Waiting'
        : 'Preparing';
  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-1.5 text-xs font-medium transition-colors duration-200',
        isStreaming ? 'text-foreground' : 'text-muted-foreground'
      )}>
      <span aria-hidden="true" className="relative flex size-3.5 items-center justify-center">
        {isStreaming && (
          <span className="absolute size-2 rounded-full bg-primary/40 motion-safe:animate-ping" />
        )}
        <span
          className={cn(
            'relative size-1.5 rounded-full transition-colors duration-200',
            isStreaming ? 'bg-primary' : 'bg-muted-foreground/60'
          )}
        />
      </span>
      <span>
        {pausedLabel ??
          (!isStreaming
            ? 'Waiting'
            : isThinking
              ? 'Thinking'
              : isMedia
                ? 'Generating'
                : 'Streaming')}
      </span>
    </span>
  );
};

/** Beside the status, for as long as the answer is on its way. */
export const AnswerStopButton = ({
  column,
  label,
  onStop,
}: Pick<CompareAnswerProps, 'column' | 'onStop'> & { label: string }) =>
  (column.status === 'waiting' || column.status === 'streaming') && (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 shrink-0 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      title="Stop this model"
      aria-label={`Stop ${label}`}
      onClick={(event) => {
        focusAnswer(event.currentTarget);
        onStop(column.id);
      }}>
      <CircleStopIcon />
    </Button>
  );

const noteClass =
  'min-w-0 shrink items-start gap-1.5 text-xs duration-200 ease-[var(--ease-out)] animate-in fade-in-0';
const NEXT_PROMPT_NOTE = 'The new limit also applies to your next prompt.';

interface Metric {
  label: string;
  value: ReactNode;
  /** Explains how the value is measured. */
  title?: string;
  /** Muted while the value is still counting. */
  isLive?: boolean;
  /** Set when this column wins the metric; doubles as the accessible explanation. */
  best?: string;
  bestIcon?: LucideIcon;
}

/** Ticks every 100ms while mounted; only rendered for active columns. */
const LiveDuration = ({ since }: { since: number }) => {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, []);
  return <>{formatDuration(Math.max(0, Math.round(now - since)))}</>;
};

type AnswerMetricsProps = Pick<
  CompareAnswerProps,
  | 'column'
  | 'startedAt'
  | 'isBestTtft'
  | 'isBestTotal'
  | 'isBestSpeed'
  | 'isCheapest'
  | 'costUsd'
  | 'isCostEstimate'
  | 'isIdentityHidden'
  | 'isUnvotable'
  | 'isExample'
  | 'outputType'
> & { className?: string };

export const AnswerMetrics = ({
  column,
  startedAt,
  isBestTtft,
  isBestTotal,
  isBestSpeed,
  isCheapest,
  costUsd,
  isCostEstimate,
  isIdentityHidden,
  isUnvotable,
  isExample,
  outputType,
  className,
}: AnswerMetricsProps) => {
  const { status, usage } = column;
  const isMedia = outputType !== 'text';
  const outcome = getAnswerOutcome(column);
  const isIncomplete = outcome !== undefined && outcome !== 'complete';
  const isActive = status === 'waiting' || status === 'streaming';
  // The clock stands still while Python gets ready, which is no fault of the model's.
  const isPaused = column.pausedAt !== undefined;
  const isLive = isActive && startedAt > 0;
  const liveDuration =
    column.pausedAt === undefined ? (
      <LiveDuration since={startedAt} />
    ) : (
      formatDuration(Math.max(0, Math.round(column.pausedAt - startedAt)))
    );
  const thinking = thinkingMs(column);
  const totalMetric: Metric = {
    label: 'Total',
    value: isLive ? liveDuration : formatDuration(column.totalMs),
    title:
      isPaused || column.ranPython
        ? 'Leaves out the time spent getting Python ready, but not running it'
        : undefined,
    isLive,
    best: isBestTotal ? 'Fastest total time in this run' : undefined,
  };
  const tokensMetric: Metric = {
    label: 'Tokens in / out',
    value:
      usage?.inputTokens !== undefined || usage?.outputTokens !== undefined
        ? `${formatTokens(usage?.inputTokens)} / ${formatTokens(usage?.outputTokens)}`
        : formatTokens(usage?.totalTokens),
    title: usage?.reasoningTokens
      ? `Includes ${formatTokens(usage.reasoningTokens)} reasoning tokens`
      : undefined,
  };
  // The example's free columns ran on PolyChat's keys, so the visitor would pay nothing.
  const isFreeExample = isExample && column.isFree === true;
  const costMetric: Metric = {
    label: 'Cost',
    value: isFreeExample
      ? 'Free for you'
      : formatCost(
          costUsd === undefined ? undefined : { usd: costUsd, isEstimate: isCostEstimate }
        ),
    title: isFreeExample
      ? 'Free models run on PolyChat, with daily limits'
      : costUsd === undefined
        ? 'No price is published for this model'
        : isCostEstimate
          ? 'Estimated from OpenRouter list prices'
          : 'Reported by the provider',
    best: isCheapest && !isFreeExample ? 'Cheapest in this run' : undefined,
    bestIcon: CoinsIcon,
  };
  // Image and video columns have no first token, streaming speed or reasoning to measure.
  const metrics: Metric[] = isMedia
    ? [totalMetric, ...(outputType === 'image' ? [tokensMetric] : []), costMetric]
    : [
        {
          label: 'First token',
          value:
            column.ttftMs === undefined && isLive ? liveDuration : formatDuration(column.ttftMs),
          isLive: column.ttftMs === undefined && isLive,
          best: isBestTtft ? 'Fastest first token in this run' : undefined,
        },
        totalMetric,
        {
          label: 'Speed',
          value: formatSpeed(tokensPerSecond(column)),
          title: column.ranPython
            ? 'Not measured for answers that ran Python'
            : 'Answer tokens per second while text streamed (reasoning excluded)',
          best: isBestSpeed ? 'Fastest generation in this run' : undefined,
        },
        tokensMetric,
        // Some models reason without streaming it, which leaves a long first token unexplained.
        thinking === undefined && usage?.reasoningTokens && !isActive
          ? {
              label: 'Thinking',
              value: 'Hidden',
              title: 'The model thought before answering without showing it',
            }
          : {
              label: 'Thinking',
              value: formatDuration(thinking),
              title: 'Time spent streaming reasoning before the answer started',
            },
        costMetric,
      ];

  // The numbers can give the model away.
  return isIdentityHidden ? (
    <p className="text-xs text-muted-foreground">
      {isUnvotable ? 'Turn Blind off to reveal the numbers' : 'Numbers show after you vote'}
    </p>
  ) : (
    /* Three across cut the numbers off in a narrow column. */
    <dl
      className={cn(
        'grid min-w-0 grid-cols-2 gap-x-2 gap-y-1.5 @[17.5rem]:grid-cols-3 lg:gap-x-3 lg:gap-y-2',
        className
      )}>
      {metrics.map(({ label, value, title, isLive, best, bestIcon: BestIcon = ZapIcon }) => (
        <div key={label} className="flex min-w-0 flex-col" title={best ?? title}>
          <dt className="truncate text-[0.6875rem] leading-4 tracking-wide text-muted-foreground">
            {label}
          </dt>
          <dd
            className={cn(
              'flex min-w-0 items-center gap-1 font-mono text-xs leading-5 tabular-nums transition-colors duration-200',
              best
                ? 'font-semibold text-primary'
                : isLive || isIncomplete
                  ? 'text-muted-foreground'
                  : 'text-foreground'
            )}>
            <span className="truncate">{value}</span>
            {best && (
              <BestIcon
                aria-hidden="true"
                className="size-3 shrink-0 fill-current duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:zoom-in-90"
              />
            )}
            {best && <span className="sr-only"> ({best})</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
};

export const AnswerSkeleton = ({ isThinking = false }: { isThinking?: boolean }) => (
  <div className="flex flex-col gap-2.5 px-2 py-3" aria-hidden="true">
    {isThinking && (
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <BrainCircuitIcon className="size-3.5 text-primary" />
        Thinking
      </p>
    )}
    <Skeleton className="h-3.5 w-11/12" />
    <Skeleton className="h-3.5 w-4/5" />
    <Skeleton className="h-3.5 w-2/3" />
  </div>
);

interface AnswerBodyProps extends Pick<
  CompareAnswerProps,
  | 'column'
  | 'isIdentityHidden'
  | 'isUnvotable'
  | 'getFiles'
  | 'areFilesGone'
  | 'outputType'
  | 'isMediaPruned'
  | 'currentPrompt'
> {
  /** The column's picture or video. */
  media?: ReactNode;
  /** Nobody can see it now, so a growing answer waits instead of being parsed on every flush. */
  isHeld: boolean;
}

/** All of an answer that scrolls, except its numbers. */
export const AnswerBody = ({
  column,
  isIdentityHidden,
  isUnvotable,
  getFiles,
  areFilesGone,
  outputType,
  isMediaPruned,
  currentPrompt,
  media,
  isHeld,
}: AnswerBodyProps) => {
  const { id, status, content, error, image, video } = column;
  const { pythonRuns, pythonProgress, fileAttachments } = column;
  const isMedia = outputType !== 'text';
  const isActive = status === 'waiting' || status === 'streaming';
  const hasContent = content.trim().length > 0;
  const isPrunedOutput = isMediaPruned && Boolean(image || video);
  const seenContent = useRef(content);
  if (!isHeld) seenContent.current = content;
  const shownContent = isHeld ? seenContent.current : content;
  const turns = column.history;
  // Earlier turns stay collapsed so the latest answer, the one being judged, leads.
  const earlierTurns = useMemo(
    () =>
      turns?.length ? (
        <Collapsible className="mx-1 rounded-xl border border-border/70 bg-muted/40">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="group h-9 w-full justify-start gap-1.5 rounded-xl px-2.5 text-xs text-muted-foreground hover:text-foreground">
              <ChevronRightIcon className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-90 motion-reduce:transition-none" />
              {turns.length === 1 ? 'Earlier turn' : `${turns.length} earlier turns`}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex min-w-0 flex-col gap-2 px-1 pb-2">
            {/* Media turns keep only their prompts; the latest image is refined in place. */}
            {turns.map((turn, turnIndex) => (
              <div key={turnIndex} className="flex min-w-0 flex-col gap-1">
                <p className="mx-1 self-end rounded-2xl rounded-br-md bg-muted px-3 py-1.5 text-xs text-foreground [overflow-wrap:anywhere]">
                  {turn.prompt}
                </p>
                {turn.answer && (
                  <Text
                    isUser={false}
                    message={turn.answer}
                    messageClassNames="!border-0 !bg-transparent !shadow-none text-sm opacity-90"
                  />
                )}
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      ) : null,
    [turns]
  );
  // Up to eight columns stream at once; deferring lets React skip Markdown renders it cannot fit
  // in a frame, while the latest text still lands once the stream settles.
  const deferredContent = useDeferredValue(shownContent);
  // The column can finish before its deferred text first shows; that text still counts as streamed.
  const isAnswerStreaming = status === 'streaming' || deferredContent !== content;
  const codeRunSource = useMemo(
    () => ({ getFiles: () => getFiles(id), areFilesGone, isCompare: true }),
    [areFilesGone, getFiles, id]
  );
  const answer = useMemo(
    () =>
      deferredContent.trim() ? (
        <CodeRunContext value={codeRunSource}>
          <Text
            isUser={false}
            message={deferredContent}
            messageClassNames="stream-fade-plain !border-0 !bg-transparent !shadow-none"
            isStreaming={isAnswerStreaming}
          />
        </CodeRunContext>
      ) : null,
    [codeRunSource, deferredContent, isAnswerStreaming]
  );
  const python = useMemo(
    () =>
      pythonRuns?.length ? (
        <div className="flex min-w-0 flex-col gap-2 px-1">
          <ReplySteps runs={pythonRuns} isStreaming={status === 'streaming'} />
          {pythonRuns && <RunResults runs={pythonRuns} />}
        </div>
      ) : null,
    [pythonRuns, status]
  );

  return (
    <>
      {earlierTurns}
      {currentPrompt && (
        <div className="flex min-w-0 justify-end px-2">
          <p className="min-w-0 rounded-2xl rounded-br-md bg-muted px-3 py-1.5 text-sm text-foreground [overflow-wrap:anywhere]">
            {currentPrompt}
          </p>
        </div>
      )}
      {python}
      {answer}
      {pythonProgress && (
        <div className="px-2">
          <ReplyStatus progress={pythonProgress} runs={pythonRuns} isAnnounced={false} />
        </div>
      )}
      {Boolean(fileAttachments?.length) && (
        <div className="flex min-w-0 flex-col gap-3 lg:gap-4">
          {fileAttachments?.map((file) =>
            file.dataUrl ? (
              <ImageAttachment key={file.id} attachment={file} compact={!isDrawableImage(file)} />
            ) : (
              <p
                key={file.id}
                className="px-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                Made {file.name}. History doesn&apos;t keep files.
              </p>
            )
          )}
        </div>
      )}
      {media}
      {isPrunedOutput && (
        <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
          <ImageOffIcon className="size-4 shrink-0" aria-hidden="true" />
          Media not kept in history. Only the newest media runs keep it.
        </p>
      )}
      {/* Until a video job is accepted (its card then shows progress), media gets a frame
          shaped like the output. */}
      {isMedia && isActive && !media && (
        <Skeleton
          aria-hidden="true"
          className={cn(
            'mx-1 rounded-xl',
            outputType === 'video' ? 'aspect-video' : 'aspect-square'
          )}
        />
      )}
      {!isMedia && !hasContent && !python && !pythonProgress && isActive && (
        <AnswerSkeleton isThinking={column.isThinking && !isIdentityHidden} />
      )}
      {status === 'stopped' && !hasContent && !python && !media && !isPrunedOutput && (
        <p className="px-2 py-3 text-sm text-muted-foreground">Stopped before any output.</p>
      )}
      {/* A video job that failed after it was accepted is handled by its card, which can
          check it again instead of paying for a new generation. */}
      {error && (status === 'failed' || status === 'done') && !video && (
        <Alert
          role={undefined}
          variant={status === 'failed' ? 'destructive' : 'default'}
          className="min-w-0 [overflow-wrap:anywhere]">
          <AlertCircleIcon className="size-4" />
          <AlertTitle>{status === 'failed' ? 'Request failed' : 'No answer'}</AlertTitle>
          <AlertDescription>
            <p>{describeCompareError(error, isIdentityHidden, !isUnvotable)}</p>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
};

type AnswerNotesProps = Pick<
  CompareAnswerProps,
  | 'column'
  | 'blindLetter'
  | 'isIdentityHidden'
  | 'higherLimit'
  | 'cutOffLimit'
  | 'limitNote'
  | 'isRetryBilled'
  | 'onRaiseLimit'
  | 'isWithoutPython'
>;

/** Why an answer doesn't count, with the way to a complete one. */
export const AnswerNotes = ({
  column,
  blindLetter,
  isIdentityHidden,
  higherLimit,
  cutOffLimit,
  limitNote,
  isRetryBilled = false,
  onRaiseLimit,
  isWithoutPython,
}: AnswerNotesProps) => {
  const raiseNoteId = useId();
  const { id } = column;
  const outcome = getAnswerOutcome(column);
  const isIncomplete = outcome !== undefined && outcome !== 'complete';
  const displayLabel = getDisplayLabel({ column, blindLetter, isIdentityHidden });
  const raiseLabel = `Retry with ${higherLimit ? formatLimit(higherLimit) : 'no limit'}`;

  return (
    <>
      {isIncomplete && (
        <div className="@container">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 @sm:flex-nowrap">
            <div className="flex min-w-0 flex-col gap-0.5 text-xs">
              <OutcomeMark
                outcome={outcome}
                label={incompleteNotes[outcome]}
                className={cn(noteClass, outcome === 'cut-off' && 'hidden @sm:inline-flex')}
                iconClassName="mt-px"
                labelClassName="whitespace-normal"
              />
              {outcome === 'cut-off' && (
                <OutcomeMark
                  outcome={outcome}
                  label={`Cut off${cutOffLimit ? ` at ${formatLimit(cutOffLimit)}` : ''}. Not ranked.`}
                  className={cn(noteClass, '@sm:hidden')}
                  iconClassName="mt-px"
                  labelClassName="whitespace-normal"
                />
              )}
              {limitNote && <p className="pl-5 text-pretty text-muted-foreground">{limitNote}</p>}
            </div>
            {higherLimit !== undefined && onRaiseLimit && (
              <div className="flex shrink-0 items-center gap-x-2 gap-y-0.5 @sm:flex-col">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 rounded-full px-3.5 pointer-coarse:h-11"
                  title={NEXT_PROMPT_NOTE}
                  aria-label={`${raiseLabel}, ${displayLabel}`}
                  aria-describedby={raiseNoteId}
                  onClick={(event) => {
                    focusAnswer(event.currentTarget);
                    onRaiseLimit(id, higherLimit);
                  }}>
                  <RotateCcwIcon />
                  {raiseLabel}
                </Button>
                <span id={raiseNoteId} className="text-[0.6875rem] text-muted-foreground">
                  {isRetryBilled && 'Bills again'}
                  <span className="sr-only">
                    {isRetryBilled && '. '}
                    {NEXT_PROMPT_NOTE}
                  </span>
                </span>
              </div>
            )}
          </div>
        </div>
      )}
      {/* It would narrow down a blind model. */}
      {column.arePicturesLeftOut && !isIdentityHidden && (
        <p className="flex min-w-0 items-start gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs text-muted-foreground duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:slide-in-from-bottom-1">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{PICTURES_LEFT_OUT_TEXT}</span>
        </p>
      )}
      {isWithoutPython && !isIdentityHidden && (
        <p className="px-0.5 text-xs text-muted-foreground">
          Answered without Python, which other models here used.
        </p>
      )}
    </>
  );
};

interface AnswerActionsProps extends Pick<
  CompareAnswerProps,
  | 'column'
  | 'blindLetter'
  | 'isIdentityHidden'
  | 'isExample'
  | 'isWinner'
  | 'canVote'
  | 'canRate'
  | 'outputType'
  | 'isMediaPruned'
  | 'onRetry'
  | 'onRate'
  | 'onVote'
> {
  hasMedia?: boolean;
  /** Time and speed beside the word count, for where the metrics are out of sight. */
  hasFigures?: boolean;
  /** Opens the full screen view on this column. */
  onExpand?: (columnId: string) => void;
  /** Says why an answer can't be picked or rated, where a toast can't be read. */
  onBlocked?: (columnId: string, reason: string) => void;
}

export const AnswerActions = ({
  column,
  blindLetter,
  isIdentityHidden,
  isExample,
  isWinner,
  canVote,
  canRate,
  outputType,
  isMediaPruned,
  onRetry,
  onRate,
  onVote,
  hasMedia = false,
  hasFigures = false,
  onExpand,
  onBlocked,
}: AnswerActionsProps) => {
  const { id, status, content, video } = column;
  const isMedia = outputType !== 'text';
  const isActive = status === 'waiting' || status === 'streaming';
  const hasContent = content.trim().length > 0;
  const hasAnswer = hasOutput(column);
  const words = hasContent ? wordCount(content) : 0;
  const blocker = getRankingBlocker(column, isMediaPruned);
  const displayLabel = getDisplayLabel({ column, blindLetter, isIdentityHidden });
  const speed = tokensPerSecond(column);
  const figures =
    hasFigures && !isIdentityHidden && column.totalMs !== undefined
      ? [formatDuration(column.totalMs), speed !== undefined && formatSpeed(speed)].filter(Boolean)
      : [];
  const sayBlocked = onBlocked && ((reason: string) => onBlocked(id, reason));
  // A video's own card can check its job again instead of paying for a new one.
  const canRetry = Boolean(
    onRetry &&
    ((status === 'failed' && !video) || (status === 'done' && didPythonFailToStart(column)))
  );

  return (
    <div className="@container">
      <div className="flex min-w-0 items-center justify-end gap-1 @max-xs:gap-0.5">
        {canRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mr-auto h-9 shrink-0 rounded-full px-3.5 @max-[17.5rem]:[&>svg]:hidden"
            aria-label={`Retry ${displayLabel}`}
            onClick={(event) => {
              focusAnswer(event.currentTarget);
              onRetry?.(id);
            }}>
            <RotateCcwIcon />
            Retry
          </Button>
        )}
        {/* Settled-only details fade in when the column finishes instead of popping in. */}
        {words > 0 && !isActive && !canRetry && (
          <p className="mr-auto truncate text-xs text-muted-foreground tabular-nums duration-200 @max-[17.5rem]:hidden ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:slide-in-from-bottom-1">
            {new Intl.NumberFormat().format(words)} {words === 1 ? 'word' : 'words'}
            {/* On a phone they take a second line. */}
            {figures.length > 0 && (
              <span className="block truncate @md:inline">
                <span className="hidden @md:inline"> - </span>
                {figures.join(' - ')}
              </span>
            )}
          </p>
        )}
        {hasMedia && onExpand && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="mr-auto size-9 rounded-full text-muted-foreground hover:text-foreground"
            title="View full screen"
            aria-label={`View ${displayLabel} full screen`}
            onClick={() => onExpand(id)}>
            <Maximize2Icon />
          </Button>
        )}
        {hasContent && !isActive && (
          <CopyButton
            text={content}
            label={`${displayLabel} answer`}
            className="size-9 @max-[17.5rem]:size-8 duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:slide-in-from-bottom-1"
          />
        )}
        {!isMedia && onExpand && (
          <Button
            type="button"
            data-expand={id}
            variant="ghost"
            size="icon"
            className="size-9 rounded-full text-muted-foreground hover:text-foreground @max-[17.5rem]:size-8"
            title="View full screen"
            aria-label={`View ${displayLabel} full screen`}
            onClick={() => onExpand(id)}>
            <Maximize2Icon />
          </Button>
        )}
        {!isMedia && hasAnswer && !isActive && !isExample && !canRetry && (
          <RubricPopover
            label={displayLabel}
            rubric={column.rubric}
            disabled={!canRate}
            blocker={blocker}
            onBlocked={sayBlocked}
            onRate={(criterion, score) => onRate(id, criterion, score)}
          />
        )}
        {!isExample && (
          <CompareVoteButton
            label={displayLabel}
            isWinner={isWinner}
            disabled={!canVote || !hasAnswer || isActive}
            blocker={blocker}
            onBlocked={sayBlocked}
            onVote={() => onVote(column.model, id)}
          />
        )}
      </div>
    </div>
  );
};
