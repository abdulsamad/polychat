import { lazy, Suspense, useRef, useState, type RefObject } from 'react';
import { DownloadIcon, ImageIcon, TableIcon, TriangleAlertIcon } from 'lucide-react';
import { ErrorBoundary } from 'react-error-boundary';
import { toast } from 'sonner';
import type { PythonChart as PythonChartData, PythonProgress } from 'utils';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { DrawnChart, Fold } from '@/components/ThreadExport/Drawn';
import { cn } from '@/utils';
import { getChartName, getChartTable } from '@/utils/python/chart-format';
import { useExportDrawings, useIsStaticExport } from './static-export';

const PythonChart = lazy(() => import('./PythonChart'));

/** Small downloads get a decimal, or a font would be 0 of 0 MB. */
const toMegabytes = (bytes: number, total = bytes) => (bytes / 1e6).toFixed(total < 10e6 ? 1 : 0);

const isFirefox = () => typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

export const describeProgress = (progress: PythonProgress) => {
  switch (progress.phase) {
    case 'writing':
      return 'Writing Python';
    case 'downloading':
      return `Downloading ${progress.library ?? 'Python'}`;
    case 'waiting':
      return 'Waiting for a turn to run Python';
    case 'asking':
      return 'Waiting for your answer';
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
    case 'asking':
      return 'Waiting';
    case 'running':
      return 'Running';
    default:
      return 'Starting';
  }
};

export const PythonStatus = ({
  progress,
  idleLabel,
  title,
  isAnnounced,
  className,
}: {
  /** Absent while a reply does something else between runs, which `idleLabel` says. */
  progress?: PythonProgress;
  idleLabel?: string;
  /** What the running code is for. */
  title?: string;
  isAnnounced: boolean;
  className?: string;
}) => (
  <div
    className={cn(
      'flex w-full max-w-[24rem] min-w-0 flex-col gap-1.5 text-xs text-muted-foreground',
      className
    )}>
    <p className="flex min-w-0 items-center gap-2">
      <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
      {/* Only the step is announced: the count would be read out many times a second. */}
      <span role={isAnnounced ? 'status' : undefined} className="min-w-0">
        <span
          key={progress?.phase ?? idleLabel}
          className="step-entry block [overflow-wrap:anywhere]">
          {progress ? describeProgress(progress) : idleLabel}
          {title && `: ${title}`}
          {progress?.phase === 'downloading' && (
            <span className="sr-only">, {toMegabytes(progress.total)} MB</span>
          )}
        </span>
      </span>
      {progress?.phase === 'downloading' && (
        <span className="ml-auto shrink-0 tabular-nums">
          {toMegabytes(progress.loaded, progress.total)} of {toMegabytes(progress.total)} MB
        </span>
      )}
    </p>
    {progress?.phase === 'downloading' && (
      <progress
        aria-label={`${progress.library ?? 'Python'} download`}
        value={progress.loaded}
        max={progress.total}
        className="h-1 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
    )}
    {progress?.phase === 'downloading' && <p>Downloaded once, then it also works offline.</p>}
  </div>
);

/** What is wrong with a file the code made. Always in view, as the file may look fine until opened. */
export const RunNote = ({ children }: { children: string }) => (
  <p className="flex w-full max-w-[48rem] min-w-0 items-start gap-2 text-xs text-foreground/85">
    <TriangleAlertIcon
      aria-hidden="true"
      className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
    />
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </p>
);

const ChartTable = ({ chart }: { chart: PythonChartData }) => {
  const { head, rows, format, notes, names } = getChartTable(chart);
  return (
    <Table className="text-xs">
      {notes.length > 0 && (
        <TableCaption className="mt-0 border-t px-2 py-1.5 text-left text-xs">
          {notes.join(', ')}
        </TableCaption>
      )}
      <TableHeader>
        <TableRow>
          {head.map((name, at) => (
            <TableHead key={at} className={cn('h-8 px-2', at >= names && 'text-right')}>
              {name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, at) => (
          <TableRow key={at}>
            {row.map((value, column) => (
              <TableCell
                key={column}
                className={cn('px-2 py-1', column >= names && 'text-right tabular-nums')}>
                {format(value, column, row)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

/** On paper a longer table would run over pages. */
const MAX_PRINTED_ROWS = 30;

const actionClassName =
  'h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground pointer-coarse:h-11';

const SaveChart = ({
  chart,
  title,
  plotRef,
}: {
  chart: PythonChartData;
  title: string;
  plotRef: RefObject<HTMLDivElement | null>;
}) => {
  const save = async (type: 'image' | 'data') => {
    const chartExport = await import('@/utils/python/chart-export').catch(() => undefined);
    if (!chartExport) {
      toast.error("The download couldn't start. Check your connection, or reload the page.");
      return;
    }
    try {
      if (type === 'data') chartExport.saveChartCsv(chart);
      else if (plotRef.current) await chartExport.saveChartImage(chart, plotRef.current);
      else throw new Error('The chart is not drawn');
    } catch {
      toast.error(
        type === 'image'
          ? "The image couldn't be made. You can download the data instead."
          : "The data couldn't be downloaded. Try again."
      );
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title="Download"
          aria-label={`Download ${title}`}
          className={cn(actionClassName, 'pointer-coarse:w-11')}>
          <DownloadIcon className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void save('image')}>
          <ImageIcon aria-hidden="true" />
          Image (PNG)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void save('data')}>
          <TableIcon aria-hidden="true" />
          Data (CSV)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const ChartFigure = ({ chart }: { chart: PythonChartData }) => {
  const isStaticExport = useIsStaticExport();
  const drawn = useExportDrawings()?.getChart(chart);
  const [showsData, setShowsData] = useState(false);
  const plotRef = useRef<HTMLDivElement>(null);
  const title = chart.title || getChartName(chart);
  const table = (
    <div
      tabIndex={isStaticExport ? undefined : 0}
      role="region"
      aria-label={`Data for ${title}`}
      className={cn(
        'rounded-lg border border-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !isStaticExport && 'max-h-72 overflow-auto overscroll-x-contain'
      )}>
      <ChartTable chart={chart} />
    </div>
  );

  return (
    <figure
      // In Safari a tap beside the marks closes a tip only by moving the focus somewhere.
      tabIndex={drawn && -1}
      className={cn(
        'flex w-full min-w-0 max-w-[48rem] flex-col gap-2 rounded-xl border border-border/70 bg-card p-3',
        drawn && 'outline-none'
      )}>
      <figcaption className="flex min-h-7 items-center justify-between gap-2">
        <span className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
          {title}
        </span>
        {!isStaticExport && (
          <span className="flex shrink-0 items-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showsData}
              className={actionClassName}
              onClick={() => setShowsData((shown) => !shown)}>
              {showsData ? 'Hide data' : 'Show data'}
              <span className="sr-only"> for {title}</span>
            </Button>
            <SaveChart chart={chart} title={title} plotRef={plotRef} />
          </span>
        )}
      </figcaption>
      {!isStaticExport && (
        <ErrorBoundary fallback={<>{!showsData && table}</>}>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <PythonChart ref={plotRef} chart={chart} />
          </Suspense>
        </ErrorBoundary>
      )}
      {drawn ? (
        <>
          <DrawnChart chart={drawn} />
          <Fold
            name="data"
            about={title}
            className={cn('drawn-data', chart.rows.length > MAX_PRINTED_ROWS && 'drawn-long')}>
            {table}
          </Fold>
          {chart.rows.length > MAX_PRINTED_ROWS && (
            <p className="drawn-on-paper text-xs text-muted-foreground">
              This chart&apos;s numbers are in the file, under Show data.
            </p>
          )}
        </>
      ) : (
        (isStaticExport || showsData) && table
      )}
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
