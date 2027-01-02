import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertCircleIcon,
  BrainCircuitIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleStopIcon,
  CoinsIcon,
  ImageOffIcon,
  KeyRoundIcon,
  Maximize2Icon,
  RotateCcwIcon,
  TriangleAlertIcon,
  TrophyIcon,
  XIcon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';

import { modelProviderLabels } from 'utils';
import { PICTURES_LEFT_OUT_TEXT } from '@/utils/document-pictures/describe';
import type { ByokProvider } from '@/utils/byok-vault';
import { cn, isDrawableImage } from '@/utils';
import type { PythonUnavailable } from '@/utils/model-capabilities';
import type { ChatFiles } from '@/utils/python/chat-files';
import {
  formatCost,
  formatSpeed,
  didPythonFailToStart,
  getAnswerOutcome,
  getRankingBlocker,
  hasOutput,
  incompleteNotes,
  thinkingMs,
  tokensPerSecond,
  wordCount,
  type AnswerOutcome,
} from '@/utils/compare-metrics';
import { describeCompareError } from '@/utils/compare-errors';
import { describeSettings, formatLimit } from '@/utils/compare-settings';
import type { CompareColumnState, CompareColumnStatus } from '@/hooks/useCompareRun';
import type { IVideoMessage } from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { ModelCombobox, ModelLogo, ModelRouteLogo } from '@/components/ModelCombobox';
import { PANE_MORPH_SPRING } from '@/components/Compare/pane-motion';
import type {
  CompareOutputType,
  CompareRubricCriterion,
  CompareSlotSettings,
} from '@/utils/storage';
import OutcomeMark from '@/components/Compare/OutcomeMark';
import CompareVoteButton from '@/components/Compare/CompareVoteButton';
import RubricPopover from '@/components/Compare/RubricPopover';
import SlotSettingsPopover from '@/components/Compare/SlotSettingsPopover';
import Image from '@/components/Message/Image';
import ImageAttachment from '@/components/Message/ImageAttachment';
import ReplyStatus from '@/components/Message/ReplyStatus';
import ReplySteps, { RunResults } from '@/components/Message/ReplySteps';
import { CodeRunContext } from '@/components/Message/code-run';
import Text from '@/components/Message/Text';
import Video from '@/components/Message/Video';
import CopyButton from '@/components/Message/CopyButton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';

export const formatDuration = (ms?: number) => {
  if (ms === undefined) return '-';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
};

const formatTokens = (value?: number) =>
  value === undefined ? '-' : new Intl.NumberFormat().format(value);

/**
 * Plain status text, deliberately without a border or fill so it never reads as a control.
 * The settled icon is keyed by outcome, so it settles in once when a column finishes.
 */
const StatusIndicator = ({
  status,
  outcome,
  isThinking,
  isMedia,
  pausedLabel,
}: {
  status: CompareColumnStatus;
  /** Set once the column has settled. */
  outcome?: AnswerOutcome;
  isThinking: boolean;
  /** Image and video columns generate rather than stream. */
  isMedia: boolean;
  /** Set while the column gets Python ready. */
  pausedLabel?: string;
}) => {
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
        // The name needs the room in a narrow pane, where the "Not ranked" line has the word.
        labelClassName="@max-sm:sr-only"
      />
    );
  }
  const isStreaming = status === 'streaming';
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

interface CompareColumnProps {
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
  isExample?: boolean;
  /** Rubric scores can be given once the run has settled. */
  canRate: boolean;
  /** Passes the column id too, so a model shown in several columns can win in just one. */
  onVote: (model: CompareColumnState['model'], columnId: string) => void;
  onStop: (columnId: string) => void;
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
  onRate: (columnId: string, criterion: CompareRubricCriterion, score?: number) => void;
  /** Saves a video card's own update (a resumed, expired or failed check) to the column. */
  onVideoChange: (columnId: string, video: IVideoMessage['video_url'], totalMs?: number) => void;
  /** The data files Run can open for this column's code. */
  getFiles: (columnId: string) => ChatFiles;
  /** A run opened from history had files, and only their names were kept. */
  areFilesGone: boolean;
  outputType: CompareOutputType;
  /** The saved run is older than the newest media runs, so its media was not kept. */
  isMediaPruned: boolean;
  /** Other answers in this run used Python, and this one could not. */
  isWithoutPython: boolean;
  /** Why the pane's next run can't use Python, for its settings. */
  pythonUnavailable?: PythonUnavailable;
  /** The prompt this answer responds to; set only for follow-up turns, where it adds context. */
  currentPrompt?: string;
  /** Opens the full screen viewer on this column. */
  onExpand: (columnId: string) => void;
  /** Shares the inline video's blob URL with the viewer, so it never downloads twice. */
  onVideoPlaybackChange: (columnId: string, url: string | undefined) => void;
  /** Pauses the inline video while the viewer is on top of it. */
  isViewerOpen: boolean;
  /** Position in the run, used to stagger the entrance by 40ms per column (capped). */
  index: number;
  /** The picker's list for swapping this pane's model; pass a stable (memoized) array. */
  modelOptions?: readonly ModelOption[];
  /** Turns the header name into the model picker, for swapping the model before the next run. */
  canPickModel?: boolean;
  onPickModel?: (columnId: string, model: string) => void;
  /** This pane's model, which decides the settings offered. */
  modelOption?: ModelOption;
  /** The pane's slot sample count, and the most it can take within the run's limits. */
  samples?: number;
  maxSamples?: number;
  /** This pane's model runs on the shared keys. */
  isShared?: boolean;
  /** Changes the pane's settings or samples for the next run (shown with the model picker). */
  onChangeSettings?: (
    columnId: string,
    next: { settings: CompareSlotSettings; samples: number }
  ) => void;
  onAddProviderKey?: (provider: ByokProvider) => void;
  /** Removes this pane's model from the comparison. */
  onRemove?: (columnId: string) => void;
  /** Shared with the pane's setup card so the model name travels between them. */
  nameLayoutId?: string;
  className?: string;
}

const CompareColumn = ({
  column,
  canVote,
  isWinner,
  startedAt,
  isBestTtft,
  isBestTotal,
  isBestSpeed,
  isCheapest,
  costUsd,
  isCostEstimate,
  blindLetter,
  isIdentityHidden,
  isUnvotable,
  isExample = false,
  canRate,
  onVote,
  onStop,
  onRetry,
  higherLimit,
  cutOffLimit,
  limitNote,
  isRetryBilled = false,
  onRaiseLimit,
  onRate,
  onVideoChange,
  getFiles,
  areFilesGone,
  outputType,
  isMediaPruned,
  isWithoutPython,
  pythonUnavailable,
  currentPrompt,
  onExpand,
  onVideoPlaybackChange,
  isViewerOpen,
  index,
  modelOptions,
  canPickModel = false,
  onPickModel,
  modelOption,
  samples = 1,
  maxSamples = 1,
  isShared = false,
  onChangeSettings,
  onAddProviderKey,
  onRemove,
  nameLayoutId,
  className,
}: CompareColumnProps) => {
  const shouldReduceMotion = useReducedMotion();
  const { id, model, modelLabel, provider, status, content, error, usage } = column;
  // Whether and how long it thinks can give a blind model away.
  const isThinking = column.isThinking && !isIdentityHidden;
  const outcome = getAnswerOutcome(column);
  const isIncomplete = outcome !== undefined && outcome !== 'complete';
  const blocker = getRankingBlocker(column, isMediaPruned);
  const { image, video, pythonRuns, pythonProgress, fileAttachments } = column;
  const headingId = `compare-column-${id}`;
  // Every accessible name uses the display label, so screen readers do not leak a blind model.
  const displayLabel = isIdentityHidden ? `Model ${blindLetter}` : modelLabel;
  const isMedia = outputType !== 'text';
  const hasContent = content.trim().length > 0;
  const hasAnswer = hasOutput(column);
  // Status, vote and metric changes must not re-parse (and remount) the Markdown tree.
  const variant = [
    describeSettings(column.settings),
    column.sample !== undefined && `sample ${column.sample}`,
  ]
    .filter(Boolean)
    .join(' - ');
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
  const deferredContent = useDeferredValue(content);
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
  // The image editor keeps its own transform state, so it is keyed by the image it shows. A
  // pruned run has no media left to load, only the note below.
  const handlePlaybackChange = useCallback(
    (url: string | undefined) => onVideoPlaybackChange(id, url),
    [id, onVideoPlaybackChange]
  );
  const media = isMediaPruned ? null : image?.url || image?.fileId ? (
    <Image
      key={image.fileId ?? image.url}
      // The revised prompt could identify a blind model.
      image={isIdentityHidden ? { ...image, alt: '' } : image}
      model={displayLabel}
      onOpen={() => onExpand(id)}
    />
  ) : video ? (
    <Video
      id={id}
      video={video}
      model={model}
      onChange={(next, totalMs) => onVideoChange(id, next, totalMs)}
      onPlaybackUrlChange={handlePlaybackChange}
      isPaused={isViewerOpen}
      isCostHidden={isIdentityHidden}
    />
  ) : null;
  const isPrunedOutput = isMediaPruned && Boolean(image || video);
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
  const canSwapModel = Boolean(
    canPickModel && modelOptions && onPickModel && !isIdentityHidden && !isActive
  );
  const thinking = thinkingMs(column);
  const words = hasContent ? wordCount(content) : 0;
  // A video's own card can check its job again instead of paying for a new one.
  const canRetry = Boolean(
    onRetry &&
    ((status === 'failed' && !video) || (status === 'done' && didPythonFailToStart(column)))
  );
  const raiseLabel = `Retry with ${higherLimit ? formatLimit(higherLimit) : 'no limit'}`;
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
  const metricList = isIdentityHidden ? (
    <p className="text-xs text-muted-foreground">
      {isUnvotable ? 'Turn Blind off to reveal the numbers' : 'Numbers show after you vote'}
    </p>
  ) : (
    /* Three across cut the numbers off in a narrow column. */
    <dl className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-1.5 @[17.5rem]:grid-cols-3 lg:gap-x-3 lg:gap-y-2">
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

  return (
    <Card
      role="group"
      aria-labelledby={headingId}
      aria-busy={isActive}
      tabIndex={-1}
      // Entrance runs once per run (columns remount with a new id). CSS keyframes run off the
      // main thread while four streams start; reduced motion keeps only the fade.
      style={{ animationDelay: `${Math.min(index, 3) * 40}ms` }}
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-card/80 shadow-sm transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] fill-mode-backwards animate-in fade-in-0 motion-safe:slide-in-from-bottom-2 motion-reduce:transition-none',
        'outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isWinner && 'border-primary/70 shadow-[0_0_0_1px_hsl(var(--primary)/0.45)]',
        className
      )}>
      <header className="@container flex min-w-0 items-center gap-2 border-b border-border/70 px-3 py-2 lg:gap-3 lg:px-4 lg:py-3">
        {blindLetter && (
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
            {blindLetter}
          </span>
        )}
        {/* Keyed by visibility, so the reveal after a blind vote resolves in like a focus pull,
            staggered with the columns. The model picker sits under the text as one tap target;
            it is never offered while a blind run hides names, since the picker marks the model. */}
        <div className="relative flex min-w-0 flex-1">
          {canSwapModel && modelOptions && onPickModel && (
            <ModelCombobox
              models={modelOptions}
              value={model}
              align="start"
              contentClassName="min-w-80"
              onAddProviderKey={onAddProviderKey}
              onValueChange={(next) => {
                if (next && next !== model) onPickModel(id, next);
              }}
              trigger={
                <button
                  type="button"
                  title={displayLabel}
                  aria-label={`${displayLabel}. Change model for the next run`}
                  className="absolute -inset-x-1.5 -inset-y-1 rounded-lg transition-colors duration-150 outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            />
          )}
          <div
            key={isIdentityHidden ? 'hidden' : 'revealed'}
            style={blindLetter ? { animationDelay: `${Math.min(index, 3) * 40}ms` } : undefined}
            className={cn(
              'relative min-w-0 flex-1',
              canSwapModel && 'pointer-events-none',
              // Only the reveal animates; a hidden column already enters with its card.
              blindLetter &&
                !isIdentityHidden &&
                'duration-250 ease-[var(--ease-out)] fill-mode-backwards animate-in fade-in-0 motion-safe:blur-in-xs'
            )}>
            <h2
              id={headingId}
              className="flex min-w-0 items-center gap-1 text-sm font-semibold tracking-tight text-foreground"
              title={displayLabel}>
              {/* A mark would name the model, so it waits for the reveal like the name. */}
              {!isIdentityHidden && (
                <ModelLogo model={{ provider, text: modelLabel }} className="mr-1" />
              )}
              {/* Shares its layout id with the pane's setup card, so the name travels into the
                  header when the run starts. Never set while names are hidden. */}
              <motion.span
                layoutId={nameLayoutId}
                // Measured when the pane changes, not on every stream flush.
                layoutDependency={nameLayoutId}
                transition={{ layout: shouldReduceMotion ? { duration: 0 } : PANE_MORPH_SPRING }}
                className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
                {displayLabel}
              </motion.span>
              {/* The name is the picker's trigger; the chevron says so. */}
              {canSwapModel && (
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
            </h2>
            <p
              className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
              title={
                !isIdentityHidden && column.servedModelId
                  ? `Served by ${column.servedModelId}`
                  : undefined
              }>
              {isIdentityHidden ? (
                <span className="truncate">
                  {isUnvotable ? 'Turn Blind off to reveal' : 'Revealed after you vote'}
                </span>
              ) : (
                <>
                  <ModelRouteLogo model={{ provider, text: modelLabel }} className="size-3" />
                  <span className="truncate">
                    {modelProviderLabels[provider]}
                    {column.servedModelId && <> - served by {column.servedModelId}</>}
                  </span>
                  {/* Like the setup card's badge, but the visitor has no key, so it says what one adds. */}
                  {column.isFree !== undefined && (
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[0.6875rem] font-medium',
                        column.isFree
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-accent text-accent-foreground'
                      )}>
                      {!column.isFree && <KeyRoundIcon className="size-3" aria-hidden="true" />}
                      {column.isFree ? 'Free' : 'Needs a key'}
                    </span>
                  )}
                </>
              )}
            </p>
            {/* Settings and samples are part of the experiment design, so they show even in blind runs. */}
            {variant && <p className="truncate text-[0.6875rem] text-primary">{variant}</p>}
          </div>
        </div>
        {isWinner && (
          <TrophyIcon
            className="size-4 shrink-0 fill-primary/20 text-primary duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:zoom-in-90"
            aria-label="Voted best"
            role="img"
          />
        )}
        <StatusIndicator
          status={status}
          outcome={outcome}
          isThinking={isThinking}
          isMedia={isMedia}
          pausedLabel={
            isPaused ? (pythonProgress?.phase === 'waiting' ? 'Waiting' : 'Preparing') : undefined
          }
        />
        {isActive && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            title="Stop this model"
            aria-label={`Stop ${displayLabel}`}
            onClick={(event) => {
              // This button leaves once the column stops; without this, focus falls to the page.
              event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
              onStop(id);
            }}>
            <CircleStopIcon />
          </Button>
        )}
        {/* Settings for the next run stay reachable after a run, beside the model picker. */}
        {canSwapModel && onChangeSettings && (
          <SlotSettingsPopover
            label={displayLabel}
            model={modelOption}
            settings={column.settings}
            samples={samples}
            maxSamples={maxSamples}
            isShared={isShared}
            pythonUnavailable={pythonUnavailable}
            onChange={(next) => onChangeSettings(id, next)}
          />
        )}
        {onRemove && !isActive && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-1.5 size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            title="Remove from the comparison"
            aria-label={`Remove ${displayLabel} from the comparison`}
            onClick={() => onRemove(id)}>
            <XIcon />
          </Button>
        )}
      </header>

      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]]:[overflow-anchor:none] [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:w-full [&_[data-radix-scroll-area-viewport]>div]:min-w-0">
        <div className="flex min-w-0 flex-col gap-3 p-1.5 sm:p-2 lg:gap-4 lg:p-3">
          {earlierTurns}
          {currentPrompt && (
            <p className="mx-2 self-end rounded-2xl rounded-br-md bg-muted px-3 py-1.5 text-sm text-foreground [overflow-wrap:anywhere]">
              {currentPrompt}
            </p>
          )}
          {python}
          {answer}
          {pythonProgress && (
            <div className="px-2">
              <ReplyStatus progress={pythonProgress} runs={pythonRuns} isAnnounced={false} />
            </div>
          )}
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
          {/* On phones the metrics follow the answer, which would have little room above them. */}
          <div className="@container border-t border-border/70 px-2 pt-2.5 sm:hidden">
            {metricList}
          </div>
        </div>
      </ScrollArea>

      <footer className="flex min-w-0 flex-col gap-2 border-t border-border/70 px-3 py-2.5 lg:gap-3 lg:px-4 lg:py-3">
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
                    aria-describedby={`${headingId}-raise`}
                    onClick={(event) => {
                      // As with Stop: this button leaves, and focus would fall to the page.
                      event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
                      onRaiseLimit(id, higherLimit);
                    }}>
                    <RotateCcwIcon />
                    {raiseLabel}
                  </Button>
                  <span
                    id={`${headingId}-raise`}
                    className="text-[0.6875rem] text-muted-foreground">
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
        <div className="@container hidden sm:block">{metricList}</div>
        <div className="flex min-w-0 items-center justify-end gap-1">
          {canRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mr-auto h-9 shrink-0 rounded-full px-3.5"
              aria-label={`Retry ${displayLabel}`}
              onClick={(event) => {
                // As with Stop: this button leaves, and focus would fall to the page.
                event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
                onRetry?.(id);
              }}>
              <RotateCcwIcon />
              Retry
            </Button>
          )}
          {/* Settled-only details fade in when the column finishes instead of popping in. */}
          {words > 0 && !isActive && !canRetry && (
            <p className="mr-auto truncate text-xs text-muted-foreground tabular-nums duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:slide-in-from-bottom-1">
              {new Intl.NumberFormat().format(words)} {words === 1 ? 'word' : 'words'}
            </p>
          )}
          {media && (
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
              className="size-9 duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:slide-in-from-bottom-1"
            />
          )}
          {!isMedia && hasAnswer && !isActive && !isExample && !canRetry && (
            <RubricPopover
              label={displayLabel}
              rubric={column.rubric}
              disabled={!canRate}
              blocker={blocker}
              onRate={(criterion, score) => onRate(id, criterion, score)}
            />
          )}
          {!isExample && (
            <CompareVoteButton
              label={displayLabel}
              isWinner={isWinner}
              disabled={!canVote || !hasAnswer || isActive}
              blocker={blocker}
              onVote={() => onVote(column.model, id)}
            />
          )}
        </div>
      </footer>
    </Card>
  );
};

export default memo(CompareColumn);
