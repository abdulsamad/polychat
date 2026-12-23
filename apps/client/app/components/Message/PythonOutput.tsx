import { lazy, Suspense, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import type { PythonChart as PythonChartData, PythonProgress } from 'utils';

import { Button } from '@/components/ui/button';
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
import { useIsStaticExport } from './static-export';

const PythonChart = lazy(() => import('./PythonChart'));

const toMegabytes = (bytes: number) => Math.round(bytes / 1e6);

const isFirefox = () => typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

export const describeProgress = (progress: PythonProgress) => {
  switch (progress.phase) {
    case 'writing':
      return 'Writing Python';
    case 'downloading':
      return `Downloading ${progress.library ?? 'Python'}`;
    case 'waiting':
      return 'Waiting for a turn to run Python';
    case 'starting':
      if (progress.library) return `Preparing ${progress.library}. This can take a minute.`;
      return isFirefox()
        ? 'Starting Python. This can take up to a minute in Firefox.'
        : 'Starting Python';
    case 'running':
      return 'Running Python';
  }
};

/** The step in a word or a number, for the code block's header. */
export const describeProgressBriefly = (progress: PythonProgress) => {
  switch (progress.phase) {
    case 'downloading':
      return `${Math.floor((progress.loaded / Math.max(progress.total, 1)) * 100)}%`;
    case 'waiting':
      return 'Waiting';
    case 'running':
      return 'Running';
    default:
      return 'Starting';
  }
};

export const PythonStatus = ({
  progress,
  isAnnounced,
}: {
  progress: PythonProgress;
  isAnnounced: boolean;
}) => (
  <div className="flex w-full max-w-[24rem] min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
    <p className="flex min-w-0 items-center gap-2">
      <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
      {/* Only the step is announced: the count would be read out many times a second. */}
      <span role={isAnnounced ? 'status' : undefined}>
        {describeProgress(progress)}
        {progress.phase === 'downloading' && (
          <span className="sr-only">, {toMegabytes(progress.total)} MB</span>
        )}
      </span>
      {progress.phase === 'downloading' && (
        <span className="ml-auto shrink-0 tabular-nums">
          {toMegabytes(progress.loaded)} of {toMegabytes(progress.total)} MB
        </span>
      )}
    </p>
    {progress.phase === 'downloading' && (
      <progress
        aria-label={`${progress.library ?? 'Python'} download`}
        value={progress.loaded}
        max={progress.total}
        className="h-1 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
    )}
    {progress.phase === 'downloading' && <p>Downloaded once, then kept in this browser.</p>}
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

export const ChartFigure = ({ chart }: { chart: PythonChartData }) => {
  const isStaticExport = useIsStaticExport();
  const [showsData, setShowsData] = useState(false);
  const title = chart.title || chartNames[chart.kind];
  const table = (
    <div
      tabIndex={isStaticExport ? undefined : 0}
      role="region"
      aria-label={`Data for ${title}`}
      className={cn(
        'rounded-lg border border-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !isStaticExport && 'max-h-72 overflow-auto overscroll-x-contain'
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

export const Output = ({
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
        'max-h-72 overflow-auto overscroll-x-contain rounded-lg border border-border/70 bg-background/70 p-2.5 font-mono text-xs leading-5 select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        failed
          ? 'whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]'
          : 'whitespace-pre text-foreground/85'
      )}>
      {children}
    </pre>
  </section>
);
