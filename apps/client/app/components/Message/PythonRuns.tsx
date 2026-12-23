import { lazy, Suspense, useState, type ReactNode } from 'react';
import { ChevronDownIcon, SquareTerminalIcon } from 'lucide-react';
import { ErrorBoundary } from 'react-error-boundary';
import type { PythonChart as PythonChartData, PythonProgress, PythonRun } from 'utils';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/utils';
import { createLabelFormat, formatValue } from '@/utils/python/chart-format';
import CodeBlock from './CodeBlock';
import { useIsStaticExport } from './static-export';

const PythonChart = lazy(() => import('./PythonChart'));

const toMegabytes = (bytes: number) => Math.round(bytes / 1e6);

const isFirefox = () => typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

const describeProgress = (progress: PythonProgress) => {
  switch (progress.phase) {
    case 'writing':
      return 'Writing Python';
    case 'downloading':
      return 'Downloading Python';
    case 'starting':
      return isFirefox()
        ? 'Starting Python. This can take up to a minute in Firefox.'
        : 'Starting Python';
    case 'running':
      return 'Running Python';
  }
};

/** What Python is doing now. The download, only needed once, shows how far it is. */
const PythonStatus = ({ progress }: { progress: PythonProgress }) => (
  <div className="flex w-full max-w-[24rem] min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
    <p className="flex min-w-0 items-center gap-2">
      <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
      {/* Only the step is announced: the count would be read out many times a second. */}
      <span role="status">{describeProgress(progress)}</span>
      {progress.phase === 'downloading' && (
        <span className="ml-auto shrink-0 tabular-nums">
          {toMegabytes(progress.loaded)} of {toMegabytes(progress.total)} MB
        </span>
      )}
    </p>
    {progress.phase === 'downloading' && (
      <progress
        aria-label="Python download"
        value={progress.loaded}
        max={progress.total}
        className="h-1 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
    )}
    {progress.phase === 'downloading' && (
      <p>Needed once to work with your data. It stays in this browser.</p>
    )}
  </div>
);

const ChartTable = ({ x, series, rows }: PythonChartData) => {
  const labels = createLabelFormat(rows.map(([label]) => label));
  return (
    <Table className="text-xs">
      <TableHeader>
        <TableRow>
          <TableHead className="h-8 px-2">{x}</TableHead>
          {series.map((name, at) => (
            <TableHead key={at} className="h-8 px-2 text-right">
              {name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(([label, ...values], at) => (
          <TableRow key={at}>
            <TableCell className="px-2 py-1">{label === null ? '-' : labels.full(label)}</TableCell>
            {values.map((value, column) => (
              <TableCell key={column} className="px-2 py-1 text-right tabular-nums">
                {formatValue(value)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const chartNames: Record<PythonChartData['kind'], string> = {
  area: 'Area chart',
  bar: 'Bar chart',
  line: 'Line chart',
  scatter: 'Scatter chart',
};

const ChartFigure = ({ chart }: { chart: PythonChartData }) => {
  const isStaticExport = useIsStaticExport();
  const [showsData, setShowsData] = useState(false);
  const title = chart.title || chartNames[chart.kind];
  const table = (
    <div
      // Focusable, so the keyboard can scroll a long table.
      tabIndex={isStaticExport ? undefined : 0}
      role="region"
      aria-label={`Data for ${title}`}
      className={cn(
        'rounded-lg border border-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !isStaticExport && 'max-h-72 overflow-auto overscroll-contain'
      )}>
      <ChartTable {...chart} />
    </div>
  );

  return (
    <figure className="flex w-full min-w-0 max-w-[48rem] flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
      <figcaption className="flex min-h-7 items-center justify-between gap-2">
        <span className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
          {title}
        </span>
        {!isStaticExport && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={showsData}
            className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground pointer-coarse:h-11"
            onClick={() => setShowsData((shown) => !shown)}>
            {showsData ? 'Hide data' : 'Show data'}
            <span className="sr-only"> for {title}</span>
          </Button>
        )}
      </figcaption>
      {/* An exported file runs no script, so it holds the numbers instead of the drawing. */}
      {!isStaticExport && (
        <ErrorBoundary fallback={<>{!showsData && table}</>}>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <PythonChart {...chart} />
          </Suspense>
        </ErrorBoundary>
      )}
      {(isStaticExport || showsData) && table}
    </figure>
  );
};

const statusLabels: Record<PythonRun['status'], string> = {
  // The line below says what it is doing.
  running: 'Python code',
  done: 'Ran Python',
  failed: 'Python hit an error',
  stopped: 'Python was stopped',
  unavailable: "Python didn't start",
};

const Output = ({
  label,
  children,
  failed,
}: {
  label: string;
  children: string;
  failed?: boolean;
}) => (
  <section aria-label={label} className="min-w-0">
    <p className="mb-1 font-medium text-foreground/75">{label}</p>
    <pre
      tabIndex={0}
      className={cn(
        'max-h-72 overflow-auto overscroll-contain rounded-lg border border-border/70 bg-background/70 p-2.5 font-mono text-xs leading-5 whitespace-pre select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        failed ? 'text-destructive' : 'text-foreground/85'
      )}>
      {children}
    </pre>
  </section>
);

const triggerClassName =
  'group flex min-h-8 w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11';

/** One run's code and what it printed, folded away: the answer and its charts come first. */
const RunDetails = ({
  run,
  index,
  isRetried,
}: {
  run: PythonRun;
  index: number;
  /** Whether more code came after it, which is how the model mends an error. */
  isRetried: boolean;
}) => {
  const isStaticExport = useIsStaticExport();
  const { code, status, output, error } = run;
  const heading = (
    <>
      <SquareTerminalIcon className="size-3.5 shrink-0 text-primary/75" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground/75">
        {status === 'failed' && isRetried
          ? "Python didn't work, so it tried again"
          : statusLabels[status]}
      </span>
    </>
  );
  const body: ReactNode = (
    <div className="flex min-w-0 flex-col gap-3 px-3 py-2.5 text-xs text-muted-foreground [&_figure]:my-0">
      <CodeBlock code={code} language="python" index={index} />
      {output?.trim() && <Output label="Output">{output.trimEnd()}</Output>}
      {error && status !== 'unavailable' && (
        <Output label="Error" failed>
          {error}
        </Output>
      )}
      {status === 'done' && !output?.trim() && <p>It printed nothing.</p>}
    </div>
  );
  const bodyClassName = 'rounded-b-lg border-x border-b border-border/70 bg-muted/20';

  if (isStaticExport) {
    return (
      <details className="group w-full max-w-[48rem]">
        <summary
          className={cn(
            triggerClassName,
            'cursor-pointer list-none group-open:rounded-b-none [&::-webkit-details-marker]:hidden'
          )}>
          {heading}
          <ChevronDownIcon className="size-3.5 shrink-0 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className={bodyClassName}>{body}</div>
      </details>
    );
  }
  return (
    <Collapsible className="w-full max-w-[48rem]">
      <CollapsibleTrigger className={cn(triggerClassName, 'data-[state=open]:rounded-b-none')}>
        {heading}
        <ChevronDownIcon
          className="size-3.5 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className={cn('reasoning-content overflow-hidden', bodyClassName)}>
        {body}
      </CollapsibleContent>
    </Collapsible>
  );
};

/** The Python a reply ran, with its charts, and what it is doing while the reply streams. */
const PythonRuns = ({ runs, progress }: { runs: PythonRun[]; progress?: PythonProgress }) => (
  <>
    {runs.map((run, index) => (
      <div key={run.id} className="flex w-full min-w-0 flex-col gap-2">
        <RunDetails run={run} index={index + 1} isRetried={index < runs.length - 1} />
        {run.status === 'unavailable' && run.error && (
          <p className="text-xs text-destructive">{run.error}</p>
        )}
        {run.charts?.map((chart, at) => (
          <ChartFigure key={at} chart={chart} />
        ))}
      </div>
    ))}
    {progress && <PythonStatus progress={progress} />}
  </>
);

export default PythonRuns;
