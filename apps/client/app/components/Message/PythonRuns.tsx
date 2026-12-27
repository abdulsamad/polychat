import { type ReactNode } from 'react';
import { ChevronDownIcon, SquareTerminalIcon } from 'lucide-react';
import type { PythonProgress, PythonRun } from 'utils';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/utils';
import CodeBlock from './CodeBlock';
import MoreRunsQuestion from './MoreRunsQuestion';
import { ChartFigure, Output, PythonStatus, RunNote } from './PythonOutput';
import { useIsStaticExport } from './static-export';

const statusLabels: Record<PythonRun['status'], string> = {
  running: 'Python code',
  done: 'Ran Python',
  failed: 'Python hit an error',
  stopped: 'Python was stopped',
  unavailable: "Python didn't run",
};

const triggerClassName =
  'group flex min-h-8 w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11';

const RunDetails = ({
  run,
  index,
  isRetried,
}: {
  run: PythonRun;
  index: number;
  isRetried: boolean;
}) => {
  const isStaticExport = useIsStaticExport();
  const { code, status, output, error } = run;
  const heading = (
    <>
      <SquareTerminalIcon className="size-3.5 shrink-0 text-primary/75" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground/75">
        {status === 'failed' && isRetried ? 'Failed, then retried' : statusLabels[status]}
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
      <CollapsibleContent className={cn('overflow-clip', bodyClassName)}>{body}</CollapsibleContent>
    </Collapsible>
  );
};

const PythonRuns = ({
  runs,
  progress,
  isStreaming,
  isAnnounced = true,
}: {
  runs: PythonRun[];
  progress?: PythonProgress;
  isStreaming?: boolean;
  /** Off in Compare, where up to eight answers would talk over each other. */
  isAnnounced?: boolean;
}) => (
  <>
    {runs.map((run, index) => (
      <div key={run.id} className="flex w-full min-w-0 flex-col gap-2">
        <RunDetails run={run} index={index + 1} isRetried={index < runs.length - 1} />
        {run.status === 'unavailable' && run.error && (
          <p className="text-xs text-destructive">{run.error}</p>
        )}
        {run.note && <RunNote>{run.note}</RunNote>}
        {run.charts?.map((chart, at) => (
          <ChartFigure key={at} chart={chart} />
        ))}
      </div>
    ))}
    {progress?.phase === 'asking' ? (
      <MoreRunsQuestion runs={progress.runs} more={progress.more} />
    ) : (
      progress && <PythonStatus progress={progress} isAnnounced={isAnnounced} />
    )}
    {/* Only as it happens: a chat opened later has the warnings to read. */}
    {isStreaming && isAnnounced && (
      <span role="status" className="sr-only">
        {runs.at(-1)?.note}
      </span>
    )}
  </>
);

export default PythonRuns;
