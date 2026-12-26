import { useEffect, useMemo, useRef, useState } from 'react';
import { useSetAtom } from 'jotai';
import { FileSpreadsheetIcon, PlayIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { changeSavedReportsAtom } from '@/store/saved-reports';
import FileDropOverlay from '@/components/Input/FileDropOverlay';
import CodeBlock from '@/components/Message/CodeBlock';
import { PythonStatus } from '@/components/Message/PythonOutput';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import useFileDrop from '@/hooks/useFileDrop';
import { usePythonWork } from '@/hooks/usePythonWork';
import { cn, getFileMediaType } from '@/utils';
import { DATA_FILE_ACCEPT, isDataFile } from '@/utils/python/chat-files';
import { describeUnsupportedFiles, readAttachments } from '@/utils/read-attachments';
import { describeExpected, describeFacts } from '@/utils/saved-reports/facts';
import { markRun } from '@/utils/saved-reports/list';
import { matchFiles, nameRoles } from '@/utils/saved-reports/match';
import { readFileFacts } from '@/utils/saved-reports/read-file';
import {
  getRunInput,
  reviewFiles,
  runReport,
  type ChosenFile,
  type FinishedReport,
} from '@/utils/saved-reports/review';
import type { SavedReport } from '@/utils/saved-reports/schema';
import { DifferenceList } from './Differences';
import Fold from './Fold';
import ReportResult from './ReportResult';
import { bodyClassName } from './shared';

interface RunReportProps {
  report: SavedReport;
  canAsk: () => boolean;
  onAsk: (text: string) => void;
  onBack: () => void;
  /** Whether leaving now would drop a run or its results. */
  onHold: (isHeld: boolean) => void;
}

/** Choosing the new file, what to check in it, and the run itself, which only a press starts. */
const RunReport = ({ report, canAsk, onAsk, onBack, onHold }: RunReportProps) => {
  const { steps, files: expected } = report;
  const roles = useMemo(() => nameRoles(expected), [expected]);
  const isSingle = expected.length === 1;
  const [picks, setPicks] = useState<(ChosenFile | undefined)[]>(() =>
    expected.map(() => undefined)
  );
  const [problems, setProblems] = useState<string[]>([]);
  const [isReading, setIsReading] = useState(false);
  const change = useSetAtom(changeSavedReportsAtom);
  const { state, start, stop, reset } = usePythonWork<FinishedReport>();
  const isRunning = state.status === 'running';
  const isFinished = state.status === 'finished';

  // In here, so it joins after the dialog around it and back leads to the list first.
  useBackDismiss(onBack, true);
  const isHeld = isRunning || isFinished;
  useEffect(() => {
    onHold(isHeld);
    return () => onHold(false);
  }, [isHeld, onHold]);

  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const runRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  /** The expected file being chosen, when there are several. */
  const slotRef = useRef<number | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current?.abort();
  }, []);

  const read = (attachment: ImageAttachment, at?: number) =>
    readFileFacts(
      attachment,
      steps.map(({ code }) => code),
      { expected: at === undefined ? undefined : expected[at], signal: controller.current?.signal }
    );

  /** Which file goes where. Nothing can be run, nor another chosen, until all are read. */
  const place = async (chosen: readonly (ImageAttachment | undefined)[]) => {
    const next = chosen.map((attachment, at) =>
      picks[at]?.attachment === attachment ? picks[at] : attachment && { attachment }
    );
    reset();
    setPicks(next);
    setPicks(
      await Promise.all(
        next.map(async (pick, at) =>
          pick && !pick.facts ? { ...pick, facts: await read(pick.attachment, at) } : pick
        )
      )
    );
  };

  /** Files that look alike are told apart by their dates, so one chosen before may have to move. */
  const sort = async (added: readonly ImageAttachment[]) => {
    const kept = picks.every(Boolean) ? [] : picks.flatMap((pick) => pick?.attachment ?? []);
    const all = [...kept, ...added].slice(0, expected.length);
    const chosen = await Promise.all(
      all.map(async (attachment) => ({ name: attachment.name, facts: await read(attachment) }))
    );
    return matchFiles(expected, chosen).map((match) =>
      match === undefined ? undefined : all[match]
    );
  };

  /** Keeps Run and the file buttons off while `work` reads. */
  const whileReading = async (work: () => Promise<void>) => {
    if (isRunning || isReading) return;
    setIsReading(true);
    try {
      await work();
    } catch (error) {
      if (controller.current?.signal.aborted) return;
      console.error('Failed to read files', error);
      setPicks(picks);
      setProblems(["That file couldn't be read. Try again, or save a new copy."]);
    } finally {
      setIsReading(false);
    }
  };

  const addFiles = (files: readonly File[], slot?: number) => {
    if (!files.length) return;
    void whileReading(async () => {
      const usable = files.filter((item) => isDataFile({ mediaType: getFileMediaType(item) }));
      const { attachments, problem } = await readAttachments(usable);
      const room = slot !== undefined || isSingle ? 1 : expected.length;
      setProblems(
        [
          usable.length < files.length &&
            describeUnsupportedFiles(files, 'Choose a CSV, Excel (.xlsx), JSON or Parquet file.'),
          problem,
          attachments.length > room &&
            `This report uses ${room === 1 ? 'one file here' : `${room} files`}, so the rest were left out.`,
        ].filter((text) => typeof text === 'string')
      );
      if (!attachments.length) return;
      await place(
        room === 1
          ? picks.map((pick, at) => (at === (slot ?? 0) ? attachments[0] : pick?.attachment))
          : await sort(attachments)
      );
    });
  };

  const drag = useFileDrop(bodyRef, {
    scope: 'area',
    canDrop: () => !isRunning,
    onDrop: (files) => addFiles(files),
  });

  const differences = useMemo(() => reviewFiles(report, picks), [report, picks]);
  const input = useMemo(() => getRunInput(report, picks, isReading), [report, picks, isReading]);
  const isBlocked = differences.some(({ level }) => level === 'stop');
  const warningCount = differences.filter(({ level }) => level === 'warn').length;
  const isPlain = Boolean(input) && !warningCount;

  const run = async () => {
    if (!input) return;
    const files = input.files.map(({ attachment }, at) => ({
      ...attachment,
      // The code opens it by the first file's name.
      name: expected[at].name,
    }));
    const result = await start(files, (runCode, signal) =>
      runReport(report, input, runCode, signal)
    );
    if (result?.outcome.status !== 'done') return;
    const names = input.files.map(({ attachment }) => attachment.name);
    // Only shown in the list, so a full disk is no reason to disturb the results.
    change((current) => markRun(current, report.id, names)).catch((error) =>
      console.error('Failed to note the run', error)
    );
  };

  // Whatever a press removed, focus goes to what took its place.
  const lastStatus = useRef(state.status);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = state.status;
    if (before !== 'running' || state.status === 'running') return;
    const [body, result] = [bodyRef.current, resultRef.current];
    if (!body || !result) {
      runRef.current?.focus();
      return;
    }
    result.focus({ preventScroll: true });
    // Not scrollIntoView, which would scroll the dialog around it too.
    body.scrollTo({
      top: body.scrollTop + result.getBoundingClientRect().top - body.getBoundingClientRect().top,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [state.status]);

  const choose = (slot?: number) => {
    slotRef.current = slot;
    inputRef.current?.click();
  };
  const readyText = 'Ready to run. Check that the rows and dates above look right.';
  const heading = isBlocked
    ? "This file won't work"
    : warningCount
      ? 'Check this before you run'
      : 'Good to know';

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <FileDropOverlay
        className="z-20"
        state={
          drag && {
            refused: false,
            title: 'Drop to use this file',
            detail: 'Nothing runs until you press Run report.',
          }
        }
      />
      <input
        ref={inputRef}
        type="file"
        // All three kinds, so choosing another than the report needs gets an answer.
        accept={DATA_FILE_ACCEPT.join(',')}
        multiple={!isSingle}
        hidden
        onChange={(event) => {
          const chosen = Array.from(event.currentTarget.files ?? []);
          // Cleared, so the same file can be chosen again after a change.
          event.currentTarget.value = '';
          addFiles(chosen, slotRef.current);
        }}
      />
      <div ref={bodyRef} className={bodyClassName}>
        <p role="status" className="sr-only">
          {isReading
            ? 'Checking the file'
            : isHeld
              ? ''
              : differences.length
                ? heading
                : isPlain
                  ? readyText
                  : ''}
        </p>
        <ul className="grid gap-2">
          {expected.map((item, at) => {
            const pick = picks[at];
            const role = roles[at];
            const isAwaited = Boolean(pick && !pick.facts);
            const replaces = `in place of ${item.name}`;
            return (
              <li
                key={item.name}
                className={cn(
                  'flex min-w-0 items-center gap-3 rounded-xl border p-3',
                  pick ? 'border-border/70 bg-card' : 'border-dashed'
                )}>
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <FileSpreadsheetIcon className="size-5" />
                </span>
                <span className="grid min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                  {role && (
                    <span className="text-xs font-medium text-muted-foreground">{role}</span>
                  )}
                  <span className="font-medium">
                    {pick?.attachment.name ??
                      (isSingle ? 'Your new file' : replaces.replace(/^i/, 'I'))}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {!pick
                      ? describeExpected(item)
                      : pick.facts
                        ? [describeFacts(pick.facts), replaces].filter(Boolean).join(', ')
                        : 'Checking the file'}
                  </span>
                </span>
                <Button
                  type="button"
                  variant={pick ? 'ghost' : 'default'}
                  size="sm"
                  className="shrink-0 pointer-coarse:h-11"
                  aria-label={
                    pick
                      ? `Change ${pick.attachment.name}`
                      : isSingle
                        ? 'Choose file'
                        : `Choose a file ${replaces}${role ? `, the ${role.toLowerCase()}` : ''}`
                  }
                  disabled={isRunning || isReading}
                  onClick={() => choose(isSingle || pick ? at : undefined)}>
                  {isAwaited && <Spinner aria-hidden="true" className="size-3.5" />}
                  {pick ? 'Change' : 'Choose file'}
                </Button>
              </li>
            );
          })}
        </ul>
        {problems.length > 0 && (
          <div role="alert" className="-mt-2 grid gap-1 text-sm text-destructive">
            {problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        )}

        {/* The results have it from then on. */}
        {!isFinished && differences.length > 0 && (
          <section className="grid gap-3">
            <h3 className="text-sm font-semibold">{heading}</h3>
            <DifferenceList differences={differences} />
          </section>
        )}

        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
          {isRunning ? (
            <>
              <Button
                key="stop"
                autoFocus
                type="button"
                variant="outline"
                className="pointer-coarse:h-11"
                onClick={stop}>
                Stop
              </Button>
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                {steps.length > 1 && (
                  <p role="status" className="text-sm font-medium">
                    Part {state.at + 1} of {steps.length}
                  </p>
                )}
                <PythonStatus progress={state.progress} isAnnounced />
              </div>
            </>
          ) : (
            <>
              <Button
                key="run"
                ref={runRef}
                type="button"
                variant={isPlain && !isFinished ? 'default' : 'outline'}
                className="pointer-coarse:h-11"
                disabled={!input}
                onClick={() => void run()}>
                <PlayIcon aria-hidden="true" />
                {isFinished ? 'Run again' : warningCount ? 'Run anyway' : 'Run report'}
              </Button>
              {isPlain && state.status === 'idle' && (
                <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">{readyText}</p>
              )}
              {state.status === 'stopped' && (
                <p role="status" className="text-sm text-muted-foreground">
                  Stopped, so there are no results.
                </p>
              )}
              {state.status === 'failed' && (
                <p role="alert" className="text-sm text-destructive">
                  {state.error instanceof Error ? state.error.message : 'Python could not run.'}
                </p>
              )}
            </>
          )}
        </div>

        {isFinished && (
          <ReportResult
            ref={resultRef}
            report={report}
            finished={state.result}
            onAsk={canAsk() ? onAsk : undefined}
          />
        )}

        <Fold label="Show the code">
          {steps.map(({ code }, at) => (
            <section
              key={at}
              aria-label={`Code of step ${at + 1}`}
              className="min-w-0 [&_figure]:my-0">
              {steps.length > 1 && <p className="mb-1 text-sm font-medium">Step {at + 1}</p>}
              <CodeBlock code={code} language="python" index={at + 1} />
            </section>
          ))}
        </Fold>
      </div>
    </div>
  );
};

export default RunReport;
