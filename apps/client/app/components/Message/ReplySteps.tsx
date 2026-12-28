import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { BrainCircuitIcon, ChevronDownIcon, SquareTerminalIcon } from 'lucide-react';
import type { PythonRun } from 'utils';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { stopFollowing } from '@/hooks/useFollowLatest';
import { cn } from '@/utils';
import { getReplySteps, getRunsProblem, type ReplyStep } from '@/utils/reply-steps';
import CodeBlock from './CodeBlock';
import { ChartFigure, Output, RunNote } from './PythonOutput';
import { useIsStaticExport } from './static-export';
import ThinkingText from './ThinkingText';

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

const runProblems: Partial<Record<PythonRun['status'], string>> = {
  failed: 'Hit an error',
  stopped: 'Stopped',
  unavailable: "Didn't run",
};

interface FoldProps {
  className?: string;
  triggerClassName: string;
  contentClassName?: string;
  heading: ReactNode;
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const FOLD_TRIGGER =
  'group/fold flex w-full items-center gap-2 text-left text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent/45 active:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 pointer-coarse:min-h-11';
const FOLD_ICON = 'size-3.5 shrink-0';

/** Opens in the app, and without script in an exported file. */
export const Fold = ({
  className,
  triggerClassName,
  contentClassName,
  heading,
  children,
  open,
  defaultOpen,
  onOpenChange,
}: FoldProps) => {
  const isStaticExport = useIsStaticExport();
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (isStaticExport) {
    return (
      <details className={cn('export-fold', className)} open={defaultOpen}>
        <summary
          className={cn(
            FOLD_TRIGGER,
            triggerClassName,
            'cursor-pointer list-none [&::-webkit-details-marker]:hidden [[open]>&>svg:last-child]:rotate-180'
          )}>
          {heading}
          <ChevronDownIcon className={FOLD_ICON} aria-hidden="true" />
        </summary>
        <div>
          <div className={contentClassName}>{children}</div>
        </div>
      </details>
    );
  }
  return (
    <Collapsible
      className={className}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(opens) => {
        // Following the reply's end would carry away what was just opened to be read.
        const viewport = opens && triggerRef.current?.closest(VIEWPORT);
        if (viewport) stopFollowing(viewport);
        onOpenChange?.(opens);
      }}>
      <CollapsibleTrigger
        ref={triggerRef}
        className={cn(
          FOLD_TRIGGER,
          triggerClassName,
          '[&[data-state=open]>svg:last-child]:rotate-180'
        )}>
        {heading}
        <ChevronDownIcon
          className={cn(
            FOLD_ICON,
            'transition-transform duration-150 motion-reduce:transition-none'
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className={cn('overflow-clip', contentClassName)}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
};

/** The first lines, so the code below stays in reach, then all of it. */
const CutThinking = ({ text }: { text: string }) => {
  const ref = useRef<HTMLParagraphElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [isWhole, setIsWhole] = useState(false);
  const [isCut, setIsCut] = useState(false);

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || isWhole) return;
    const measure = () => setIsCut(box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [isWhole, text]);

  const showAll = () => {
    const box = ref.current;
    const frame = frameRef.current;
    if (!box || !frame) return;
    // With the button, which goes at once: from the text alone, what is below would jump up first.
    const from = frame.offsetHeight;
    flushSync(() => setIsWhole(true));
    // The button is gone, and a keyboard reader goes on from the text.
    box.focus({ preventScroll: true });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const viewport = box.closest(VIEWPORT);
    const viewEnd = viewport?.getBoundingClientRect().bottom ?? window.innerHeight;
    // Only what is on screen glides, or a long text would be a blur.
    const to = Math.min(
      frame.offsetHeight,
      Math.max(from, viewEnd - frame.getBoundingClientRect().top)
    );
    frame.animate(
      { height: [`${from}px`, `${to}px`], overflow: ['clip', 'clip'] },
      {
        duration: 200,
        easing: getComputedStyle(box).getPropertyValue('--ease-out').trim() || 'ease-out',
      }
    );
  };

  return (
    <div ref={frameRef} className="flex min-w-0 flex-col gap-1">
      <p
        ref={ref}
        tabIndex={isWhole ? -1 : undefined}
        className={cn(
          'leading-5 whitespace-pre-wrap outline-none [overflow-wrap:anywhere]',
          !isWhole && 'line-clamp-6'
        )}>
        {text}
      </p>
      {isCut && !isWhole && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 h-7 self-start px-2 text-xs text-muted-foreground hover:text-foreground pointer-coarse:h-11"
          onClick={showAll}>
          Show all thinking
        </Button>
      )}
    </div>
  );
};

const WholeThinking = ({ text }: { text: string }) => (
  <p className="leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
);

/** More characters than a line of the widest box holds, so what this counts is there at any width. */
const LINE_LENGTH = 140;

/** `CutThinking` without script: only where the text is sure to be longer, as nothing measures it. */
const ExportedThinking = ({ text }: { text: string }) => {
  const lineCount = text
    .split('\n')
    .reduce((count, line) => count + Math.max(1, Math.ceil(line.length / LINE_LENGTH)), 0);
  if (lineCount < 8) return <WholeThinking text={text} />;
  return (
    <div className="export-cut">
      <WholeThinking text={text} />
      <label className="-ml-2 inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring/60 pointer-coarse:h-11">
        <input type="checkbox" className="sr-only" />
        Show all thinking
      </label>
    </div>
  );
};

const StepThinking = ({
  text,
  isLive,
  isBoxed,
}: {
  text: string;
  isLive: boolean;
  isBoxed: boolean;
}) => {
  const isStaticExport = useIsStaticExport();
  // Opened while it was written, it keeps its box: cutting it as it ends would move what is read.
  const [wasLive] = useState(isLive);
  if (isStaticExport) {
    return <ExportedThinking text={text} />;
  }
  return isBoxed || wasLive ? (
    <ThinkingText text={text} isLive={isLive} />
  ) : (
    <CutThinking text={text} />
  );
};

/** In the order it was written, so nothing moves as thinking becomes a run while it is read. */
const StepDetails = ({ step, isThinkingLive }: { step: ReplyStep; isThinkingLive: boolean }) => {
  const { run, number, thinking, line, label } = step;
  const [wasThinking] = useState(!run);
  return (
    <>
      {thinking && (
        <section aria-label="Thinking" className="min-w-0 leading-5">
          <StepThinking
            text={thinking}
            isLive={isThinkingLive}
            isBoxed={Boolean(step.isUnordered)}
          />
        </section>
      )}
      {run && (
        <div className={cn('flex min-w-0 flex-col gap-3', wasThinking && 'step-entry')}>
          {line && line !== label && (
            <p dir="auto" className="text-foreground/85 [overflow-wrap:anywhere]">
              {line}
            </p>
          )}
          <CodeBlock code={run.code} language="python" index={number ?? 1} />
          {run.output?.trim() && <Output label="Output">{run.output.trimEnd()}</Output>}
          {run.error && run.status !== 'unavailable' && (
            <Output label="Error" failed>
              {run.error}
            </Output>
          )}
          {run.status === 'done' && !run.output?.trim() && <p>It printed nothing.</p>}
        </div>
      )}
    </>
  );
};

const Step = ({
  step,
  isOnly,
  isNew,
  isThinkingLive,
}: {
  step: ReplyStep;
  isOnly: boolean;
  isNew: boolean;
  isThinkingLive: boolean;
}) => {
  const { run, number, label, isCode } = step;
  const problem = run && runProblems[run.status];
  const madeFiles = run?.files?.length ? [...new Set(run.files)].join(', ') : undefined;
  return (
    <li className={cn(isNew && 'step-entry')}>
      <Fold
        defaultOpen={isOnly}
        triggerClassName="min-h-9 px-2.5 py-1.5"
        contentClassName="flex min-w-0 flex-col gap-3 px-3 pt-1 pb-3 text-xs text-muted-foreground sm:pl-9.5 [&_figure]:my-0"
        heading={
          <>
            <span className="flex w-4.5 shrink-0 justify-center tabular-nums">
              {number ?? <BrainCircuitIcon className="size-3.5" aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span
                dir="auto"
                className={cn(
                  // Whole once open, or a long name could be read nowhere.
                  'block truncate text-foreground/85 group-data-[state=open]/fold:whitespace-normal [[open]>summary_&]:whitespace-normal',
                  isCode ? 'font-mono text-[11px]' : 'font-medium'
                )}>
                {label}
              </span>
              {madeFiles && <span className="block truncate text-[11px]">Made {madeFiles}</span>}
            </span>
            {problem && (
              <span className={cn('shrink-0', run.status !== 'stopped' && 'text-destructive')}>
                {problem}
              </span>
            )}
          </>
        }>
        <StepDetails step={step} isThinkingLive={isThinkingLive} />
      </Fold>
    </li>
  );
};

const StepList = ({
  steps,
  runCount,
  isStreaming,
  isThinkingLive,
}: {
  steps: ReplyStep[];
  runCount: number;
  isStreaming: boolean;
  isThinkingLive: boolean;
}) => {
  // Mounted as the box opens, so only steps that come while it is open settle in.
  const [shownCount] = useState(steps.length);
  return (
    <ol className="divide-y divide-border/60">
      {steps.map((step, index) => (
        <Step
          // By place: thinking that is being written becomes the run it leads to, open or not.
          key={step.isUnordered ? 'thinking' : (step.number ?? index + 1)}
          step={step}
          isOnly={runCount === 1 && Boolean(step.run)}
          isNew={isStreaming && index >= shownCount}
          isThinkingLive={isThinkingLive && !step.run}
        />
      ))}
    </ol>
  );
};

interface ReplyStepsProps {
  runs?: PythonRun[];
  reasoning?: string;
  reasoningComplete?: boolean;
  /** What the model wrote before each run, from `getReplyAnswer`. */
  lines?: readonly (string | undefined)[];
  isStreaming?: boolean;
}

const NO_RUNS: PythonRun[] = [];

/** A reply's work in one closed box, however many times it thought and ran Python. */
const ReplySteps = ({
  runs = NO_RUNS,
  reasoning,
  reasoningComplete = false,
  lines,
  isStreaming = false,
}: ReplyStepsProps) => {
  const isStaticExport = useIsStaticExport();
  const [open, setOpen] = useState(false);
  const [initialCount] = useState(runs.length);
  /** Opened by itself, once, and closed again unless the reader has pressed it. */
  const autoOpenRef = useRef<'unused' | 'open' | 'done'>('unused');
  const isThinkingLive = isStreaming && Boolean(reasoning) && !reasoningComplete;
  const hasRuns = runs.length > 0;

  useEffect(() => {
    if (isThinkingLive && !hasRuns && autoOpenRef.current === 'unused') {
      autoOpenRef.current = 'open';
      setOpen(true);
    } else if (!isThinkingLive && isStreaming && autoOpenRef.current === 'open') {
      autoOpenRef.current = 'done';
      setOpen(false);
    }
  }, [hasRuns, isStreaming, isThinkingLive]);

  const steps = useMemo(
    () => (hasRuns ? getReplySteps({ reasoning, pythonRuns: runs }, lines) : []),
    [hasRuns, lines, reasoning, runs]
  );
  if (!hasRuns && !reasoning) return null;

  const problem = isStreaming ? undefined : getRunsProblem(runs);
  const Icon = hasRuns ? SquareTerminalIcon : BrainCircuitIcon;
  const heading = (
    <>
      <Icon
        key={hasRuns ? 'runs' : 'thinking'}
        className={cn('size-3.5 shrink-0 text-primary/75', isStreaming && hasRuns && 'step-entry')}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground/75">
        {!hasRuns ? (
          'Thinking'
        ) : runs.every(({ status }) => status === 'unavailable') ? (
          "Python didn't run"
        ) : (
          <>
            {reasoning && !problem && 'Thinking and '}
            <span
              key={runs.length}
              className={cn(
                'inline-block tabular-nums',
                isStreaming && runs.length > initialCount && 'step-entry'
              )}>
              {runs.length}
            </span>
            {runs.length === 1 ? ' Python run' : ' Python runs'}
            {problem && `, ${runs.length === 1 ? problem.replace('last one ', '') : problem}`}
          </>
        )}
      </span>
      {isThinkingLive && !hasRuns && (
        <span className="shrink-0 text-[10px] text-muted-foreground">Live</span>
      )}
    </>
  );

  return (
    <Fold
      className="w-full max-w-[48rem] min-w-0 overflow-clip rounded-lg border border-border/70 bg-muted/20"
      triggerClassName="min-h-8 bg-muted/20 px-2.5 py-1.5"
      contentClassName="border-t border-border/70"
      open={isStaticExport ? undefined : open}
      onOpenChange={(opens) => {
        autoOpenRef.current = 'done';
        setOpen(opens);
      }}
      heading={heading}>
      {hasRuns ? (
        <StepList
          steps={steps}
          runCount={runs.length}
          isStreaming={isStreaming}
          isThinkingLive={isThinkingLive}
        />
      ) : (
        <div className="px-3 py-2.5 text-xs leading-5 text-muted-foreground">
          {isStaticExport ? (
            <WholeThinking text={reasoning ?? ''} />
          ) : (
            <StepThinking text={reasoning ?? ''} isLive={isThinkingLive} isBoxed />
          )}
        </div>
      )}
    </Fold>
  );
};

/** What the runs gave the reader: never folded away with the work. */
export const RunResults = ({
  runs,
  isAnnounced = false,
}: {
  runs: PythonRun[];
  /** Only as it happens: a chat opened later has the warnings to read. */
  isAnnounced?: boolean;
}) => {
  const last = runs.at(-1);
  return (
    <>
      {runs.map((run) => {
        const loadError = run.status === 'unavailable' && run.error;
        if (!loadError && !run.note && !run.charts?.length) return null;
        return (
          <div
            key={run.id}
            className={cn('flex w-full min-w-0 flex-col gap-2', isAnnounced && 'step-entry')}>
            {loadError && <p className="text-xs text-destructive">{loadError}</p>}
            {run.note && <RunNote>{run.note}</RunNote>}
            {run.charts?.map((chart, at) => (
              <ChartFigure key={at} chart={chart} />
            ))}
          </div>
        );
      })}
      {isAnnounced && (
        <span role="status" className="sr-only">
          {last?.status === 'unavailable' ? last.error : last?.note}
        </span>
      )}
    </>
  );
};

export default ReplySteps;
