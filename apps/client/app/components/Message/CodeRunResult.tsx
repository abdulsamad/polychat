import { useEffect, useMemo, useState, type Ref } from 'react';
import { CheckIcon, MessageSquarePlusIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { CodeRunOutcome, CodeRunState } from '@/hooks/useCodeRun';
import { formatList } from '@/hooks/useFileDrop';
import { isDrawableImage } from '@/utils';
import { describeResult } from '@/utils/python/results';
import { toFileAttachment } from '@/utils/reply-parts';
import { useOpenRunDataCheck } from '@/components/DataCheck';
import SaveReportButton from '@/components/SavedReports/SaveReportButton';
import { describeMissingFiles, type CodeRunSource } from './code-run';
import ImageAttachment from './ImageAttachment';
import { ChartFigure, describeProgress, Output, PythonStatus, RunNote } from './PythonOutput';

/** Named while that stays short: file names can be long, and there can be many. */
const describeBlocks = (names: string[]) => {
  const list = formatList(names);
  return names.length <= 2 && list.length <= 60
    ? list
    : `${names.length} earlier code ${names.length === 1 ? 'block' : 'blocks'}`;
};

const describeOutcome = ({ result, earlierNames, earlierFailures }: CodeRunOutcome) => {
  const failed = describeBlocks(earlierFailures.map(({ name }) => name));
  if (result.error) {
    return earlierFailures.length
      ? `Python hit an error, and ${failed} failed before it`
      : 'Python hit an error';
  }
  if (!earlierNames.length) return 'Ran in your browser';
  return `Ran in your browser, after ${describeBlocks(earlierNames)}${earlierFailures.length ? `. ${failed} failed, so check the result` : ''}`;
};

/** One line for the run's state, for the block's live region. */
export const describeCodeRun = (state: CodeRunState) => {
  switch (state.status) {
    case 'idle':
      return '';
    case 'running':
      return describeProgress(state.progress);
    case 'done':
      return describeOutcome(state.outcome);
    case 'stopped':
      return 'Python was stopped.';
    case 'unavailable':
      return state.error;
  }
};

const AddToMessage = ({
  outcome: { result, earlierFailures },
  onAdd,
}: {
  outcome: CodeRunOutcome;
  onAdd: NonNullable<CodeRunSource['addToMessage']>;
}) => {
  const [isAdded, setIsAdded] = useState(false);

  useEffect(() => {
    if (!isAdded) return;
    const timer = setTimeout(() => setIsAdded(false), 2000);
    return () => clearTimeout(timer);
  }, [isAdded]);

  const Icon = isAdded ? CheckIcon : MessageSquarePlusIcon;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title="The model hasn't seen this result. Add it to your next message to ask about it."
      aria-disabled={isAdded}
      className="h-8 shrink-0 gap-1.5 self-start px-2.5 text-xs pointer-coarse:h-11"
      onClick={() => {
        if (isAdded) return;
        const intro = result.error
          ? 'I ran your Python code and it failed. Please fix it.'
          : 'I ran your Python code. Here is the result:';
        const before = earlierFailures.map(
          (failure) => `${failure.name}, which ran before it, failed:\n${failure.error}`
        );
        setIsAdded(onAdd([intro, ...before, describeResult(result)].join('\n\n')));
      }}>
      <Icon className="size-3.5" aria-hidden="true" />
      {isAdded ? 'Added' : 'Add to message'}
    </Button>
  );
};

const Outcome = ({ outcome, source }: { outcome: CodeRunOutcome; source: CodeRunSource }) => {
  const { result, fileNames, missingNames, earlierFailures } = outcome;
  const { output, note, error, charts, files } = result;
  const attachments = useMemo(() => files?.map(toFileAttachment), [files]);
  const openDataCheck = useOpenRunDataCheck(attachments);
  const missing = missingNames.filter((name) => error?.includes(name));

  return (
    <>
      {earlierFailures.map((failure, index) => (
        <Output key={index} label={`Error in ${failure.name}`} failed>
          {failure.error}
        </Output>
      ))}
      {output?.trim() && <Output label="Output">{output.trimEnd()}</Output>}
      {error && (
        <Output label="Error" failed>
          {error}
        </Output>
      )}
      {error && /\bFileNotFoundError\b/.test(error) && (
        <p>
          {missing.length
            ? `${describeMissingFiles(missing)} Attach ${missing.length === 1 ? 'it' : 'them'} again to run this code.`
            : fileNames.length
              ? `Files this code can open: ${fileNames.join(', ')}.`
              : source.areFilesGone
                ? "History doesn't keep attached files, so this code can't open them. Compare again with the file to run it."
                : 'Python can open CSV, Excel, JSON, Parquet, Word, PowerPoint and PDF files attached to this conversation. There are none yet.'}
        </p>
      )}
      {error?.startsWith('ModuleNotFoundError') && source.addToMessage && (
        <p>Add this to your message to ask the model for code that runs here.</p>
      )}
      {charts?.map((chart, at) => (
        <ChartFigure key={at} chart={chart} />
      ))}
      {note && <RunNote>{note}</RunNote>}
      {attachments?.map((attachment) => (
        <ImageAttachment
          key={attachment.id}
          attachment={attachment}
          compact={!isDrawableImage(attachment)}
          onCheck={openDataCheck && (() => openDataCheck(attachment))}
        />
      ))}
      {!error && !output?.trim() && !charts?.length && !files?.length && <p>It printed nothing.</p>}
      <span className="flex flex-wrap gap-2 empty:hidden">
        {source.addToMessage && <AddToMessage outcome={outcome} onAdd={source.addToMessage} />}
        {!error && <SaveReportButton runs={outcome.runs} />}
      </span>
    </>
  );
};

const CodeRunResult = ({
  ref,
  state,
  name,
  source,
}: {
  ref: Ref<HTMLElement>;
  state: CodeRunState;
  /** The code block's file name, to tell several results apart. */
  name: string;
  source: CodeRunSource;
}) => {
  if (state.status === 'idle') return null;
  const isRunning = state.status === 'running';
  const outcome = isRunning ? state.previous : state.status === 'done' ? state.outcome : undefined;
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={`Result of ${name}`}
      className="-mt-2 mb-4 flex w-full min-w-0 scroll-my-4 flex-col gap-3 text-xs text-muted-foreground outline-none">
      {isRunning ? (
        <PythonStatus progress={state.progress} isAnnounced={false} />
      ) : (
        <p
          className={
            state.status === 'unavailable'
              ? 'text-destructive'
              : 'font-medium text-foreground/75 [overflow-wrap:anywhere]'
          }>
          {describeCodeRun(state)}
        </p>
      )}
      {outcome && (
        <div
          inert={isRunning}
          className={`flex min-w-0 flex-col gap-3 transition-opacity duration-150 motion-reduce:transition-none ${isRunning ? 'opacity-50' : ''}`}>
          <Outcome outcome={outcome} source={source} />
        </div>
      )}
    </section>
  );
};

export default CodeRunResult;
